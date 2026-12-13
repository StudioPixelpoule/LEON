/**
 * The timer of the episode title refresh (TITRES-ÉPISODES): one pass a few
 * minutes after start-up, then one a day. Each pass runs
 * lib/episode-titles/refresh.ts refreshProvisionalTitles().
 *
 * - It runs only where LEON_BACKGROUND_JOBS is « on » (SÉCURITÉ-TESTS): the
 *   Docker image of the NAS. Any other server never writes a title.
 * - Two passes never overlap in one process.
 * - While the column title_provisional does not exist (migration
 *   20261213_episode_title_provisional not applied), a pass does nothing and
 *   says so once; the next pass looks again, no restart needed.
 */

import { createSupabaseAdmin } from '@/lib/supabase'
import { BACKGROUND_JOBS_ENV, backgroundJobsEnabled } from '@/lib/background-jobs'
import { invalidateMediaCaches } from '@/lib/cache-invalidation'
import { fetchOriginalLanguage, fetchSeasonTitles } from './tmdb'
import { isMissingTitleColumn } from './insert'
import { refreshProvisionalTitles, type ProvisionalEpisode, type RefreshDeps, type RefreshOutcome } from './refresh'

export const REFRESH_MS = 24 * 60 * 60_000
/** The first pass waits for the server, the watcher and the first conversions to settle. */
const FIRST_PASS_DELAY_MS = 3 * 60_000
/** Between two TMDB calls: well under TMDB's limits. */
export const TMDB_PAUSE_MS = 300
const PAGE_SIZE = 1000

declare global {
  // eslint-disable-next-line no-var
  var __leonEpisodeTitleTimer: ReturnType<typeof setInterval> | undefined
}

/** The column of the migration is missing. */
export class TitleColumnMissing extends Error {
  constructor() {
    super('episodes.title_provisional is missing')
    this.name = 'TitleColumnMissing'
  }
}

/** The provisional episodes, with the TMDB id of their series (that of the series first). */
async function loadProvisional(): Promise<ProvisionalEpisode[]> {
  const supabase = createSupabaseAdmin()
  const rows: Array<{
    id: string
    series_id: string | null
    tmdb_series_id: number | null
    season_number: number
    episode_number: number
    title: string
  }> = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('episodes')
      .select('id, series_id, tmdb_series_id, season_number, episode_number, title')
      .eq('title_provisional', true)
      .order('id')
      .range(from, from + PAGE_SIZE - 1)
    if (error) {
      if (isMissingTitleColumn(error)) throw new TitleColumnMissing()
      throw new Error(`[DB] provisional episodes unreadable: ${error.message}`)
    }
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE_SIZE) break
  }
  if (rows.length === 0) return []

  const seriesIds = Array.from(new Set(rows.map(row => row.series_id).filter((id): id is string => Boolean(id))))
  const seriesTmdb = new Map<string, number>()
  for (let i = 0; i < seriesIds.length; i += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('series')
      .select('id, tmdb_id')
      .in('id', seriesIds.slice(i, i + PAGE_SIZE))
    if (error) throw new Error(`[DB] series unreadable: ${error.message}`)
    for (const series of data ?? []) {
      if (typeof series.tmdb_id === 'number') seriesTmdb.set(series.id, series.tmdb_id)
    }
  }

  const episodes: ProvisionalEpisode[] = []
  for (const row of rows) {
    const tmdbSeriesId = (row.series_id ? seriesTmdb.get(row.series_id) : undefined) ?? row.tmdb_series_id
    if (typeof tmdbSeriesId !== 'number') continue
    episodes.push({
      id: row.id,
      tmdbSeriesId,
      seasonNumber: row.season_number,
      episodeNumber: row.episode_number,
      title: row.title,
    })
  }
  return episodes
}

/** Conditional write: only while the episode is still provisional. */
async function writeTitle(episodeId: string, title: string, provisional: boolean): Promise<boolean> {
  const { data, error } = await createSupabaseAdmin()
    .from('episodes')
    .update({ title, title_provisional: provisional })
    .eq('id', episodeId)
    .eq('title_provisional', true)
    .select('id')
  if (error) {
    console.error(`[DB] episode ${episodeId} title not written: ${error.message}`)
    return false
  }
  return (data ?? []).length > 0
}

export function realRefreshDeps(): RefreshDeps {
  return {
    loadProvisional,
    fetchSeasonTitles,
    fetchOriginalLanguage,
    writeTitle,
    invalidateCaches: invalidateMediaCaches,
    pause: () => new Promise(resolve => setTimeout(resolve, TMDB_PAUSE_MS)),
  }
}

let running = false
let warnedMissing = false

/** One pass. Never throws, never overlaps another pass of this process. */
export async function refreshEpisodeTitlesOnce(deps: () => RefreshDeps = realRefreshDeps): Promise<RefreshOutcome | null> {
  if (running) return null
  if (!process.env.TMDB_API_KEY) {
    console.warn('[TMDB] episode titles: TMDB_API_KEY missing, refresh skipped')
    return null
  }
  running = true
  try {
    const outcome = await refreshProvisionalTitles(deps())
    warnedMissing = false
    console.log(
      `[TMDB] episode titles: provisional=${outcome.episodes} seasons=${outcome.seasons} calls=${outcome.tmdbCalls} `
      + `updated=${outcome.updated} french=${outcome.french} failedSeasons=${outcome.failedSeasons}`
    )
    return outcome
  } catch (error) {
    if (error instanceof TitleColumnMissing) {
      if (!warnedMissing) {
        warnedMissing = true
        console.warn('[TMDB] episode titles: column title_provisional missing, migration 20261213_episode_title_provisional not applied yet, refresh off')
      }
    } else {
      console.error(`[TMDB] episode titles refresh failed: ${error instanceof Error ? `${error.name}: ${error.message}` : 'unknown'}`)
    }
    return null
  } finally {
    running = false
  }
}

/** Start the timer once per process, only where background work is on. */
export function startEpisodeTitleRefresh(): boolean {
  if (!backgroundJobsEnabled()) {
    console.log(`[TMDB] episode titles refresh off (${BACKGROUND_JOBS_ENV} is not "on")`)
    return false
  }
  if (globalThis.__leonEpisodeTitleTimer) return true
  globalThis.__leonEpisodeTitleTimer = setInterval(() => { void refreshEpisodeTitlesOnce() }, REFRESH_MS)
  globalThis.__leonEpisodeTitleTimer.unref?.()
  setTimeout(() => { void refreshEpisodeTitlesOnce() }, FIRST_PASS_DELAY_MS).unref?.()
  console.log('[TMDB] episode titles refresh on: first pass in 3 minutes, then once a day')
  return true
}

/** Test helper. */
export function resetEpisodeTitleRefreshState(): void {
  running = false
  warnedMissing = false
}
