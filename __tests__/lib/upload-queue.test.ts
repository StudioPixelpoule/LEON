/**
 * The queue of files being sent (TÉLÉVERSEMENT-2, lib/uploads/queue.ts),
 * against a fake server that follows the protocol of lib/uploads/store.ts
 * and a fake clock: nothing is ever sent anywhere.
 */

import { describe, it, expect } from 'vitest'
import {
  ARRIVED_MESSAGE,
  PROBABLY_ARRIVED_MESSAGE,
  RETRY_DELAYS_MS,
  SLOW_CHUNK_MS,
  createUploadQueue,
  hasUnfinished,
  retryDelay,
  secondsUntil,
  type QueueItem,
} from '@/lib/uploads/queue'
import type { UploadFileLike } from '@/lib/uploads/prepare'
import { indicatorText, progressText, statusText } from '@/lib/uploads/upload-text'

const CHUNK = 10

function file(name: string, size: number, lastModified = 1_700_000_000_000): UploadFileLike {
  const bytes = new Uint8Array(size).map((_, index) => index % 251)
  return { name, size, lastModified, slice: (start, end) => new Blob([bytes.slice(start, end)]) }
}

// ─── Fake clock ─────────────────────────────────────────────────────────────

function fakeClock() {
  let now = 0
  let next = 1
  const timers = new Map<number, { at: number; callback: () => void }>()
  return {
    now: () => now,
    setTimer: (callback: () => void, ms: number) => {
      const id = next++
      timers.set(id, { at: now + ms, callback })
      return id
    },
    clearTimer: (handle: unknown) => {
      timers.delete(handle as number)
    },
    /** Moves the clock, firing the timers due on the way */
    async advance(ms: number) {
      const end = now + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        now = due[1].at
        due[1].callback()
        await settle()
      }
      now = end
      await settle()
    },
    /** Moves the clock without firing anything (a request that takes time) */
    pass(ms: number) {
      now += ms
    },
    pending: () => timers.size,
  }
}

async function settle() {
  for (let index = 0; index < 20; index++) await new Promise((resolve) => setTimeout(resolve, 0))
}

// ─── Fake server ────────────────────────────────────────────────────────────

interface Sent {
  method: string
  path: string
  offset: number | null
  length: number | null
  body: Record<string, unknown> | null
}

type OverrideAnswer = Response | 'network' | undefined
type Override = (sent: Sent, init: RequestInit) => OverrideAnswer | Promise<OverrideAnswer>

function fakeServer() {
  const uploads = new Map<string, { size: number; received: number; fileName: string }>()
  const sent: Sent[] = []
  const overrides: Override[] = []
  let ids = 0
  /** Requests waiting to be answered, for pause and cancel while a chunk is in flight */
  let hold: ((release: () => void, signal: AbortSignal | null) => void) | null = null

  async function handle(url: string, init: RequestInit): Promise<Response> {
    const parsed = new URL(url, 'http://localhost')
    const offsetParam = parsed.searchParams.get('offset')
    const body = init.body instanceof Blob ? null : typeof init.body === 'string' ? JSON.parse(init.body) : null
    const length = init.body instanceof Blob ? init.body.size : null
    const entry: Sent = { method: init.method ?? 'GET', path: parsed.pathname, offset: offsetParam === null ? null : Number(offsetParam), length, body }
    sent.push(entry)
    if (hold && entry.method === 'PUT') {
      const current = hold
      hold = null
      await new Promise<void>((resolve, reject) => {
        const signal = init.signal ?? null
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        current(resolve, signal)
      })
    }
    for (const override of [...overrides]) {
      const answer = await override(entry, init)
      if (answer === 'network') throw new TypeError('Failed to fetch')
      if (answer) return answer
    }
    const segments = parsed.pathname.split('/').filter(Boolean)
    const id = segments[3]
    if (entry.method === 'POST' && segments.length === 3) {
      const existing = [...uploads.entries()].find(([, upload]) => upload.fileName === body.fileName && upload.size === body.size)
      if (existing) return Response.json({ upload: { id: existing[0], received: existing[1].received }, chunkSize: CHUNK, resumed: true })
      ids += 1
      const newId = `id-${ids}`
      uploads.set(newId, { size: body.size, received: 0, fileName: body.fileName })
      return Response.json({ upload: { id: newId, received: 0 }, chunkSize: CHUNK, resumed: false }, { status: 201 })
    }
    const upload = uploads.get(id)
    if (!upload) return Response.json({ error: 'Cet envoi n\'existe pas ou a été effacé.', code: 'not-found' }, { status: 404 })
    if (entry.method === 'PUT') {
      if (entry.offset !== upload.received) {
        return Response.json({ error: 'Décalage', code: 'offset-mismatch', received: upload.received }, { status: 409 })
      }
      if ((length ?? 0) > CHUNK) return Response.json({ error: 'Morceau trop gros (10 octets au plus).', code: 'chunk-too-large', received: upload.received }, { status: 413 })
      upload.received += length ?? 0
      return Response.json({ received: upload.received })
    }
    if (entry.method === 'POST' && segments[4] === 'complete') {
      if (upload.received !== upload.size) return Response.json({ error: 'Incomplet', code: 'size-mismatch', received: upload.received }, { status: 409 })
      uploads.delete(id)
      return Response.json({ path: upload.fileName, kind: 'film' })
    }
    if (entry.method === 'DELETE') {
      uploads.delete(id)
      return Response.json({ success: true })
    }
    return Response.json({ error: 'not handled' }, { status: 500 })
  }

  return {
    uploads,
    sent,
    handle,
    /** Answers the next requests that match, before the normal handling */
    override(fn: Override) {
      overrides.push(fn)
    },
    clearOverrides() {
      overrides.length = 0
    },
    /** The next PUT waits until released (or aborted) */
    holdNextChunk(): Promise<{ release: () => void; signal: AbortSignal | null }> {
      return new Promise((resolve) => {
        hold = (release, signal) => resolve({ release, signal })
      })
    },
    chunks: () => sent.filter((entry) => entry.method === 'PUT'),
  }
}

