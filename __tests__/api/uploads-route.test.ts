/**
 * /api/admin/uploads (TÉLÉVERSEMENT-1): the routes, on real temporary
 * folders standing for the films and series folders of the NAS. Nothing
 * here touches a real media folder nor the database: the watcher is not
 * started, and the films and series roots are temporary folders.
 *
 * The chunk size is shrunk to 16 bytes and the smallest file to 1 byte so
 * that a file in several chunks stays tiny; the real limits are checked in
 * upload-rules.test.ts and upload-store.test.ts.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import { mkdtemp, mkdir, readFile, readdir, rm, utimes, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import os from 'os'
import path from 'path'
import { NextRequest } from 'next/server'
import { ActivityTracker } from '@/lib/server-activity'

const CHUNK = 16
const MARGIN = 1000

const state = vi.hoisted(() => ({
  auth: { user: { id: 'admin-id', email: 'admin@example.test' }, error: null as string | null, status: undefined as 401 | 403 | undefined } as {
    user: { id: string; email: string } | null
    error: string | null
    status?: 401 | 403
  },
  free: Number.MAX_SAFE_INTEGER,
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => state.auth,
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message, authenticated: false }, { status }),
}))

vi.mock('@/lib/uploads/disk-space', () => ({ freeBytes: async () => state.free }))

vi.mock('@/lib/uploads/limits', () => ({
  UPLOAD_CHUNK_SIZE: 16,
  UPLOAD_FREE_SPACE_MARGIN: 1000,
  UPLOAD_STALE_AFTER_MS: 48 * 60 * 60 * 1000,
  UPLOAD_MIN_FILE_SIZE: 1,
  UPLOAD_MAX_FILE_SIZE: 1024 * 1024 * 1024 * 1024,
  UPLOAD_MAX_NAME_LENGTH: 200,
  UPLOAD_MAX_SERIES_NAME_LENGTH: 100,
  UPLOAD_PRESENCE_MAX_FILES: 12,
}))

let base = ''
let films = ''
let series = ''

const BASE_URL = 'http://localhost:3000/api/admin/uploads'
const ADMIN = { user: { id: 'admin-id', email: 'admin@example.test' }, error: null }

type Json = Record<string, unknown>

async function routes() {
  return {
    collection: await import('@/app/api/admin/uploads/route'),
    destinations: await import('@/app/api/admin/uploads/destinations/route'),
    one: await import('@/app/api/admin/uploads/[id]/route'),
    complete: await import('@/app/api/admin/uploads/[id]/complete/route'),
    present: await import('@/app/api/admin/uploads/present/route'),
  }
}

async function result(response: Response): Promise<{ status: number; json: Json }> {
  return { status: response.status, json: (await response.json()) as Json }
}

async function openUpload(body: unknown) {
  const { collection } = await routes()
  return result(await collection.POST(new NextRequest(BASE_URL, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })))
}

async function listUploads() {
  const { collection } = await routes()
  return result(await collection.GET(new NextRequest(BASE_URL)))
}

async function destinations() {
  const { destinations } = await routes()
  return result(await destinations.GET(new NextRequest(`${BASE_URL}/destinations`)))
}

/** POST /api/admin/uploads/present with `body` as is (TÉLÉVERSEMENT-4) */
async function askPresent(body: unknown) {
  const { present } = await routes()
  return result(await present.POST(new NextRequest(`${BASE_URL}/present`, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })))
}

async function getUpload(id: string) {
  const { one } = await routes()
  return result(await one.GET(new NextRequest(`${BASE_URL}/${id}`), { params: { id } }))
}

/** A PUT whose body is `bytes`; `declare` sends the Content-Length header */
async function putChunk(id: string, offset: number | string, bytes: Uint8Array, declare = true) {
  const { one } = await routes()
  const request = new NextRequest(`${BASE_URL}/${id}?offset=${offset}`, {
    method: 'PUT',
    // Uint8Array is a valid body at run time; the DOM typings of this TypeScript version disagree
    body: bytes as unknown as BodyInit,
    headers: declare ? { 'content-length': String(bytes.length) } : {},
  })
  return result(await one.PUT(request, { params: { id } }))
}

