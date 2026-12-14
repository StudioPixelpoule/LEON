/**
 * The admin catch-up never removes anything (lib/catch-up/steps.ts), even
 * when files of the catalogue are missing from the disk.
 *
 * The real steps run on real temporary folders for the films, the series and
 * the conversions, and on a stand-in database that records every request:
 * a film, an episode and a series whose files are gone stay in the catalogue,
 * no file or folder disappears, and no job of the conversion queue is
 * cancelled or dismissed. Along the way, the forgotten film is added and
 * queued, the catalogue's unconverted files are queued, and the failure and
 * the file outside the catalogue are left out.
 */

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { mkdir, readdir, rm, truncate, writeFile } from 'fs/promises'
import path from 'path'

type Row = Record<string, unknown>

interface Request {
  table: string
  action: 'select' | 'insert' | 'update' | 'upsert' | 'delete'
  filters: string[]
}

const disk = vi.hoisted(() => {
  // Folders read by the modules when they load: set before any import
  const { mkdtempSync } = require('fs') as typeof import('fs')
  const { tmpdir } = require('os') as typeof import('os')
  const { join } = require('path') as typeof import('path')
  const base = mkdtempSync(join(tmpdir(), 'leon-catch-up-'))
  const films = join(base, 'films')
  const series = join(base, 'series')
  const transcoded = join(base, 'transcoded')
  process.env.MEDIA_DIR = films
  process.env.PCLOUD_SERIES_PATH = series
  process.env.TRANSCODED_DIR = transcoded
  delete process.env.LEON_BACKGROUND_JOBS
  delete process.env.TMDB_API_KEY
  return { base, films, series, transcoded }
})

const database = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  requests: [] as Request[],
}))

/** A stand-in for the Supabase client: reads and writes the tables above, records every request */
vi.mock('@/lib/supabase', () => {
  type Filter = (row: Row) => boolean

  class Query implements PromiseLike<{ data: unknown; error: null; count: number | null }> {
    private action: Request['action'] = 'select'
    private values: Row | Row[] | null = null
    private readonly filters: Filter[] = []
    private readonly described: string[] = []
    private headOnly = false
    private one: 'single' | 'maybe' | null = null
    private window: [number, number] | null = null
    private max: number | null = null

    constructor(private readonly table: string) {}

    select(_columns?: string, options?: { head?: boolean }) {
      if (this.action === 'select') this.headOnly = options?.head === true
      return this
    }
    insert(values: Row | Row[]) { this.action = 'insert'; this.values = values; return this }
    upsert(values: Row | Row[]) { this.action = 'upsert'; this.values = values; return this }
    update(values: Row) { this.action = 'update'; this.values = values; return this }
    delete() { this.action = 'delete'; return this }
    eq(column: string, value: unknown) { return this.where(`eq ${column}`, row => row[column] === value) }
    in(column: string, values: unknown[]) { return this.where(`in ${column}`, row => values.includes(row[column])) }
    is(column: string, value: unknown) { return this.where(`is ${column}`, row => (row[column] ?? null) === value) }
    ilike(column: string) { return this.where(`ilike ${column}`, () => false) }
    or(filter: string) { this.described.push(`or ${filter}`); return this }
    order() { return this }
    range(from: number, to: number) { this.window = [from, to]; return this }
    limit(count: number) { this.max = count; return this }
    single() { this.one = 'single'; return this }
    maybeSingle() { this.one = 'maybe'; return this }

    private where(description: string, filter: Filter) {
      this.described.push(description)
      this.filters.push(filter)
      return this
    }

    private run() {
      database.requests.push({ table: this.table, action: this.action, filters: this.described })
      const rows = (database.tables[this.table] ??= [])
      const matching = rows.filter(row => this.filters.every(filter => filter(row)))

      let result: Row[]
      if (this.action === 'insert' || this.action === 'upsert') {
        const added = (Array.isArray(this.values) ? this.values : [this.values ?? {}])
          .map((row, index) => ({ id: `${this.table}-${rows.length + index + 1}`, ...row }))
        rows.push(...added)
        result = added
      } else if (this.action === 'update') {
        for (const row of matching) Object.assign(row, this.values)
        result = matching
      } else if (this.action === 'delete') {
        // Recorded only: the test fails on any removal
        result = matching
      } else {
        result = this.window ? matching.slice(this.window[0], this.window[1] + 1) : matching
        if (this.max !== null) result = result.slice(0, this.max)
      }

      const data = this.headOnly ? null : this.one ? result[0] ?? null : result
      return { data, error: null, count: this.headOnly ? matching.length : result.length }
    }

    then<A = { data: unknown; error: null; count: number | null }, B = never>(
      onFulfilled?: ((value: { data: unknown; error: null; count: number | null }) => A | PromiseLike<A>) | null,
      onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
    ): PromiseLike<A | B> {
      return Promise.resolve(this.run()).then(onFulfilled, onRejected)
    }
  }

  const client = { from: (table: string) => new Query(table) }
  return { createSupabaseAdmin: () => client, supabase: client }
})

/**
 * The size of the conversions folder is not what this test checks. The real
 * one is measured in the background by `nice ionice du` once the catch-up
 * reads the queue's stats, and written to transcoded/disk-usage.json without
 * anybody waiting for it: on Linux, where ionice exists, that write could land
 * while afterAll was removing the folder (ENOTEMPTY on GitHub). Same stand-in
 * as the other tests of the conversion service.
 */
vi.mock('@/lib/transcoding/disk-usage', () => ({
  createDiskUsageTracker: () => ({ getDiskUsage: () => '0 B' }),
}))

