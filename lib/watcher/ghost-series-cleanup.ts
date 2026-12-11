/**
 * Cleanup of the "ghost" series (PROTECTION-SÉRIES).
 *
 * A ghost is a series row whose folder sits deeper than one level under the
 * series folder (".../series/Show/Season 1"), created by a former parsing
 * error. Its episodes belong to the main series (".../series/Show"): they are
 * moved there (or deleted when the main series already has the same episode),
 * then the empty ghost is deleted.
 *
 * Guards (lib/series-safety.ts), checked before any change; when one blocks,
 * nothing at all is changed and the refusal is reported to the admin:
 * 1. the series folder is readable, and not empty while the database holds series;
 * 2. not too many series out of the configured folder, nor too many ghosts;
 * 3. not too many episodes whose file cannot be found, in total or in a series.
 * Besides:
 * - a series out of the configured folder is never a ghost: left alone, reported;
 * - a ghost whose main series is not in the database is left alone, reported:
 *   deleting it would delete its episodes with it (ON DELETE CASCADE);
 * - a ghost is deleted only once it holds no episode any more.
 *
 * The database and the disk are passed in, so every rule is tested with a
 * simulated database and disk (__tests__/lib/series-safety.test.ts).
 */

import fs from 'fs/promises'
import path from 'path'
import { fileExistsUnderAnyForm } from '@/lib/mass-removal-guard'
import {
  missingEpisodesRefusal,
  placeSeries,
  seriesFolderRefusal,
  seriesThresholdRefusal,
  type EpisodeFileCheck,
  type IgnoredSeries,
  type SeriesSafetyRefusal,
} from '@/lib/series-safety'

export interface SeriesRow {
  id: string
  title: string
  local_folder_path: string | null
}

export interface EpisodeRow {
  id: string
  series_id: string | null
  season_number: number | null
  episode_number: number | null
  filepath: string | null
}

/** What the cleanup reads and writes in the database */
export interface GhostCleanupStore {
  listSeries(): Promise<SeriesRow[]>
  /** Every episode of the database (all pages) */
  listEpisodes(): Promise<EpisodeRow[]>
  /** Episodes still attached to a series, read again right before deleting it */
  countEpisodes(seriesId: string): Promise<number>
  moveEpisode(episodeId: string, seriesId: string): Promise<void>
  deleteEpisode(episodeId: string): Promise<void>
  deleteSeries(seriesId: string): Promise<void>
}

/** What the cleanup reads on the NAS */
export interface GhostCleanupDisk {
  readdir(dir: string): Promise<string[]>
  access(filepath: string): Promise<void>
}

export interface GhostCleanupResult {
  status: 'nothing-to-do' | 'refused' | 'done'
  refusal: SeriesSafetyRefusal | null
  ignored: IgnoredSeries[]
  /** Ghost series deleted */
  removedSeries: number
  /** Episodes moved to their main series */
  movedEpisodes: number
  /** Ghost episodes deleted because the main series already had them */
  deletedDuplicates: number
}

/** Files checked at the same time, to keep the NAS responsive */
const FILE_CHECK_BATCH = 25

function episodeKey(season: number | null, episode: number | null): string {
  return `${season ?? '?'}|${episode ?? '?'}`
}

/** Whether each episode file is on the NAS; episodes without a recorded file are left out */
async function checkEpisodeFiles(
  episodes: EpisodeRow[],
  titles: Map<string, string>,
  disk: GhostCleanupDisk,
): Promise<EpisodeFileCheck[]> {
  const checkable = episodes.filter((episode) => episode.filepath && episode.series_id)
  const checks: EpisodeFileCheck[] = []
  for (let start = 0; start < checkable.length; start += FILE_CHECK_BATCH) {
    const batch = checkable.slice(start, start + FILE_CHECK_BATCH)
    const found = await Promise.all(
      batch.map((episode) => fileExistsUnderAnyForm(episode.filepath as string, (file) => disk.access(file)))
    )
    batch.forEach((episode, index) => {
      const seriesId = episode.series_id as string
      checks.push({ seriesId, seriesTitle: titles.get(seriesId) ?? seriesId, missing: !found[index] })
    })
  }
  return checks
}