function setup() {
  const clock = fakeClock()
  const server = fakeServer()
  const opened: Array<[string, string]> = []
  const closed: string[] = []
  const queue = createUploadQueue({
    request: (url, init) => server.handle(url, init),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onOpened: (id, name) => opened.push([id, name]),
    onClosed: (id) => closed.push(id),
  })
  const items = () => queue.getSnapshot().items
  const item = (key: string) => items().find((entry) => entry.key === key) as QueueItem
  return { clock, server, queue, items, item, opened, closed }
}

const FILM = { kind: 'film' } as const

describe('chunks one after the other', () => {
  it('opens, sends every chunk from where the server is, then ends', async () => {
    const { queue, server, item, opened, closed } = setup()
    const [key] = queue.add([{ file: file('Dune (2021).mkv', 25), fileName: 'Dune (2021).mkv', target: FILM, destination: 'Films' }])
    await settle()

    expect(server.sent.map((entry) => `${entry.method} ${entry.path}${entry.offset === null ? '' : `?offset=${entry.offset}`}`)).toEqual([
      'POST /api/admin/uploads',
      'PUT /api/admin/uploads/id-1?offset=0',
      'PUT /api/admin/uploads/id-1?offset=10',
      'PUT /api/admin/uploads/id-1?offset=20',
      'POST /api/admin/uploads/id-1/complete',
    ])
    expect(server.sent[0].body).toEqual({ type: 'film', fileName: 'Dune (2021).mkv', size: 25, lastModified: 1_700_000_000_000 })
    expect(server.chunks().map((entry) => entry.length)).toEqual([10, 10, 5])
    expect(item(key)).toMatchObject({ status: 'done', received: 25, path: 'Dune (2021).mkv', message: ARRIVED_MESSAGE })
    expect(opened).toEqual([['id-1', 'Dune (2021).mkv']])
    expect(closed).toEqual(['id-1'])
  })

  it('sends the name chosen, the series and the season of an episode', async () => {
    const { queue, server } = setup()
    queue.add([
      { file: file('kaamelott.s01e01.mkv', 5), fileName: 'Kaamelott S01E01.mkv', target: { kind: 'episode', season: 1, seriesFolder: 'Kaamelott' }, destination: 'Kaamelott / Kaamelott S01' },
      { file: file('sev.s01e01.mkv', 5), fileName: 'Severance S01E01.mkv', target: { kind: 'episode', season: 1, newSeriesName: 'Severance' }, destination: 'Severance / Severance S01' },
    ])
    await settle()
    const opens = server.sent.filter((entry) => entry.method === 'POST' && entry.path === '/api/admin/uploads')
    expect(opens.map((entry) => entry.body)).toEqual([
      { type: 'episode', fileName: 'Kaamelott S01E01.mkv', size: 5, lastModified: 1_700_000_000_000, season: 1, seriesFolder: 'Kaamelott' },
      { type: 'episode', fileName: 'Severance S01E01.mkv', size: 5, lastModified: 1_700_000_000_000, season: 1, newSeriesName: 'Severance' },
    ])
  })

  it('sends one file at a time, in the order of the list', async () => {
    const { queue, server, items } = setup()
    queue.add([
      { file: file('A.mkv', 15), fileName: 'A.mkv', target: FILM, destination: 'Films' },
      { file: file('B.mkv', 5), fileName: 'B.mkv', target: FILM, destination: 'Films' },
    ])
    await settle()
    const order = server.sent.map((entry) => `${entry.method} ${entry.path}`)
    expect(order.indexOf('POST /api/admin/uploads/id-1/complete')).toBeLessThan(order.lastIndexOf('POST /api/admin/uploads'))
    expect(items().map((entry) => entry.status)).toEqual(['done', 'done'])
  })
})