vi.mock('@/lib/tmdb', () => ({
  searchMovie: async () => [],
  getMovieDetails: async () => null,
  getTMDBImageUrl: (imagePath: string | null) => (imagePath ? `https://image.tmdb.org/t/p/w500${imagePath}` : null),
  getYearFromDate: () => null,
}))

const film = (name: string) => path.join(disk.films, name)
const episode = (name: string) => path.join(disk.series, 'Kaamelott', name)

/** Every file and folder under the temporary base, to compare before and after */
async function everything(dir: string = disk.base): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const found: string[] = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    // The state files the watcher and the queue write as they go
    if (full.startsWith(disk.transcoded) && entry.isFile()) continue
    found.push(full)
    if (entry.isDirectory()) found.push(...await everything(full))
  }
  return found.sort()
}

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})

  await mkdir(path.join(disk.series, 'Kaamelott'), { recursive: true })
  await mkdir(disk.films, { recursive: true })
  await mkdir(disk.transcoded, { recursive: true })
  for (const name of ['Dune (2021).mkv', 'Echec (2020).mkv', 'Hors catalogue.mkv']) await writeFile(film(name), 'video')
  await writeFile(episode('Kaamelott S01E01.mkv'), 'video')
  // Large enough to be imported (50 Mo at least), without taking the space
  await writeFile(film('Nouveau (2024).mkv'), '')
  await truncate(film('Nouveau (2024).mkv'), 60 * 1024 * 1024)

  // The queue remembers a definitive failure for Echec
  await writeFile(path.join(disk.transcoded, 'queue-state.json'), JSON.stringify({
    queue: [], completedJobs: [], isRunning: false, isPaused: false, lastSaved: '2026-12-12T09:00:00Z', version: 2,
    failedJobs: [{ id: 'f1', filepath: film('Echec (2020).mkv'), filename: 'Echec (2020).mkv', title: 'Echec (2020)', failedAt: '2026-12-11T09:00:00Z', reason: 'ffmpeg' }],
  }))

  database.tables = {
    media: [
      { id: 'dune', title: 'Dune', pcloud_fileid: film('Dune (2021).mkv'), tmdb_id: 438631, poster_url: 'https://example.test/dune.jpg' },
      { id: 'echec', title: 'Echec', pcloud_fileid: film('Echec (2020).mkv'), tmdb_id: 1, poster_url: 'https://example.test/echec.jpg' },
      // Its file is gone
      { id: 'gone', title: 'Disparu', pcloud_fileid: film('Disparu (1999).mkv'), tmdb_id: 2, poster_url: 'https://example.test/gone.jpg' },
    ],
    series: [
      { id: 'kaamelott', title: 'Kaamelott', local_folder_path: path.join(disk.series, 'Kaamelott'), tmdb_id: null, poster_url: null },
      // Its folder is gone
      { id: 'ghost', title: 'Ghost', local_folder_path: path.join(disk.series, 'Ghost'), tmdb_id: 3, poster_url: 'https://example.test/ghost.jpg' },
    ],
    episodes: [
      { id: 'k1', series_id: 'kaamelott', filepath: episode('Kaamelott S01E01.mkv'), season_number: 1, episode_number: 1, series: { title: 'Kaamelott' } },
      // Its file is gone
      { id: 'g1', series_id: 'ghost', filepath: path.join(disk.series, 'Ghost', 'Ghost S01E01.mkv'), season_number: 1, episode_number: 1, series: { title: 'Ghost' } },
    ],
  }
})

afterAll(async () => {
  vi.restoreAllMocks()
  await rm(disk.base, { recursive: true, force: true })
})

describe('the catch-up on real folders', () => {
  it('never removes anything, even when files of the catalogue are missing', async () => {
    const { default: transcodingService } = await import('@/lib/transcoding-service')
    const { startCatchUp } = await import('@/lib/catch-up/catch-up')
    const { realCatchUpSteps } = await import('@/lib/catch-up/steps')

    // No conversion runs here; the removals of the queue are watched
    vi.spyOn(transcodingService, 'start').mockResolvedValue()
    const removals = ['cancelJob', 'dismissFailed', 'deleteTranscoded', 'cleanupTranscoded', 'cleanupIncomplete'] as const
    const removalSpies = removals.map(name => vi.spyOn(transcodingService, name))
    await vi.waitFor(() => expect(transcodingService.getFailedJobs()).toHaveLength(1))

    const before = await everything()
    const result = await startCatchUp(realCatchUpSteps())

    // Nothing removed: no request, no file, no job
    expect(database.requests.filter(request => request.action === 'delete')).toEqual([])
    expect(database.tables.media.map(row => row.id)).toEqual(expect.arrayContaining(['dune', 'echec', 'gone']))
    expect(database.tables.series.map(row => row.id)).toEqual(expect.arrayContaining(['kaamelott', 'ghost']))
    expect(database.tables.episodes.map(row => row.id)).toEqual(expect.arrayContaining(['k1', 'g1']))
    expect(await everything()).toEqual(before)
    for (const spy of removalSpies) expect(spy).not.toHaveBeenCalled()
    expect(transcodingService.getFailedJobs().map(job => job.id)).toEqual(['f1'])

    // What it did: the forgotten film added and queued, the catalogue's unconverted files queued
    const queued = transcodingService.getQueue().map(job => job.filepath).sort()
    expect(queued).toEqual([film('Dune (2021).mkv'), film('Nouveau (2024).mkv'), episode('Kaamelott S01E01.mkv')].sort())
    expect(database.tables.media.some(row => row.pcloud_fileid === film('Nouveau (2024).mkv'))).toBe(true)
    expect(result).toEqual({ addedFilms: 1, addedEpisodes: 0, postersFound: 0, queued: 3, failedSteps: [] })
  }, 30_000)
})
