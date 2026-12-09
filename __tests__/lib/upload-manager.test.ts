/**
 * The upload manager of a page (TÉLÉVERSEMENT-4): every file put in the
 * queue is kept in this browser until it arrives or is cancelled; a reload
 * leaves the next page a list of what was not sent; that list empties as the
 * files are dropped again, and « Tout oublier » clears it. Two tabs never
 * take over each other's files. The network is a fake server held here.
 */

import { describe, it, expect, vi } from 'vitest'
import { HEARTBEAT_MS, KEPT_KEY, PAGE_STALE_MS, parseKept } from '@/lib/uploads/kept'
import { createUploadManager, metaOfView, type KeptMeta, type StorageLike } from '@/lib/uploads/manager'
import type { UploadFileLike } from '@/lib/uploads/prepare'

const MB = 1024 * 1024

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  }
}

function file(name: string, size = 60 * MB): UploadFileLike {
  return { name, size, lastModified: 1_765_000_000_000, slice: () => new Blob(['x']) }
}

function meta(item: UploadFileLike, series = 'OVNIs'): KeptMeta {
  return {
    deviceName: item.name,
    size: item.size,
    lastModified: item.lastModified,
    kind: 'episode',
    fileName: item.name,
    series,
    destination: 'OVNIs / OVNIs S01',
  }
}

/**
 * A fake upload server: opens an upload per file, takes each chunk whole
 * (25 MiB), completes. `hold` keeps every chunk waiting until released.
 */
function fakeServer() {
  let ids = 0
  let holding = false
  let waiting: Array<() => void> = []
  const received = new Map<string, number>()
  const request = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.split('?')[0]
    if (init.method === 'POST' && path === '/api/admin/uploads') {
      ids += 1
      received.set(`id-${ids}`, 0)
      return Response.json({ upload: { id: `id-${ids}`, received: 0 }, chunkSize: 25 * MB, resumed: false }, { status: 201 })
    }
    const id = path.split('/')[4]
    if (init.method === 'PUT') {
      if (holding) {
        await new Promise<void>((resolve, reject) => {
          waiting.push(resolve)
          init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        })
      }
      const offset = Number(url.split('offset=')[1])
      const total = offset + (init.body as Blob).size * 25 * MB
      received.set(id, total)
      return Response.json({ received: Math.min(total, 60 * MB) })
    }
    if (init.method === 'POST' && path.endsWith('/complete')) return Response.json({ path: 'x' })
    if (init.method === 'DELETE') return Response.json({ success: true })
    return Response.json({ error: 'not stubbed' }, { status: 404 })
  })
  return {
    request,
    hold: () => { holding = true },
    release: () => {
      holding = false
      const list = waiting
      waiting = []
      list.forEach((resolve) => resolve())
    },
  }
}

function makeManager(options: { storage: StorageLike | null; pageId: string; now?: () => number; server?: ReturnType<typeof fakeServer> }) {
  const server = options.server ?? fakeServer()
  let tick: (() => void) | null = null
  const manager = createUploadManager({
    queueDeps: {
      request: server.request,
      now: () => Date.now(),
      setTimer: (callback, ms) => setTimeout(callback, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    },
    storage: options.storage,
    pageId: options.pageId,
    now: options.now ?? (() => Date.now()),
    every: (callback, ms) => {
      expect(ms).toBe(HEARTBEAT_MS)
      tick = callback
      return () => { tick = null }
    },
  })
  return { manager, server, heartbeat: () => tick?.() }
}

function entry(item: UploadFileLike) {
  return { file: item, fileName: item.name, target: { kind: 'episode' as const, season: 1, seriesFolder: 'OVNIs' }, destination: 'OVNIs / OVNIs S01', meta: meta(item) }
}

function kept(storage: ReturnType<typeof memoryStorage>) {
  return parseKept(storage.data.get(KEPT_KEY) ?? null)
}

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 1))
  expect(check()).toBe(true)
}