describe('409 and new tries', () => {
  it('goes on from `received` after a 409', async () => {
    const { queue, server, item } = setup()
    let once = false
    server.override((sent) => {
      if (sent.method === 'PUT' && sent.offset === 10 && !once) {
        once = true
        // The server holds more than the screen thinks (a chunk cut after being written)
        const upload = server.uploads.get('id-1')!
        upload.received = 14
        return Response.json({ error: 'Le morceau doit commencer à l\'octet 14.', code: 'offset-mismatch', received: 14 }, { status: 409 })
      }
      return undefined
    })
    const [key] = queue.add([{ file: file('A.mkv', 25), fileName: 'A.mkv', target: FILM, destination: 'Films' }])
    await settle()
    expect(server.chunks().map((entry) => entry.offset)).toEqual([0, 10, 14, 24])
    expect(item(key).status).toBe('done')
  })

  it('tries again after a cut, spaced 2, 5, 10, 30 then 60 s, without limit, showing the state', async () => {
    const { queue, server, item, clock } = setup()
    let failures = 7
    server.override((sent) => (sent.method === 'PUT' && failures-- > 0 ? 'network' : undefined))
    const [key] = queue.add([{ file: file('A.mkv', 5), fileName: 'A.mkv', target: FILM, destination: 'Films' }])
    await settle()

    const waits: number[] = []
    for (let index = 0; index < 7; index++) {
      const current = item(key)
      expect(current.status).toBe('retrying')
      expect(current.message).toBe('La connexion au serveur a été coupée.')
      waits.push(secondsUntil(current.retryAt, clock.now()))
      await clock.advance((current.retryAt as number) - clock.now())
    }
    expect(waits).toEqual([2, 5, 10, 30, 60, 60, 60])
    expect(item(key).status).toBe('done')
    expect(RETRY_DELAYS_MS).toEqual([2000, 5000, 10000, 30000, 60000])
    expect(retryDelay(12)).toBe(60_000)
  })

  it('tries again after a 5xx, a Cloudflare page without JSON and a 401 the renewal did not settle', async () => {
    const { queue, server, item, clock } = setup()
    const answers = [
      () => Response.json({ error: 'Erreur du serveur pendant l\'envoi.' }, { status: 500 }),
      () => new Response('<html>524</html>', { status: 524 }),
      () => Response.json({ error: 'Session expirée' }, { status: 401 }),
    ]
    server.override((sent) => (sent.method === 'PUT' && answers.length ? answers.shift()!() : undefined))
    const [key] = queue.add([{ file: file('A.mkv', 5), fileName: 'A.mkv', target: FILM, destination: 'Films' }])
    await settle()
    expect(item(key)).toMatchObject({ status: 'retrying', message: 'Le serveur ne répond pas correctement (HTTP 500).' })
    await clock.advance(2_000)
    expect(item(key)).toMatchObject({ status: 'retrying', message: 'Le serveur ne répond pas correctement (HTTP 524).' })
    await clock.advance(5_000)
    expect(item(key)).toMatchObject({ status: 'retrying', message: 'Connexion à LEON expirée.' })
    await clock.advance(10_000)
    expect(item(key).status).toBe('done')
  })

  it('waits when the server is still writing the previous chunk (409 busy)', async () => {
    const { queue, server, item, clock } = setup()
    let once = true
    server.override((sent) => {
      if (sent.method === 'PUT' && once) {
        once = false
        return Response.json({ error: 'Un morceau de cet envoi est déjà en cours d\'écriture.', code: 'busy', received: 0 }, { status: 409 })
      }
      return undefined
    })
    const [key] = queue.add([{ file: file('A.mkv', 5), fileName: 'A.mkv', target: FILM, destination: 'Films' }])
    await settle()
    expect(item(key).status).toBe('retrying')
    await clock.advance(2_000)
    expect(item(key).status).toBe('done')
  })
})