/** A PUT whose connection is cut after `bytes` were sent */
async function putCutChunk(id: string, offset: number, bytes: Uint8Array) {
  const { one } = await routes()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
    },
    pull(controller) {
      controller.error(new Error('connection reset'))
    },
  })
  // A stream body needs `duplex`, which the RequestInit typings do not know yet
  const init = { method: 'PUT', body, duplex: 'half' } as unknown as ConstructorParameters<typeof NextRequest>[1]
  const request = new NextRequest(`${BASE_URL}/${id}?offset=${offset}`, init)
  return result(await one.PUT(request, { params: { id } }))
}

async function completeUpload(id: string) {
  const { complete } = await routes()
  return result(await complete.POST(new NextRequest(`${BASE_URL}/${id}/complete`, { method: 'POST' }), { params: { id } }))
}

async function abortUpload(id: string) {
  const { one } = await routes()
  return result(await one.DELETE(new NextRequest(`${BASE_URL}/${id}`, { method: 'DELETE' }), { params: { id } }))
}

/** Bytes 0, 1, 2… of a file of `size` bytes */
function content(size: number): Uint8Array {
  return Uint8Array.from({ length: size }, (_, index) => index % 251)
}

/** Send `data` in chunks of CHUNK bytes from `from` */
async function sendAll(id: string, data: Uint8Array, from = 0) {
  let received = from
  while (received < data.length) {
    const answer = await putChunk(id, received, data.subarray(received, received + CHUNK))
    expect(answer.status).toBe(200)
    received = answer.json.received as number
  }
  return received
}

function film(fileName: string, size: number, extra: Json = {}): Json {
  return { type: 'film', fileName, size, lastModified: 1_700_000_000_000, ...extra }
}

function episode(fileName: string, size: number, extra: Json): Json {
  return { type: 'episode', fileName, size, lastModified: 1_700_000_000_000, ...extra }
}

/** Every file under `dir`, relative to it */
async function tree(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath ?? (entry as unknown as { path: string }).path, entry.name)))
    .sort()
}

// These routes act only on LEON of the NAS (lib/nas-only.ts): these tests stand on it
beforeEach(() => {
  vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

beforeAll(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), 'leon-uploads-'))
  films = path.join(base, 'films')
  series = path.join(base, 'series')
  // Read once by lib/watcher/types when the routes are first imported
  process.env.MEDIA_DIR = films
  process.env.PCLOUD_SERIES_PATH = series
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

beforeEach(async () => {
  await rm(films, { recursive: true, force: true })
  await rm(series, { recursive: true, force: true })
  await mkdir(films, { recursive: true })
  await mkdir(series, { recursive: true })
  state.auth = { ...ADMIN }
  state.free = Number.MAX_SAFE_INTEGER
})

describe('a film sent in several chunks', () => {
  it('lands at the root of the films folder, byte for byte, and leaves nothing behind', async () => {
    const data = content(40)
    const opened = await openUpload(film('Dune (2021).mkv', data.length))
    expect(opened.status).toBe(201)
    expect(opened.json).toMatchObject({ chunkSize: CHUNK, resumed: false, upload: { received: 0, destination: 'Dune (2021).mkv', kind: 'film' } })
    const id = (opened.json.upload as Json).id as string

    // While it is sent, the file lives in .leon-uploads only
    await putChunk(id, 0, data.subarray(0, CHUNK))
    expect(await tree(films)).toEqual([`.leon-uploads/${id}.json`, `.leon-uploads/${id}.part`])

    expect(await sendAll(id, data, CHUNK)).toBe(40)
    expect((await getUpload(id)).json).toMatchObject({ upload: { received: 40, size: 40 } })

    const done = await completeUpload(id)
    expect(done).toEqual({ status: 200, json: { path: 'Dune (2021).mkv', kind: 'film' } })
    expect(new Uint8Array(await readFile(path.join(films, 'Dune (2021).mkv')))).toEqual(data)
    expect(await tree(films)).toEqual(['Dune (2021).mkv'])
    expect((await listUploads()).json.uploads).toEqual([])
    expect((await getUpload(id)).status).toBe(404)
  })

  // lastModified is listed so that the screen checks the file chosen again before resuming (TÉLÉVERSEMENT-2)
  it('is listed while in progress, to be resumed after a page reload', async () => {
    const opened = await openUpload(film('Dune.mkv', 40))
    const id = (opened.json.upload as Json).id as string
    await putChunk(id, 0, content(16))

    const listed = await listUploads()
    expect(listed.status).toBe(200)
    expect(listed.json).toMatchObject({ chunkSize: CHUNK, uploads: [{ id, fileName: 'Dune.mkv', size: 40, lastModified: 1_700_000_000_000, received: 16 }] })
  })
})

