/**
 * IMPORT-DÉFAUTS: a file the import ignores (lib/watcher/import-rule.ts),
 * here an episode put out of the folder of a series, is never converted, by
 * any path: the watcher and its polling, the start-up consistency check and
 * the admin catch-up (which both go through the watcher and
 * filesMissingFromCatalogue), the conversion queue (addToQueue, scanAndQueue,
 * the saved queue read at start-up). A well-placed file still is.
 *
 * Real files in a temporary directory; the database and the importers are
 * stood in for.
 */

import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

const env = vi.hoisted(() => {
  const root = `${process.env.TMPDIR || '/tmp'}/leon-import-ignored-${process.pid}-${Date.now()}`.replace(/\/+/g, '/')
  // Read at import time by lib/watcher/types.ts and lib/transcoding/types.ts
  process.env.TRANSCODED_DIR = `${root}/transcoded`
  process.env.MEDIA_DIR = `${root}/media/films`
  process.env.PCLOUD_SERIES_PATH = `${root}/media/series`
  return { root, transcoded: `${root}/transcoded`, films: `${root}/media/films`, series: `${root}/media/series` }
})

const calls = vi.hoisted(() => ({
  importMovie: [] as string[],
  importEpisode: [] as string[],
  watcherQueued: [] as string[],
  savedQueue: null as null | { queue: Array<{ filepath: string }> },
}))

vi.mock('@/lib/watcher/movie-importer', () => ({
  importMovieToDatabase: async (filepath: string) => { calls.importMovie.push(filepath) },
  forceMarkAsTranscoded: async () => undefined,
}))
vi.mock('@/lib/watcher/episode-importer', () => ({
  importSeriesEpisode: async (filepath: string) => { calls.importEpisode.push(filepath) },
}))
// The service the watcher hands its files to
vi.mock('@/lib/transcoding-service', () => ({
  default: {
    addToQueue: async (filepath: string) => { calls.watcherQueued.push(filepath); return { id: 'job' } },
    getStats: async () => ({ isRunning: true, isPaused: false }),
    start: () => undefined,
  },
}))
vi.mock('@/lib/transcoding/state-manager', () => ({
  loadQueueState: async () => calls.savedQueue,
  saveQueueState: async () => undefined,
}))
vi.mock('@/lib/supabase', () => ({ createSupabaseAdmin: () => ({}) }))
vi.mock('@/lib/cache-invalidation', () => ({ invalidateMediaCaches: () => undefined }))

import { mkdirSync, writeFileSync, rmSync, truncateSync } from 'fs'
import path from 'path'
import { importIgnoreReason, isEpisodeFile } from '@/lib/watcher/import-rule'
import { catalogueIndex, filesMissingFromCatalogue } from '@/lib/watcher/db-consistency'
import { FileWatcher } from '@/lib/watcher/file-watcher'
import { addToQueue, type QueueContext } from '@/lib/transcoding/queue-manager'
import { TranscodingService } from '@/lib/transcoding/transcoding-service'
import type { TranscodeJob } from '@/lib/transcoding/types'

vi.spyOn(console, 'log').mockImplementation(() => undefined)
vi.spyOn(console, 'warn').mockImplementation(() => undefined)
vi.spyOn(console, 'error').mockImplementation(() => undefined)

/** An episode put in the films folder */
const LOOSE_IN_FILMS = () => `${env.films}/Severance S01E02.mkv`
/** An episode loose at the root of the series folder */
const LOOSE_IN_SERIES = () => `${env.series}/Severance S01E03.mkv`
/** An episode where it belongs */
const PLACED = () => `${env.series}/Severance/Saison 1/Severance S01E04.mkv`
/** A film */
const FILM = () => `${env.films}/Dune (2021).mkv`

const IGNORED = () => [LOOSE_IN_FILMS(), LOOSE_IN_SERIES()]

function addSource(filepath: string): void {
  mkdirSync(path.dirname(filepath), { recursive: true })
  writeFileSync(filepath, 'source')
}

/** A video big enough for the watcher (sparse: no real space taken) */
function addVideo(filepath: string): void {
  addSource(filepath)
  truncateSync(filepath, 60 * 1024 * 1024)
}