describe('refusals, shown as the server wrote them', () => {
  it('stops on 507 at opening, and the next file starts', async () => {
    const { queue, server, items } = setup()
    const message = 'Place insuffisante sur le NAS : 12,0 Go libres, il faut 40,0 Go pour le fichier et 20,0 Go de marge.'
    server.override((sent) => (sent.method === 'POST' && sent.body?.fileName === 'Gros.mkv'
      ? Response.json({ error: message, code: 'insufficient-space' }, { status: 507 }) : undefined))
    queue.add([
      { file: file('Gros.mkv', 5), fileName: 'Gros.mkv', target: FILM, destination: 'Films' },
      { file: file('B.mkv', 5), fileName: 'B.mkv', target: FILM, destination: 'Films' },
    ])
    await settle()
    expect(items().map((entry) => [entry.status, entry.message])).toEqual([['refused', message], ['done', ARRIVED_MESSAGE]])
  })

  it('stops outside the NAS (503 nas-only) instead of trying again, for every file', async () => {
    const { queue, server, items } = setup()
    const message = 'Cette action ne fonctionne que sur le LEON du NAS.'
    server.override(() => Response.json({ success: false, error: message, code: 'nas-only' }, { status: 503 }))
    queue.add([
      { file: file('A.mkv', 5), fileName: 'A.mkv', target: FILM, destination: 'Films' },
      { file: file('B.mkv', 5), fileName: 'B.mkv', target: FILM, destination: 'Films' },
    ])
    await settle()
    expect(items().map((entry) => [entry.status, entry.message, entry.retryAt])).toEqual([['refused', message, null], ['refused', message, null]])
    // One opening each, never tried again
    expect(server.sent.map((entry) => entry.method)).toEqual(['POST', 'POST'])
  })

  it('stops on 413, and on a file already on the NAS', async () => {
    const { queue, server, items } = setup()
    server.override((sent) => {
      if (sent.method === 'PUT') return Response.json({ error: 'Morceau trop gros (10 octets au plus).', code: 'chunk-too-large', received: 0 }, { status: 413 })
      return undefined
    })
    server.override((sent) => (sent.method === 'POST' && sent.body?.fileName === 'Heat.mkv'
      ? Response.json({ error: 'Un fichier du même nom existe déjà : Heat.mkv. Rien n\'est écrasé.', code: 'already-exists' }, { status: 409 }) : undefined))
    queue.add([
      { file: file('A.mkv', 5), fileName: 'A.mkv', target: FILM, destination: 'Films' },
      { file: file('Heat.mkv', 5), fileName: 'Heat.mkv', target: FILM, destination: 'Films' },
    ])
    await settle()
    expect(items().map((entry) => [entry.status, entry.message])).toEqual([
      ['refused', 'Morceau trop gros (10 octets au plus).'],
      ['refused', 'Un fichier du même nom existe déjà : Heat.mkv. Rien n\'est écrasé.'],
    ])
  })

  it('takes a lost answer to the end, then a 404, for a file probably arrived', async () => {
    const { queue, server, item, clock } = setup()
    let once = true
    server.override(async (sent, init) => {
      if (sent.path.endsWith('/complete') && once) {
        once = false
        // The server moves the file, the answer never comes back
        await server.handle(sent.path, { ...init, method: 'POST' })
        return 'network'
      }
      return undefined
    })
    const [key] = queue.add([{ file: file('A.mkv', 5), fileName: 'A.mkv', target: FILM, destination: 'Films' }])
    await settle()
    expect(item(key).status).toBe('retrying')
    await clock.advance(2_000)
    expect(item(key)).toMatchObject({ status: 'done', message: PROBABLY_ARRIVED_MESSAGE })
  })
})