describe('resume', () => {
  it('goes on after a cut connection from the bytes really received', async () => {
    const data = content(40)
    const id = ((await openUpload(film('Dune.mkv', 40))).json.upload as Json).id as string
    await putChunk(id, 0, data.subarray(0, 16))

    const cut = await putCutChunk(id, 16, data.subarray(16, 22))
    expect(cut.status).toBe(400)
    expect(cut.json).toMatchObject({ code: 'interrupted', received: 22 })

    // The page is reloaded: the same file is opened again and given back
    const again = await openUpload(film('Dune.mkv', 40))
    expect(again.status).toBe(200)
    expect(again.json).toMatchObject({ resumed: true, upload: { id, received: 22 } })

    expect(await sendAll(id, data, 22)).toBe(40)
    expect((await completeUpload(id)).status).toBe(200)
    expect(new Uint8Array(await readFile(path.join(films, 'Dune.mkv')))).toEqual(data)
  })

  it('opens a new upload when the file changed (other size or date)', async () => {
    const first = ((await openUpload(film('Dune.mkv', 40))).json.upload as Json).id
    const other = await openUpload(film('Dune.mkv', 40, { lastModified: 1_800_000_000_000 }))
    expect(other.status).toBe(409)
    expect(other.json).toMatchObject({ code: 'upload-in-progress' })
    expect((await listUploads()).json.uploads).toMatchObject([{ id: first }])
  })

  it('refuses a chunk sent twice or ahead, with the bytes really received', async () => {
    const data = content(40)
    const id = ((await openUpload(film('Dune.mkv', 40))).json.upload as Json).id as string
    await putChunk(id, 0, data.subarray(0, 16))

    expect(await putChunk(id, 0, data.subarray(0, 16))).toMatchObject({ status: 409, json: { code: 'offset-mismatch', received: 16 } })
    expect(await putChunk(id, 32, data.subarray(32, 40))).toMatchObject({ status: 409, json: { code: 'offset-mismatch', received: 16 } })
    expect((await getUpload(id)).json).toMatchObject({ upload: { received: 16 } })
  })

  it('refuses a missing or malformed offset', async () => {
    const id = ((await openUpload(film('Dune.mkv', 40))).json.upload as Json).id as string
    for (const offset of ['', '-1', 'abc', '1.5']) {
      expect(await putChunk(id, offset, content(4))).toMatchObject({ status: 400, json: { code: 'invalid-offset' } })
    }
  })
})

describe('chunk size', () => {
  it('refuses a chunk above the chunk size, announced or not, and keeps nothing of it', async () => {
    const id = ((await openUpload(film('Dune.mkv', 100))).json.upload as Json).id as string

    expect(await putChunk(id, 0, content(CHUNK + 1))).toMatchObject({ status: 413, json: { code: 'chunk-too-large', received: 0 } })
    expect(await putChunk(id, 0, content(CHUNK + 1), false)).toMatchObject({ status: 413, json: { code: 'chunk-too-large', received: 0 } })
    expect((await getUpload(id)).json).toMatchObject({ upload: { received: 0 } })
    expect((await readFile(path.join(films, '.leon-uploads', `${id}.part`))).length).toBe(0)
  })

  it('refuses a chunk going past the size announced', async () => {
    const id = ((await openUpload(film('Dune.mkv', 20))).json.upload as Json).id as string
    await putChunk(id, 0, content(16))
    expect(await putChunk(id, 16, content(8))).toMatchObject({ status: 400, json: { code: 'chunk-beyond-end', received: 16 } })
    expect((await getUpload(id)).json).toMatchObject({ upload: { received: 16 } })
  })
})