/** Run a watcher call through its 5-second stability wait */
async function throughWait<T>(work: Promise<T>): Promise<T> {
  let done = false
  const result = work.finally(() => { done = true })
  while (!done) {
    await new Promise(resolve => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(1000)
  }
  return result
}

function queueContext(): QueueContext & { queue: TranscodeJob[] } {
  return { queue: [], activeJobs: new Map(), completedJobs: [], saveState: async () => undefined }
}

/** The service without its constructor: no state file, no timers, no watcher. */
function service(): TranscodingService {
  const instance = Object.create(TranscodingService.prototype) as TranscodingService
  Object.assign(instance, queueContext(), {
    failedJobs: [],
    pauseWaiters: new Set(),
    suspension: { setManualHold: () => undefined },
  })
  return instance
}

beforeEach(() => {
  rmSync(env.root, { recursive: true, force: true })
  mkdirSync(env.transcoded, { recursive: true })
  mkdirSync(env.films, { recursive: true })
  mkdirSync(env.series, { recursive: true })
  calls.importMovie = []
  calls.importEpisode = []
  calls.watcherQueued = []
  calls.savedQueue = null
})

afterAll(() => {
  rmSync(env.root, { recursive: true, force: true })
})

describe('the rule', () => {
  it('ignores an episode out of the folder of a series, wherever it is put', () => {
    for (const filepath of IGNORED()) expect(importIgnoreReason(filepath)).toBe('episode-outside-series-folder')
    expect(importIgnoreReason(`/ailleurs/Severance S01E02.mkv`)).toBe('episode-outside-series-folder')
  })

  it('keeps a well-placed episode, whatever its name, and a film', () => {
    expect(importIgnoreReason(PLACED())).toBeNull()
    expect(importIgnoreReason(`${env.series}/Chernobyl/Chernobyl E01.mkv`)).toBeNull()
    expect(importIgnoreReason(FILM())).toBeNull()
    expect(isEpisodeFile(FILM())).toBe(false)
  })
})

describe('the watcher, its polling, the consistency check and the catch-up', () => {
  it('neither imports nor converts an ignored file it is handed, and still does a well-placed one', async () => {
    for (const filepath of [...IGNORED(), PLACED()]) addVideo(filepath)
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      const watcher = new FileWatcher()
      for (const filepath of IGNORED()) {
        await expect(throughWait(watcher.importForgottenFile(filepath))).resolves.toBe(false)
      }
      expect(calls.importMovie).toEqual([])
      expect(calls.importEpisode).toEqual([])
      expect(calls.watcherQueued).toEqual([])

      await expect(throughWait(watcher.importForgottenFile(PLACED()))).resolves.toBe(true)
      expect(calls.importEpisode).toEqual([PLACED()])
      expect(calls.watcherQueued).toEqual([PLACED()])
    } finally {
      vi.useRealTimers()
    }
  })

  it('never takes an ignored file for missing from the catalogue', () => {
    const missing = filesMissingFromCatalogue([...IGNORED(), PLACED(), FILM()], catalogueIndex([], []))
    expect(missing).toEqual([PLACED(), FILM()])
  })
})

describe('the conversion queue', () => {
  it('addToQueue refuses an ignored file and still queues a well-placed one', async () => {
    const ctx = queueContext()
    for (const filepath of IGNORED()) await expect(addToQueue(ctx, filepath)).resolves.toBeNull()
    expect(ctx.queue).toHaveLength(0)

    await expect(addToQueue(ctx, PLACED())).resolves.toMatchObject({ filepath: PLACED() })
    expect(ctx.queue.map(job => job.filepath)).toEqual([PLACED()])
  })

  it('scanAndQueue (start-up and catch-up) leaves an ignored file out', async () => {
    for (const filepath of [...IGNORED(), PLACED(), FILM()]) addSource(filepath)
    const instance = service()

    await expect(instance.scanAndQueue()).resolves.toBe(2)
    expect(instance.getQueue().map(job => job.filepath).sort()).toEqual([FILM(), PLACED()].sort())
  })

  it('the saved queue read at start-up loses the ignored files queued before the rule', async () => {
    calls.savedQueue = {
      queue: [...IGNORED(), PLACED()].map(filepath => ({ filepath, filename: path.basename(filepath) })),
      completedJobs: [],
      failedJobs: [],
      isPaused: false,
    } as unknown as typeof calls.savedQueue
    const instance = service()

    await (instance as unknown as { loadState(): Promise<void> }).loadState()
    expect(instance.getQueue().map(job => job.filepath)).toEqual([PLACED()])
  })
})