describe('pause, resume and cancel', () => {
  it('pause stops the chunk in flight; the next file goes on; « Reprendre » starts again from what the server holds', async () => {
    const { queue, server, item } = setup()
    const held = server.holdNextChunk()
    const [first, second] = queue.add([
      { file: file('A.mkv', 25), fileName: 'A.mkv', target: FILM, destination: 'Films' },
      { file: file('B.mkv', 5), fileName: 'B.mkv', target: FILM, destination: 'Films' },
    ])
    const { signal } = await held
    queue.pause(first)
    await settle()
    expect(signal?.aborted).toBe(true)
    expect(item(first)).toMatchObject({ status: 'paused', received: 0 })
    expect(item(second).status).toBe('done')

    // The cut chunk reached the server before the pause: it holds 10 bytes
    server.uploads.get('id-1')!.received = 10
    queue.resume(first)
    await settle()
    expect(server.chunks().filter((entry) => entry.path === '/api/admin/uploads/id-1').map((entry) => entry.offset)).toEqual([0, 0, 10, 20])
    expect(item(first).status).toBe('done')
  })

  it('pause during the wait before a new try cancels it; a waiting file can be paused too', async () => {
    const { queue, server, item, clock } = setup()
    server.override((sent) => (sent.method === 'PUT' ? 'network' : undefined))
    const [first, second] = queue.add([
      { file: file('A.mkv', 5), fileName: 'A.mkv', target: FILM, destination: 'Films' },
      { file: file('B.mkv', 5), fileName: 'B.mkv', target: FILM, destination: 'Films' },
    ])
    await settle()
    expect(item(first).status).toBe('retrying')
    queue.pause(second)
    expect(item(second).status).toBe('paused')
    queue.pause(first)
    await settle()
    expect(item(first)).toMatchObject({ status: 'paused', retryAt: null })
    const before = server.sent.length
    await clock.advance(120_000)
    expect(server.sent.length).toBe(before)
  })

  it('cancel stops the file, erases the upload on the server and takes the line off', async () => {
    const { queue, server, items, closed } = setup()
    const held = server.holdNextChunk()
    const [key] = queue.add([{ file: file('A.mkv', 25), fileName: 'A.mkv', target: FILM, destination: 'Films' }])
    await held
    await queue.cancel(key)
    expect(server.sent.at(-1)).toMatchObject({ method: 'DELETE', path: '/api/admin/uploads/id-1' })
    expect(server.uploads.size).toBe(0)
    expect(items()).toEqual([])
    expect(closed).toEqual(['id-1'])
    void key
  })

  it('a cancel the server cannot do yet is tried again, then said', async () => {
    const { queue, server, item, clock } = setup()
    server.override((sent) => (sent.method === 'PUT' ? 'network' : undefined))
    server.override((sent) => (sent.method === 'DELETE' ? 'network' : undefined))
    const [key] = queue.add([{ file: file('A.mkv', 5), fileName: 'A.mkv', target: FILM, destination: 'Films' }])
    await settle()
    const cancelled = queue.cancel(key)
    await settle()
    expect(item(key).status).toBe('cancelling')
    await clock.advance(20_000)
    await cancelled
    expect(server.sent.filter((entry) => entry.method === 'DELETE')).toHaveLength(4)
    expect(item(key).status).toBe('refused')
    expect(item(key).message).toMatch(/^L'envoi n'a pas pu être effacé du NAS .* après 48 h sans activité\.$/)
  })

  it('« Retirer » takes off a finished or refused line, nothing else', async () => {
    const { queue, server, items } = setup()
    server.override((sent) => (sent.method === 'POST' && sent.body?.fileName === 'Non.mkv'
      ? Response.json({ error: 'Refus.' }, { status: 400 }) : undefined))
    const [done, refused] = queue.add([
      { file: file('A.mkv', 5), fileName: 'A.mkv', target: FILM, destination: 'Films' },
      { file: file('Non.mkv', 5), fileName: 'Non.mkv', target: FILM, destination: 'Films' },
    ])
    await settle()
    queue.remove(done)
    queue.remove(refused)
    expect(items()).toEqual([])
  })
})

describe('resume after a page reload', () => {
  it('goes on from the bytes the server holds, without opening again', async () => {
    const { queue, server, item } = setup()
    server.uploads.set('id-9', { size: 25, received: 20, fileName: 'Dune.mkv' })
    const key = queue.adopt({
      file: file('Dune.mkv', 25),
      upload: { id: 'id-9', fileName: 'Dune.mkv', size: 25, received: 20 },
      chunkSize: CHUNK,
      destination: 'Films',
    })
    await settle()
    expect(server.sent.map((entry) => `${entry.method} ${entry.path}${entry.offset === null ? '' : `?offset=${entry.offset}`}`)).toEqual([
      'PUT /api/admin/uploads/id-9?offset=20',
      'POST /api/admin/uploads/id-9/complete',
    ])
    expect(item(key).status).toBe('done')
  })
})