describe('names', () => {
  it('refuses a file that is not a video', async () => {
    expect(await openUpload(film('Dune.txt', 40))).toMatchObject({ status: 400, json: { code: 'invalid-extension' } })
  })

  it.each(['../Dune.mkv', '../../etc/Dune.mkv', 'sub/Dune.mkv', '/tmp/Dune.mkv', 'Du\u0000ne.mkv', 'Du\rne.mkv', '.Dune.mkv'])(
    'refuses the dangerous name %j and writes nothing',
    async (name) => {
      expect(await openUpload(film(name, 40))).toMatchObject({ status: 400, json: { code: 'invalid-name' } })
      expect(await tree(base)).toEqual([])
    },
  )

  it('refuses a film named like an episode: the watcher would import it as one', async () => {
    expect(await openUpload(film('Kaamelott S01E01.mkv', 40))).toMatchObject({ status: 400, json: { code: 'looks-like-episode' } })
  })

  it('refuses an unknown type and a body that is not JSON', async () => {
    expect(await openUpload({ ...film('Dune.mkv', 40), type: 'music' })).toMatchObject({ status: 400, json: { code: 'invalid-kind' } })
    const { collection } = await routes()
    const answer = await result(await collection.POST(new NextRequest(BASE_URL, { method: 'POST', body: 'not json' })))
    expect(answer).toMatchObject({ status: 400, json: { code: 'invalid-body' } })
  })

  it('refuses a malformed or unknown upload id', async () => {
    expect(await getUpload('../../etc')).toMatchObject({ status: 400, json: { code: 'invalid-id' } })
    expect(await putChunk('../x', 0, content(4))).toMatchObject({ status: 400, json: { code: 'invalid-id' } })
    expect(await getUpload('00000000-0000-4000-8000-000000000000')).toMatchObject({ status: 404, json: { code: 'not-found' } })
  })
})