export async function runGhostSeriesCleanup(input: {
  store: GhostCleanupStore
  disk: GhostCleanupDisk
  seriesDir: string
}): Promise<GhostCleanupResult> {
  const { store, disk, seriesDir } = input
  const result: GhostCleanupResult = {
    status: 'nothing-to-do',
    refusal: null,
    ignored: [],
    removedSeries: 0,
    movedEpisodes: 0,
    deletedDuplicates: 0,
  }
  const refuse = (refusal: SeriesSafetyRefusal): GhostCleanupResult => {
    console.warn(`[WATCHER] Ghost series cleanup refused (${refusal.reason}): ${refusal.message}`)
    return { ...result, status: 'refused', refusal, ignored: [] }
  }

  const allSeries = await store.listSeries()

  // Where each series stands, from its recorded folder only
  const ghosts: Array<{ series: SeriesRow; rootFolder: string }> = []
  const mainByFolder = new Map<string, SeriesRow>()
  for (const series of allSeries) {
    const placement = placeSeries(series.local_folder_path, seriesDir)
    if (placement.kind === 'ghost') ghosts.push({ series, rootFolder: placement.rootFolder })
    if (placement.kind === 'root') mainByFolder.set(path.resolve(series.local_folder_path as string), series)
    if (placement.kind === 'outside') {
      result.ignored.push({ title: series.title, folder: series.local_folder_path, reason: 'outside' })
    }
  }
  if (ghosts.length === 0 && result.ignored.length === 0) return result

  // Guards 1 and 2: the folder, then the shares of series concerned
  const folderRefusal = await seriesFolderRefusal(seriesDir, allSeries.length, (dir) => disk.readdir(dir))
  if (folderRefusal) return refuse(folderRefusal)
  const thresholdRefusal = seriesThresholdRefusal({
    ghosts: ghosts.length,
    outside: result.ignored.length,
    total: allSeries.length,
  })
  if (thresholdRefusal) return refuse(thresholdRefusal)

  for (const ignored of result.ignored) {
    console.warn(`[WATCHER] Series "${ignored.title}" is not under the series folder (${ignored.folder}): left alone`)
  }
  if (ghosts.length === 0) return { ...result, status: 'done' }

  // Guard 3: the episode files, in total and series by series
  const episodes = await store.listEpisodes()
  const titles = new Map(allSeries.map((series) => [series.id, series.title]))
  const episodesRefusal = missingEpisodesRefusal(await checkEpisodeFiles(episodes, titles, disk))
  if (episodesRefusal) return refuse(episodesRefusal)

  // Episode numbers each series already has, kept up to date as episodes move
  const keysBySeries = new Map<string, Set<string>>()
  for (const episode of episodes) {
    if (!episode.series_id) continue
    const keys = keysBySeries.get(episode.series_id) ?? new Set<string>()
    keys.add(episodeKey(episode.season_number, episode.episode_number))
    keysBySeries.set(episode.series_id, keys)
  }

  console.log(`[WATCHER] Ghost series cleanup: ${ghosts.length} ghost series found`)
  for (const { series: ghost, rootFolder } of ghosts) {
    const main = mainByFolder.get(rootFolder)
    if (!main) {
      console.warn(`[WATCHER] Ghost series "${ghost.title}" has no main series (${rootFolder}): left alone`)
      result.ignored.push({ title: ghost.title, folder: ghost.local_folder_path, reason: 'no-parent' })
      continue
    }

    try {
      const mainKeys = keysBySeries.get(main.id) ?? new Set<string>()
      keysBySeries.set(main.id, mainKeys)
      const ghostEpisodes = episodes.filter((episode) => episode.series_id === ghost.id)
      for (const episode of ghostEpisodes) {
        const key = episodeKey(episode.season_number, episode.episode_number)
        if (mainKeys.has(key)) {
          // The main series already has this episode: the ghost's copy is a duplicate
          await store.deleteEpisode(episode.id)
          result.deletedDuplicates++
        } else {
          await store.moveEpisode(episode.id, main.id)
          mainKeys.add(key)
          result.movedEpisodes++
        }
      }

      // Deleting a series deletes its episodes: only an empty ghost goes
      const left = await store.countEpisodes(ghost.id)
      if (left > 0) {
        console.warn(`[WATCHER] Ghost series "${ghost.title}" still holds ${left} episode(s): kept`)
        continue
      }
      await store.deleteSeries(ghost.id)
      result.removedSeries++
      console.log(
        `[WATCHER] Ghost series "${ghost.title}" merged into "${main.title}" ` +
        `(${ghostEpisodes.length} episode(s), path: ${ghost.local_folder_path})`
      )
    } catch (error) {
      console.error(
        `[WATCHER] Ghost series "${ghost.title}" could not be cleaned:`,
        error instanceof Error ? error.message : error
      )
    }
  }

  return { ...result, status: 'done' }
}