describe('what is kept while sending', () => {
  it('keeps every file put in the queue until it arrives, with its upload id once opened', async () => {
    const storage = memoryStorage()
    const { manager, server } = makeManager({ storage, pageId: 'page-a' })
    server.hold()
    const [e1, e2] = [file('OVNIs S01E01.mkv'), file('OVNIs S01E02.mkv')]
    manager.add([entry(e1), entry(e2)])

    await until(() => kept(storage).pages['page-a']?.files[0]?.uploadId === 'id-1')
    expect(kept(storage).pages['page-a'].files.map((f) => [f.deviceName, f.uploadId])).toEqual([['OVNIs S01E01.mkv', 'id-1'], ['OVNIs S01E02.mkv', null]])
    expect(manager.getSnapshot().unfinished).toBe(true)
    expect(manager.queuedFiles().map((f) => f.deviceName)).toEqual(['OVNIs S01E01.mkv', 'OVNIs S01E02.mkv'])

    server.release()
    await until(() => manager.getSnapshot().items.every((item) => item.status === 'done'))
    // Everything arrived: nothing is kept, the key is gone
    expect(storage.data.has(KEPT_KEY)).toBe(false)
    expect(manager.getSnapshot().unfinished).toBe(false)
    manager.dispose()
  })

  it('forgets a cancelled file', async () => {
    const storage = memoryStorage()
    const { manager, server } = makeManager({ storage, pageId: 'page-a' })
    server.hold()
    const [key] = manager.add([entry(file('OVNIs S01E01.mkv'))])
    await until(() => kept(storage).pages['page-a']?.files[0]?.uploadId === 'id-1')
    await manager.queue.cancel(key)
    expect(storage.data.has(KEPT_KEY)).toBe(false)
    manager.dispose()
  })

  it('says it is still there with a heartbeat, and nothing when it keeps nothing', () => {
    const storage = memoryStorage()
    let now = 1_000
    const { manager, server, heartbeat } = makeManager({ storage, pageId: 'page-a', now: () => now })
    heartbeat()
    expect(storage.data.has(KEPT_KEY)).toBe(false)
    server.hold()
    manager.add([entry(file('OVNIs S01E01.mkv'))])
    now = 50_000
    heartbeat()
    expect(kept(storage).pages['page-a'].seenAt).toBe(50_000)
    manager.dispose()
  })

  it('works without storage (refused by the browser): the queue still runs', async () => {
    const { manager } = makeManager({ storage: null, pageId: 'page-a' })
    manager.add([entry(file('OVNIs S01E01.mkv'))])
    await until(() => manager.getSnapshot().items[0]?.status === 'done')
    manager.dispose()
  })

  it('works when the storage throws', async () => {
    const throwing: StorageLike = {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
      removeItem: () => { throw new Error('denied') },
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { manager } = makeManager({ storage: throwing, pageId: 'page-a' })
    manager.add([entry(file('OVNIs S01E01.mkv'))])
    await until(() => manager.getSnapshot().items[0]?.status === 'done')
    expect(manager.getSnapshot().leftovers).toEqual([])
    manager.dispose()
    warn.mockRestore()
  })
})

describe('after a reload', () => {
  async function reloaded() {
    const storage = memoryStorage()
    const first = makeManager({ storage, pageId: 'page-a' })
    first.server.hold()
    first.manager.add([entry(file('OVNIs S01E01.mkv')), entry(file('OVNIs S01E02.mkv')), entry(file('OVNIs S01E03.mkv'))])
    await until(() => kept(storage).pages['page-a']?.files[0]?.uploadId === 'id-1')
    // The page is left (pagehide), the queue stops with it
    first.manager.close()
    first.manager.dispose()
    return { storage, second: makeManager({ storage, pageId: 'page-b' }) }
  }

  it('the next page takes over what was not sent, the started one with its upload id', async () => {
    const { storage, second } = await reloaded()
    expect(second.manager.getSnapshot().leftovers.map((f) => [f.deviceName, f.uploadId])).toEqual([
      ['OVNIs S01E01.mkv', 'id-1'], ['OVNIs S01E02.mkv', null], ['OVNIs S01E03.mkv', null],
    ])
    expect(Object.keys(kept(storage).pages)).toEqual(['page-b'])
    // A reload of the new page keeps them still
    second.manager.close()
    const third = makeManager({ storage, pageId: 'page-c' })
    expect(third.manager.getSnapshot().leftovers).toHaveLength(3)
    second.manager.dispose()
    third.manager.dispose()
  })

  it('a leftover goes away once its file is resumed, set aside or sent again', async () => {
    const { storage, second } = await reloaded()
    const { manager } = second
    second.server.hold()
    manager.adopt({
      file: file('OVNIs S01E01.mkv'),
      upload: { id: 'id-1', fileName: 'OVNIs S01E01.mkv', size: 60 * MB, received: 25 * MB },
      chunkSize: 25 * MB,
      destination: 'OVNIs / OVNIs S01',
      meta: meta(file('OVNIs S01E01.mkv')),
    })
    manager.resolveLeftovers([{ deviceName: 'OVNIs S01E02.mkv', size: 60 * MB, lastModified: 1_765_000_000_000 }])
    expect(manager.getSnapshot().leftovers.map((f) => f.deviceName)).toEqual(['OVNIs S01E03.mkv'])
    manager.add([entry(file('OVNIs S01E03.mkv'))])
    expect(manager.getSnapshot().leftovers).toEqual([])
    // Now kept as files of this page's queue
    expect(kept(storage).pages['page-b'].files.map((f) => f.deviceName)).toEqual(['OVNIs S01E01.mkv', 'OVNIs S01E03.mkv'])
    manager.dispose()
  })

  it('« Tout oublier » clears the list; an abandoned upload is no longer started', async () => {
    const { storage, second } = await reloaded()
    second.manager.detachUpload('id-1')
    expect(second.manager.getSnapshot().leftovers[0].uploadId).toBeNull()
    second.manager.forgetLeftovers()
    expect(second.manager.getSnapshot().leftovers).toEqual([])
    expect(storage.data.has(KEPT_KEY)).toBe(false)
    second.manager.dispose()
  })

  it('a page crashed is taken over once silent for too long', () => {
    const storage = memoryStorage()
    let now = 1_000_000
    const first = makeManager({ storage, pageId: 'page-a', now: () => now })
    first.server.hold()
    first.manager.add([entry(file('OVNIs S01E01.mkv'))])
    // No close: the browser was killed
    const early = makeManager({ storage, pageId: 'page-b', now: () => now + 5_000 })
    expect(early.manager.getSnapshot().leftovers).toEqual([])
    now += PAGE_STALE_MS + 1
    const late = makeManager({ storage, pageId: 'page-c', now: () => now })
    expect(late.manager.getSnapshot().leftovers.map((f) => f.deviceName)).toEqual(['OVNIs S01E01.mkv'])
    first.manager.dispose()
    early.manager.dispose()
    late.manager.dispose()
  })
})

describe('two tabs of the same browser', () => {
  it('a tab opened while another one sends takes nothing over, and each keeps its own files', async () => {
    const storage = memoryStorage()
    const a = makeManager({ storage, pageId: 'page-a' })
    a.server.hold()
    a.manager.add([entry(file('OVNIs S01E01.mkv'))])
    const b = makeManager({ storage, pageId: 'page-b' })
    expect(b.manager.getSnapshot().leftovers).toEqual([])
    b.server.hold()
    b.manager.add([entry(file('Heat.mkv'))])
    expect(Object.keys(kept(storage).pages).sort()).toEqual(['page-a', 'page-b'])
    // The first tab comes back from the browser's cache: it writes its own files again
    a.manager.close()
    a.manager.reopen()
    expect(kept(storage).pages['page-a'].closed).toBe(false)
    a.manager.dispose()
    b.manager.dispose()
  })
})

describe('what is kept of an upload listed by the server', () => {
  it('takes its series from its destination and the name on the device given', () => {
    expect(metaOfView({ kind: 'episode', fileName: 'OVNIs S01E02.mkv', size: 1, lastModified: 2, destination: 'OVNIs/OVNIs S01/OVNIs S01E02.mkv' }, 'ovnis.e02.mkv'))
      .toEqual({ deviceName: 'ovnis.e02.mkv', size: 1, lastModified: 2, kind: 'episode', fileName: 'OVNIs S01E02.mkv', series: 'OVNIs', destination: 'OVNIs / OVNIs S01' })
    expect(metaOfView({ kind: 'film', fileName: 'Heat.mkv', size: 1, lastModified: 2, destination: 'Heat.mkv' }, 'Heat.mkv').destination).toBe('Films')
  })
})