describe('episodes', () => {
  async function sendEpisode(fileName: string, extra: Json) {
    const data = content(24)
    const opened = await openUpload(episode(fileName, data.length, extra))
    expect(opened.status).toBe(201)
    const id = (opened.json.upload as Json).id as string
    await sendAll(id, data)
    return { opened, done: await completeUpload(id) }
  }

  it('refuses an episode without « SxxEyy »', async () => {
    await mkdir(path.join(series, 'Kaamelott'))
    expect(await openUpload(episode('Kaamelott episode 1.mkv', 24, { seriesFolder: 'Kaamelott', season: 1 })))
      .toMatchObject({ status: 400, json: { code: 'missing-episode-marker' } })
  })

  it('refuses a season other than the one of the name', async () => {
    await mkdir(path.join(series, 'Kaamelott'))
    expect(await openUpload(episode('Kaamelott S02E01.mkv', 24, { seriesFolder: 'Kaamelott', season: 1 })))
      .toMatchObject({ status: 400, json: { code: 'season-mismatch' } })
  })

  it('refuses a missing season, an unknown series and a series both chosen and named', async () => {
    await mkdir(path.join(series, 'Kaamelott'))
    expect(await openUpload(episode('Kaamelott S01E01.mkv', 24, { seriesFolder: 'Kaamelott' })))
      .toMatchObject({ status: 400, json: { code: 'invalid-season' } })
    expect(await openUpload(episode('Kaamelott S01E01.mkv', 24, { seriesFolder: 'Inconnue', season: 1 })))
      .toMatchObject({ status: 400, json: { code: 'series-not-found' } })
    expect(await openUpload(episode('Kaamelott S01E01.mkv', 24, { seriesFolder: 'Kaamelott', newSeriesName: 'X', season: 1 })))
      .toMatchObject({ status: 400, json: { code: 'invalid-series' } })
    expect(await openUpload(episode('Kaamelott S01E01.mkv', 24, { season: 1 })))
      .toMatchObject({ status: 400, json: { code: 'invalid-series' } })
    expect(await openUpload(episode('Kaamelott S01E01.mkv', 24, { newSeriesName: '../Kaamelott', season: 1 })))
      .toMatchObject({ status: 400, json: { code: 'invalid-series' } })
  })

  it('creates the series and its season folder for a new series', async () => {
    const { opened, done } = await sendEpisode('Severance S01E01.mkv', { newSeriesName: '  Severance ', season: 1 })
    expect(opened.json).toMatchObject({ upload: { destination: 'Severance/Severance S01/Severance S01E01.mkv' } })
    expect(done).toEqual({ status: 200, json: { path: 'Severance/Severance S01/Severance S01E01.mkv', kind: 'episode' } })
    expect(await tree(series)).toEqual(['Severance/Severance S01/Severance S01E01.mkv'])
  })

  it('puts two episodes of a new series in the same folder, opened before either is finished', async () => {
    const first = await openUpload(episode('Severance S01E01.mkv', 24, { newSeriesName: 'Severance', season: 1 }))
    const second = await openUpload(episode('Severance S01E02.mkv', 24, { newSeriesName: 'severance', season: 1 }))
    for (const opened of [first, second]) {
      const id = (opened.json.upload as Json).id as string
      await sendAll(id, content(24))
      expect((await completeUpload(id)).status).toBe(200)
    }
    expect(await tree(series)).toEqual(['Severance/Severance S01/Severance S01E01.mkv', 'Severance/Severance S01/Severance S01E02.mkv'])
  })

  it('goes into the existing season folder written with another case', async () => {
    await mkdir(path.join(series, 'Better call saul', 'Better Call Saul S01'), { recursive: true })
    const { done } = await sendEpisode('Better Call Saul S01E03.mkv', { seriesFolder: 'Better call saul', season: 1 })
    expect(done.json).toMatchObject({ path: 'Better call saul/Better Call Saul S01/Better Call Saul S01E03.mkv' })
    expect(await readdir(path.join(series, 'Better call saul'))).toEqual(['Better Call Saul S01'])
  })

  it('uses the existing folder when a « new » series name is an existing one with another case', async () => {
    await mkdir(path.join(series, 'Kaamelott', 'Kaamelott S01'), { recursive: true })
    const { done } = await sendEpisode('Kaamelott S01E01.mkv', { newSeriesName: 'kaamelott', season: 1 })
    expect(done.json).toMatchObject({ path: 'Kaamelott/Kaamelott S01/Kaamelott S01E01.mkv' })
    expect((await readdir(series)).filter((name) => name !== '.leon-uploads')).toEqual(['Kaamelott'])
  })

  it('creates « <series> SNN » for a new season of an existing series', async () => {
    await mkdir(path.join(series, 'Kaamelott', 'Kaamelott S01'), { recursive: true })
    const { done } = await sendEpisode('Kaamelott S02E01.mkv', { seriesFolder: 'Kaamelott', season: 2 })
    expect(done.json).toMatchObject({ path: 'Kaamelott/Kaamelott S02/Kaamelott S02E01.mkv' })
  })

  it('puts the episode of a mini-series kept without season folders at the root of its folder', async () => {
    await mkdir(path.join(series, 'Chernobyl'))
    await writeFile(path.join(series, 'Chernobyl', 'Chernobyl S01E01.mkv'), 'x')
    const { done } = await sendEpisode('Chernobyl S01E02.mkv', { seriesFolder: 'Chernobyl', season: 1 })
    expect(done.json).toMatchObject({ path: 'Chernobyl/Chernobyl S01E02.mkv' })
    expect(await tree(series)).toEqual(['Chernobyl/Chernobyl S01E01.mkv', 'Chernobyl/Chernobyl S01E02.mkv'])
  })
})

describe('destinations', () => {
  it('lists the series folders and their seasons, read-only, without hidden folders', async () => {
    await mkdir(path.join(series, 'Kaamelott', 'Kaamelott S02'), { recursive: true })
    await mkdir(path.join(series, 'Kaamelott', 'Kaamelott S01'), { recursive: true })
    await mkdir(path.join(series, 'Better call saul', 'Better Call Saul S01'), { recursive: true })
    await mkdir(path.join(series, 'Chernobyl'))
    await writeFile(path.join(series, 'Chernobyl', 'Chernobyl S01E01.mkv'), 'x')
    await mkdir(path.join(series, '.leon-uploads'))
    await mkdir(path.join(series, '@eaDir'))
    await writeFile(path.join(series, 'notes.txt'), 'x')
    const before = await tree(series)

    const answer = await destinations()

    expect(answer.status).toBe(200)
    expect(answer.json).toEqual({
      series: [
        { folder: 'Better call saul', seasons: [{ number: 1, folder: 'Better Call Saul S01' }], seasonless: false },
        { folder: 'Chernobyl', seasons: [], seasonless: true },
        {
          folder: 'Kaamelott',
          seasons: [
            { number: 1, folder: 'Kaamelott S01' },
            { number: 2, folder: 'Kaamelott S02' },
          ],
          seasonless: false,
        },
      ],
    })
    expect(await tree(series)).toEqual(before)
  })
})

