/**
 * The real steps of the admin catch-up (lib/catch-up/catch-up.ts), on the
 * NAS folders, the catalogue's database, TMDB and the conversion service.
 *
 * Reads and adds only: nothing here removes a record, a series, an episode,
 * a file or a job of the conversion queue.
 */

import { createSupabaseAdmin } from '@/lib/supabase'
import { invalidateMediaCaches } from '@/lib/cache-invalidation'
import { getMovieDetails, searchMovie } from '@/lib/tmdb'
import { unicodeForms } from '@/lib/unicode-forms'
import fileWatcher from '@/lib/file-watcher'
import transcodingService from '@/lib/transcoding-service'
import { pathKey } from '@/lib/transcoding/failed-jobs'
import { MEDIA_DIR, SERIES_DIR } from '@/lib/watcher/types'
import { scanDirectory } from '@/lib/watcher/file-monitor'
import {
  catalogueIndex,
  filesMissingFromCatalogue,
  type CatalogueEpisode,
  type CatalogueMovie,
} from '@/lib/watcher/db-consistency'
import { beginScan } from '@/lib/scan/scan-runner'
import { getScanState } from '@/lib/scan/scan-state'
import { runScan } from '@/lib/scan/series-scanner'
import { searchMissingPosters, supabasePosterStore } from './poster-search'
import type { CatalogueCount, CatchUpSteps } from './catch-up'

/** Read page by page: the database answers at most 1000 rows at once */
const PAGE_SIZE = 1000

/** While the automatic series scan runs, its state is read this often */
const SERIES_SCAN_POLL_MS = 2000

type Client = ReturnType<typeof createSupabaseAdmin>

async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1)
    if (error) throw new Error(error.message)
    rows.push(...((data ?? []) as T[]))
    if (!data || data.length < PAGE_SIZE) return rows
  }
}

/** Every film and episode of the catalogue, with what tells whether a file is in it */
async function readCatalogue(client: Client): Promise<{ movies: CatalogueMovie[]; episodes: CatalogueEpisode[] }> {
  const [movies, episodes] = await Promise.all([
    readAll<CatalogueMovie>((from, to) => client.from('media').select('title, pcloud_fileid').order('id').range(from, to)),
    readAll<CatalogueEpisode>((from, to) => client.from('episodes')
      .select('filepath, season_number, episode_number, series:series_id(title)').order('id').range(from, to)),
  ])
  return { movies, episodes }
}

/** The video files of the films and series folders */
async function filesOnDisk(): Promise<string[]> {
  const [films, series] = await Promise.all([scanDirectory(MEDIA_DIR), scanDirectory(SERIES_DIR)])
  return [...films, ...series]
}

async function countCatalogue(client: Client): Promise<CatalogueCount> {
  const [films, episodes] = await Promise.all([
    client.from('media').select('id', { count: 'exact', head: true }),
    client.from('episodes').select('id', { count: 'exact', head: true }),
  ])
  if (films.error) throw new Error(films.error.message)
  if (episodes.error) throw new Error(episodes.error.message)
  return { films: films.count ?? 0, episodes: episodes.count ?? 0 }
}

/** Step 1: the files the catalogue lacks, by the rule and the path of the automatic import */
async function importForgottenFiles(client: Client): Promise<number> {
  const [files, catalogue] = await Promise.all([filesOnDisk(), readCatalogue(client)])
  const missing = filesMissingFromCatalogue(files, catalogueIndex(catalogue.movies, catalogue.episodes, unicodeForms))
  console.log(`[CATCH-UP] ${missing.length} file(s) on disk missing from the catalogue`)

  let queued = 0
  for (const filepath of missing) {
    if (await fileWatcher.importForgottenFile(filepath)) queued++
  }
  return queued
}

/** Step 3: the series scan; when the automatic one is running, it does the work and is waited for */
async function completeSeries(): Promise<void> {
  if (beginScan()) {
    await runScan()
    return
  }
  console.log('[CATCH-UP] A series scan is already running: waiting for it')
  while (getScanState().isRunning) {
    await new Promise(resolve => setTimeout(resolve, SERIES_SCAN_POLL_MS))
  }
  const error = getScanState().error
  if (error) throw new Error(error)
}

/**
 * Step 4: the files of the catalogue not converted yet. Left out: the files
 * outside the catalogue and the failures (Transcodage screen). The service is
 * started unless it is running or paused, as the automatic import does.
 */
async function queueUnconverted(client: Client): Promise<number> {
  const catalogue = await readCatalogue(client)
  const inCatalogue = new Set<string>()
  for (const movie of catalogue.movies) if (movie.pcloud_fileid) inCatalogue.add(pathKey(movie.pcloud_fileid))
  for (const episode of catalogue.episodes) if (episode.filepath) inCatalogue.add(pathKey(episode.filepath))
  const failed = new Set(transcodingService.getFailedJobs().map(job => pathKey(job.filepath)))

  const queued = await transcodingService.scanAndQueue((filepath) => {
    const key = pathKey(filepath)
    return !inCatalogue.has(key) || failed.has(key)
  })

  if (queued > 0) {
    const stats = await transcodingService.getStats()
    if (!stats.isRunning && !stats.isPaused) void transcodingService.start()
  }
  return queued
}

/** The steps of the catch-up on the real NAS, database and services */
export function realCatchUpSteps(): CatchUpSteps {
  const client = createSupabaseAdmin()
  return {
    countCatalogue: () => countCatalogue(client),
    importForgottenFiles: () => importForgottenFiles(client),
    searchMissingPosters: () => searchMissingPosters(
      supabasePosterStore(client as unknown as Parameters<typeof supabasePosterStore>[0]),
      { details: (tmdbId) => getMovieDetails(tmdbId), search: (title, year) => searchMovie(title, year) }
    ),
    completeSeries,
    queueUnconverted: () => queueUnconverted(client),
    refreshCaches: () => invalidateMediaCaches(),
  }
}