describe('a slow connection', () => {
  it('says a chunk taking more than 80 s is too slow for Cloudflare, and stops saying it when one passes faster', async () => {
    const { queue, server, item, clock } = setup()
    const held = server.holdNextChunk()
    const [key] = queue.add([{ file: file('A.mkv', 15), fileName: 'A.mkv', target: FILM, destination: 'Films' }])
    const { release } = await held
    await clock.advance(SLOW_CHUNK_MS - 1)
    expect(item(key).slow).toBe(false)
    await clock.advance(1)
    expect(item(key).slow).toBe(true)
    const nextHeld = server.holdNextChunk()
    release()
    const second = await nextHeld
    expect(item(key).slow).toBe(true)
    clock.pass(3_000)
    second.release()
    await settle()
    expect(item(key)).toMatchObject({ status: 'done', slow: false })
  })

  it('measures the speed of the chunks', async () => {
    const { queue, server, item, clock } = setup()
    const held = server.holdNextChunk()
    const [key] = queue.add([{ file: file('A.mkv', 20), fileName: 'A.mkv', target: FILM, destination: 'Films' }])
    const { release } = await held
    const nextHeld = server.holdNextChunk()
    clock.pass(2_000)
    release()
    const next = await nextHeld
    expect(item(key).bytesPerSecond).toBe(5)
    next.release()
    await settle()
  })
})

describe('what the page needs to know', () => {
  it('something is unfinished while a file waits, is sent, retries, is paused or is being cancelled', () => {
    const base = { key: 'k', fileName: 'A', size: 1, destination: 'Films', received: 0, uploadId: null, bytesPerSecond: null, retryAt: null, message: null, slow: false, path: null }
    expect(hasUnfinished([{ ...base, status: 'done' }, { ...base, status: 'refused' }])).toBe(false)
    for (const status of ['waiting', 'sending', 'retrying', 'paused', 'cancelling'] as const) {
      expect(hasUnfinished([{ ...base, status }])).toBe(true)
    }
  })
})

describe('words of the screen', () => {
  const base: QueueItem = { key: 'k', fileName: 'A', size: 100, destination: 'Films', status: 'waiting', received: 0, uploadId: null, bytesPerSecond: null, retryAt: null, message: null, slow: false, path: null }

  it('says the state of a line and its figures', () => {
    expect(statusText({ ...base, status: 'retrying', retryAt: 4_500 }, 0)).toBe('Nouvel essai dans 5 s')
    expect(statusText({ ...base, status: 'paused' }, 0)).toBe('En pause')
    const MB = 1024 * 1024
    expect(progressText({ ...base, status: 'sending', size: 100 * MB, received: 43 * MB, bytesPerSecond: MB / 2 })).toBe('43 % · 512 Ko/s · environ 2 min restantes')
    expect(progressText({ ...base, status: 'sending', size: 100 * MB, received: 99 * MB, bytesPerSecond: 3.2 * MB })).toBe('99 % · 3,2 Mo/s · moins d\'une minute restante')
    expect(progressText({ ...base, status: 'paused', received: 43 })).toBe('43 %')
  })

  it('the indicator of the menu: the file being sent, the wait, the pause, then what came out', () => {
    expect(indicatorText([], 0)).toBeNull()
    expect(indicatorText([
      { ...base, status: 'done' }, { ...base, status: 'sending', received: 43 }, { ...base }, { ...base }, { ...base },
    ], 0)).toBe('Envoi 2 sur 5, 43 %')
    expect(indicatorText([{ ...base, status: 'sending', received: 7 }], 0)).toBe('Envoi en cours, 7 %')
    expect(indicatorText([{ ...base, status: 'retrying', retryAt: 10_000 }], 0)).toBe('Envoi en attente, nouvel essai dans 10 s')
    expect(indicatorText([{ ...base, status: 'paused' }, { ...base, status: 'done' }], 0)).toBe('Envoi en pause')
    expect(indicatorText([{ ...base, status: 'done' }, { ...base, status: 'done' }, { ...base, status: 'refused' }], 0)).toBe('2 envois terminés, 1 refusé')
    expect(indicatorText([{ ...base, status: 'refused' }], 0)).toBe('1 envoi refusé')
  })
})