// ─── The real database and disk ─────────────────────────────────────────────

/** Rows read per page: PostgREST answers at most 1 000 rows per request */
const PAGE_SIZE = 1000

interface QueryAnswer<T> {
  data: T[] | null
  error: { message: string } | null
}

/** Fail loudly: a partial read must never pass for a complete one */
function rowsOf<T>(label: string, answer: QueryAnswer<T>): T[] {
  if (answer.error) throw new Error(`${label}: ${answer.error.message}`)
  return answer.data ?? []
}

function checkWrite(label: string, answer: { error: { message: string } | null }): void {
  if (answer.error) throw new Error(`${label}: ${answer.error.message}`)
}

/** The store over Supabase, with the client the watcher already uses */
export async function supabaseGhostCleanupStore(): Promise<GhostCleanupStore> {
  const supabase = (await import('@/lib/supabase')).createSupabaseAdmin()
  return {
    async listSeries() {
      const rows: SeriesRow[] = []
      for (let from = 0; ; from += PAGE_SIZE) {
        const page = rowsOf<SeriesRow>('series', await supabase
          .from('series')
          .select('id, title, local_folder_path')
          .order('id')
          .range(from, from + PAGE_SIZE - 1))
        rows.push(...page)
        if (page.length < PAGE_SIZE) return rows
      }
    },
    async listEpisodes() {
      const rows: EpisodeRow[] = []
      for (let from = 0; ; from += PAGE_SIZE) {
        const page = rowsOf<EpisodeRow>('episodes', await supabase
          .from('episodes')
          .select('id, series_id, season_number, episode_number, filepath')
          .order('id')
          .range(from, from + PAGE_SIZE - 1))
        rows.push(...page)
        if (page.length < PAGE_SIZE) return rows
      }
    },
    async countEpisodes(seriesId) {
      const { count, error } = await supabase
        .from('episodes')
        .select('id', { count: 'exact', head: true })
        .eq('series_id', seriesId)
      if (error) throw new Error(`episode count: ${error.message}`)
      return count ?? 0
    },
    async moveEpisode(episodeId, seriesId) {
      checkWrite('episode move', await supabase.from('episodes').update({ series_id: seriesId }).eq('id', episodeId))
    },
    async deleteEpisode(episodeId) {
      checkWrite('episode deletion', await supabase.from('episodes').delete().eq('id', episodeId))
    },
    async deleteSeries(seriesId) {
      checkWrite('series deletion', await supabase.from('series').delete().eq('id', seriesId))
    },
  }
}

export const nasDisk: GhostCleanupDisk = {
  readdir: (dir) => fs.readdir(dir),
  access: (filepath) => fs.access(filepath),
}