describe('already on the NAS (TÉLÉVERSEMENT-4)', () => {
  it('says, for each file in order, whether it is at the destination the opening would compute, and nothing else', async () => {
    await writeFile(path.join(films, 'Amélie.mkv'), 'existing')
    await mkdir(path.join(series, 'OVNIs', 'OVNIs S01'), { recursive: true })
    await writeFile(path.join(series, 'OVNIs', 'OVNIs S01', 'OVNIs S01E01.mkv'), 'existing')
    await mkdir(path.join(series, 'Chernobyl'))
    await writeFile(path.join(series, 'Chernobyl', 'Chernobyl S01E01.mkv'), 'existing')
    const before = await tree(base)

    const answer = await askPresent({
      files: [
        // Under the other writing of its accents
        { type: 'film', fileName: 'Amélie.mkv' },
        { type: 'film', fileName: 'Heat.mkv' },
        { type: 'episode', fileName: 'OVNIs S01E01.mkv', season: 1, seriesFolder: 'OVNIs' },
        { type: 'episode', fileName: 'OVNIs S01E02.mkv', season: 1, seriesFolder: 'OVNIs' },
        // A « new » series that exists with another case, a mini-series kept without season folders
        { type: 'episode', fileName: 'OVNIs S01E01.mkv', season: 1, newSeriesName: 'ovnis' },
        { type: 'episode', fileName: 'Chernobyl S01E01.mkv', season: 1, seriesFolder: 'Chernobyl' },
        // A new series: nothing there
        { type: 'episode', fileName: 'Severance S01E01.mkv', season: 1, newSeriesName: 'Severance' },
      ],
    })

    expect(answer).toEqual({ status: 200, json: { present: [true, false, true, false, true, true, false] } })
    // Read-only: nothing created, not even a folder
    expect(await tree(base)).toEqual(before)
    expect(existsSync(path.join(series, 'Severance'))).toBe(false)
  })

  it('answers false, never a path, for what the opening would refuse or what lies outside the films and series folders', async () => {
    await writeFile(path.join(base, 'secret.mkv'), 'outside')
    await mkdir(path.join(series, 'OVNIs', 'OVNIs S01'), { recursive: true })
    await writeFile(path.join(series, 'OVNIs', 'OVNIs S01', 'OVNIs S01E01.mkv'), 'existing')

    const answer = await askPresent({
      files: [
        { type: 'film', fileName: '../secret.mkv' },
        { type: 'film', fileName: '..' },
        { type: 'film', fileName: 'films/../../secret.mkv' },
        { type: 'episode', fileName: 'secret S01E01.mkv', season: 1, newSeriesName: '..' },
        { type: 'episode', fileName: 'OVNIs S01E01.mkv', season: 1, seriesFolder: '../series/OVNIs' },
        { type: 'episode', fileName: 'OVNIs S01E01.mkv', season: 1, seriesFolder: 'Inconnue' },
        // Season other than the one of the name, film named like an episode, not a video
        { type: 'episode', fileName: 'OVNIs S01E01.mkv', season: 2, seriesFolder: 'OVNIs' },
        { type: 'film', fileName: 'OVNIs S01E01.mkv' },
        { type: 'film', fileName: 'Amélie.txt' },
        { type: 'other', fileName: 'Heat.mkv' },
        'Heat.mkv',
        null,
      ],
    })

    expect(answer).toEqual({ status: 200, json: { present: Array(12).fill(false) } })
    await rm(path.join(base, 'secret.mkv'))
  })

  it('refuses a body that is not a list, or a list too long', async () => {
    for (const body of ['pas du JSON', {}, { files: 'Heat.mkv' }, { files: Array(13).fill({ type: 'film', fileName: 'Heat.mkv' }) }]) {
      expect(await askPresent(body)).toMatchObject({ status: 400, json: { code: 'invalid-body' } })
    }
    // The limit itself passes (12 here)
    expect(await askPresent({ files: Array(12).fill({ type: 'film', fileName: 'Heat.mkv' }) })).toEqual({ status: 200, json: { present: Array(12).fill(false) } })
  })
})

