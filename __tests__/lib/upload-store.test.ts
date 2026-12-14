/**
 * The upload store (lib/uploads/store.ts) on real temporary folders: the
 * real 25 MiB chunk limit, one chunk at a time per upload, and the cleanup
 * of what an interrupted upload leaves. Nothing touches a real media folder.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, readdir, rm, truncate, utimes, writeFile } from 'fs/promises'
import os from 'os'
import path from 'path'
import { createUploadStore, getUploadStore, UploadError, type UploadStore } from '@/lib/uploads/store'
import { UPLOAD_CHUNK_SIZE } from '@/lib/uploads/limits'

const MB = 1024 * 1024
const HOUR = 60 * 60 * 1000

let base = ''
let films = ''
let series = ''
let now = 0
let store: UploadStore

function makeStore(chunkSize = UPLOAD_CHUNK_SIZE, onActivity?: () => void): UploadStore {
  return createUploadStore({
    filmsRoot: films,
    seriesRoot: series,
    chunkSize,
    freeSpaceMargin: 0,
    staleAfterMs: 48 * HOUR,
    freeBytes: async () => Number.MAX_SAFE_INTEGER,
    now: () => now,
    onActivity,
  })
}

function stream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

async function refusal(promise: Promise<unknown>): Promise<UploadError> {
  const error = await promise.then(() => null, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(UploadError)
  return error as UploadError
}

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), 'leon-upload-store-'))
  films = path.join(base, 'films')
  series = path.join(base, 'series')
  await mkdir(films)
  await mkdir(series)
  now = Date.now()
  store = makeStore()
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

describe('chunk size', () => {
  it('is 25 MiB for the store the routes use', () => {
    expect(UPLOAD_CHUNK_SIZE).toBe(25 * MB)
    expect(getUploadStore().chunkSize).toBe(25 * MB)
  })

  it('takes a chunk of exactly 25 MiB and refuses one byte more', async () => {
    const { upload } = await store.open({ type: 'film', fileName: 'Dune.mkv', size: 60 * MB, lastModified: 1 })

    const tooLarge = await refusal(store.receiveChunk(upload.id, 0, stream(new Uint8Array(25 * MB + 1)), null))
    expect(tooLarge).toMatchObject({ code: 'chunk-too-large', status: 413, received: 0 })

    expect(await store.receiveChunk(upload.id, 0, stream(new Uint8Array(25 * MB)), 25 * MB)).toEqual({ received: 25 * MB })
  })

  it('refuses a chunk announced above 25 MiB before reading it', async () => {
    const { upload } = await store.open({ type: 'film', fileName: 'Dune.mkv', size: 60 * MB, lastModified: 1 })
    const error = await refusal(store.receiveChunk(upload.id, 0, stream(new Uint8Array(1)), 25 * MB + 1))
    expect(error).toMatchObject({ code: 'chunk-too-large', status: 413 })
  })
})

describe('one chunk at a time', () => {
  it('refuses a second chunk, the completion and the abandon while a chunk is being written', async () => {
    store = makeStore(16)
    const { upload } = await store.open({ type: 'film', fileName: 'Dune.mkv', size: 60 * MB, lastModified: 1 })

    let finish: () => void = () => {}
    const slow = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8))
        finish = () => controller.close()
      },
    })
    const first = store.receiveChunk(upload.id, 0, slow, null)
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(await refusal(store.receiveChunk(upload.id, 0, stream(new Uint8Array(8)), 8))).toMatchObject({ code: 'busy', status: 409 })
    expect(await refusal(store.complete(upload.id))).toMatchObject({ code: 'busy', status: 409 })
    expect(await refusal(store.abort(upload.id))).toMatchObject({ code: 'busy', status: 409 })

    finish()
    expect(await first).toEqual({ received: 8 })
    expect(await store.receiveChunk(upload.id, 8, stream(new Uint8Array(8)), 8)).toEqual({ received: 16 })
  })
})

describe('cleanup', () => {
  it('erases what an upload left after 48 hours without activity, and nothing else', async () => {
    const staging = path.join(films, '.leon-uploads')
    await mkdir(staging)
    const orphan = '11111111-1111-4111-8111-111111111111'
    const recent = '22222222-2222-4222-8222-222222222222'
    await writeFile(path.join(staging, `${orphan}.part`), 'bytes without their record')
    await writeFile(path.join(staging, `${recent}.part`), 'recent')
    await writeFile(path.join(staging, 'notes.txt'), 'not an upload')
    const old = new Date(now - 49 * HOUR)
    await utimes(path.join(staging, `${orphan}.part`), old, old)
    await utimes(path.join(staging, 'notes.txt'), old, old)

    expect(await store.cleanupStale()).toBe(1)
    expect((await readdir(staging)).sort()).toEqual([`${recent}.part`, 'notes.txt'])
  })

  it('counts the activity of either file: a chunk received keeps the upload', async () => {
    store = makeStore(16)
    const { upload } = await store.open({ type: 'film', fileName: 'Dune.mkv', size: 60 * MB, lastModified: 1 })
    const staging = path.join(films, '.leon-uploads')
    const old = new Date(now - 72 * HOUR)
    await utimes(path.join(staging, `${upload.id}.json`), old, old)

    expect(await store.cleanupStale()).toBe(0)

    now += 49 * HOUR
    expect(await store.cleanupStale()).toBe(1)
    expect(await readdir(staging)).toEqual([])
  })
})

describe('activity reported for the updates (MISE-À-JOUR-1)', () => {
  let events = 0
  const film = { type: 'film', fileName: 'Dune.mkv', size: 60 * MB, lastModified: 1 }

  beforeEach(() => {
    events = 0
    store = makeStore(16, () => { events += 1 })
  })

  it('reports the opening of an upload, and its resumption', async () => {
    await store.open(film)
    expect(events).toBe(1)
    const again = await store.open(film)
    expect(again.resumed).toBe(true)
    expect(events).toBe(2)
  })

  it('reports each chunk, once accepted and once received', async () => {
    const { upload } = await store.open(film)
    events = 0
    await store.receiveChunk(upload.id, 0, stream(new Uint8Array(16)), 16)
    expect(events).toBe(2)
    await store.receiveChunk(upload.id, 16, stream(new Uint8Array(16)), 16)
    expect(events).toBe(4)
  })

  it('reports a chunk cut in the middle once: the browser tries again, or the upload waits to be resumed', async () => {
    const { upload } = await store.open(film)
    events = 0
    const cut = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(8)) },
      pull(controller) { controller.error(new Error('connection reset')) },
    })
    expect(await refusal(store.receiveChunk(upload.id, 0, cut, null))).toMatchObject({ code: 'interrupted', received: 8 })
    expect(events).toBe(1)
  })

  it('reports the completion, from its start to the file in place', async () => {
    // The smallest file accepted, fully received. Its bytes are not what is
    // checked here, so the received file is made sparse instead of written:
    // the completion's flush to disk (sync) then has nothing to write. 50 real
    // MiB to flush once took more than 5 s on GitHub's shared disk, and the
    // openings of the next tests waited behind it in the store's single queue.
    const size = 50 * MB
    const { upload } = await store.open({ ...film, size })
    await truncate(path.join(films, '.leon-uploads', `${upload.id}.part`), size)
    events = 0
    await store.complete(upload.id)
    expect(events).toBe(2)
  })

  it('reports nothing for a refused opening, chunk or completion', async () => {
    await refusal(store.open({ ...film, fileName: 'Dune.txt' }))
    const { upload } = await store.open(film)
    events = 0
    await refusal(store.receiveChunk(upload.id, 8, stream(new Uint8Array(8)), 8))
    await refusal(store.complete(upload.id))
    expect(events).toBe(0)
  })

  it('reports nothing for the screen reading the uploads, nor for an abandon', async () => {
    const { upload } = await store.open(film)
    events = 0
    await store.list()
    await store.get(upload.id)
    await store.destinations()
    await store.present({ files: [film] })
    await store.abort(upload.id)
    expect(events).toBe(0)
  })
})