describe('never over an existing file', () => {
  it('refuses a film whose name exists under the other writing of its accents', async () => {
    await writeFile(path.join(films, 'Amélie.mkv'), 'existing')
    expect(await openUpload(film('Amélie.mkv', 40))).toMatchObject({ status: 409, json: { code: 'already-exists' } })

    await rm(path.join(films, 'Amélie.mkv'))
    await writeFile(path.join(films, 'Amélie.mkv'), 'existing')
    expect(await openUpload(film('Amélie.mkv', 40))).toMatchObject({ status: 409, json: { code: 'already-exists' } })
  })

  it('refuses an episode already in its season folder', async () => {
    await mkdir(path.join(series, 'Kaamelott', 'Kaamelott S01'), { recursive: true })
    await writeFile(path.join(series, 'Kaamelott', 'Kaamelott S01', 'Kaamelott S01E01.mkv'), 'existing')
    expect(await openUpload(episode('Kaamelott S01E01.mkv', 24, { seriesFolder: 'Kaamelott', season: 1 })))
      .toMatchObject({ status: 409, json: { code: 'already-exists' } })
  })

  it('refuses to complete when the file appeared at its place meanwhile, and leaves it untouched', async () => {
    const id = ((await openUpload(film('Dune.mkv', 24))).json.upload as Json).id as string
    await sendAll(id, content(24))
    await writeFile(path.join(films, 'Dune.mkv'), 'copied by hand')

    expect(await completeUpload(id)).toMatchObject({ status: 409, json: { code: 'already-exists' } })
    expect(await readFile(path.join(films, 'Dune.mkv'), 'utf8')).toBe('copied by hand')
    expect((await getUpload(id)).json).toMatchObject({ upload: { received: 24 } })
  })
})

describe('free space', () => {
  it('refuses a file when the volume would keep less than the margin', async () => {
    state.free = 40 + MARGIN - 1
    expect(await openUpload(film('Dune.mkv', 40))).toMatchObject({ status: 507, json: { code: 'insufficient-space' } })
    expect(await tree(films)).toEqual([])

    state.free = 40 + MARGIN
    expect((await openUpload(film('Dune.mkv', 40))).status).toBe(201)
  })

  it('counts only the bytes still to come when an upload is resumed', async () => {
    const id = ((await openUpload(film('Dune.mkv', 40))).json.upload as Json).id as string
    await putChunk(id, 0, content(16))
    state.free = 24 + MARGIN
    expect(await openUpload(film('Dune.mkv', 40))).toMatchObject({ status: 200, json: { resumed: true } })
  })
})

describe('completion and abandon', () => {
  it('refuses to complete an incomplete file, with the bytes received', async () => {
    const id = ((await openUpload(film('Dune.mkv', 40))).json.upload as Json).id as string
    await putChunk(id, 0, content(16))
    expect(await completeUpload(id)).toMatchObject({ status: 409, json: { code: 'size-mismatch', received: 16 } })
    expect(existsSync(path.join(films, 'Dune.mkv'))).toBe(false)
  })

  it('abandons an upload and erases its files', async () => {
    const id = ((await openUpload(film('Dune.mkv', 40))).json.upload as Json).id as string
    await putChunk(id, 0, content(16))
    expect(await abortUpload(id)).toEqual({ status: 200, json: { success: true } })
    expect(await tree(films)).toEqual([])
    expect((await getUpload(id)).status).toBe(404)
    expect((await abortUpload(id)).status).toBe(404)
  })
})

describe('cleanup', () => {
  async function age(root: string, id: string, hours: number) {
    const when = new Date(Date.now() - hours * 60 * 60 * 1000)
    for (const file of [`${id}.part`, `${id}.json`]) await utimes(path.join(root, '.leon-uploads', file), when, when)
  }

  it('erases the uploads without activity for more than 48 hours when an upload is opened', async () => {
    const old = ((await openUpload(film('Old.mkv', 40))).json.upload as Json).id as string
    const recent = ((await openUpload(film('Recent.mkv', 40))).json.upload as Json).id as string
    await age(films, old, 49)
    await age(films, recent, 47)

    await openUpload(film('New.mkv', 40))

    const files = await tree(films)
    expect(files.some((file) => file.includes(old))).toBe(false)
    expect(files.some((file) => file.includes(recent))).toBe(true)
  })

  it('erases them too when the uploads are listed', async () => {
    await mkdir(path.join(series, 'Kaamelott'))
    const old = ((await openUpload(episode('Kaamelott S01E01.mkv', 24, { seriesFolder: 'Kaamelott', season: 1 }))).json.upload as Json).id as string
    await age(series, old, 72)

    expect((await listUploads()).json.uploads).toEqual([])
    expect(await readdir(path.join(series, '.leon-uploads'))).toEqual([])
  })
})

describe('access', () => {
  const ID = '00000000-0000-4000-8000-000000000000'
  const calls: Array<[string, () => Promise<{ status: number }>]> = [
    ['GET list', () => listUploads()],
    ['POST open', () => openUpload(film('Dune.mkv', 40))],
    ['GET destinations', () => destinations()],
    ['GET one', () => getUpload(ID)],
    ['PUT chunk', () => putChunk(ID, 0, content(4))],
    ['DELETE', () => abortUpload(ID)],
    ['POST complete', () => completeUpload(ID)],
    ['POST present', () => askPresent({ files: [{ type: 'film', fileName: 'Dune.mkv' }] })],
  ]

  it.each(calls)('%s answers 401 without a valid session and writes nothing', async (_name, call) => {
    state.auth = { user: null, error: 'Non authentifié', status: 401 }
    expect((await call()).status).toBe(401)
    expect(await tree(base)).toEqual([])
  })

  it.each(calls)('%s answers 403 to someone who is not an administrator and writes nothing', async (_name, call) => {
    state.auth = { user: null, error: 'Accès réservé aux administrateurs', status: 403 }
    expect((await call()).status).toBe(403)
    expect(await tree(base)).toEqual([])
  })
})

describe('LEON busy for the updates while an upload goes on (MISE-À-JOUR-1)', () => {
  const THREE_MINUTES = 3 * 60 * 1000
  let now = 0

  async function busy(): Promise<boolean> {
    const { GET } = await import('@/app/api/health/route')
    return ((await (await GET()).json()) as Json).busy as boolean
  }

  beforeEach(() => {
    now = 1_000_000
    // A fresh tracker with a simulated clock, in place of the process one
    globalThis.__leonActivityTracker = new ActivityTracker(() => now)
  })

  it('opening, each chunk and the completion make LEON busy for 3 minutes', async () => {
    const data = content(40)
    expect(await busy()).toBe(false)

    const id = ((await openUpload(film('Dune.mkv', data.length))).json.upload as Json).id as string
    expect(await busy()).toBe(true)
    now += THREE_MINUTES
    expect(await busy()).toBe(false)

    await putChunk(id, 0, data.subarray(0, CHUNK))
    now += THREE_MINUTES - 1
    expect(await busy()).toBe(true)
    // An upload paused or waiting to be resumed keeps nothing busy
    now += 1
    expect(await busy()).toBe(false)

    await sendAll(id, data, CHUNK)
    now += THREE_MINUTES
    expect(await busy()).toBe(false)
    await completeUpload(id)
    expect(await busy()).toBe(true)
  })

  it('looking at the upload screen does not make LEON busy', async () => {
    const id = ((await openUpload(film('Dune.mkv', 40))).json.upload as Json).id as string
    now += THREE_MINUTES
    await listUploads()
    await getUpload(id)
    await destinations()
    await askPresent({ files: [{ type: 'film', fileName: 'Dune.mkv' }] })
    await abortUpload(id)
    expect(await busy()).toBe(false)
  })

  it('a refused request does not make LEON busy', async () => {
    state.auth = { user: null, error: 'Accès réservé aux administrateurs', status: 403 }
    await openUpload(film('Dune.mkv', 40))
    expect(await busy()).toBe(false)
  })
})
