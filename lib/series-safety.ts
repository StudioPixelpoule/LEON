/**
 * Safety checks of every automatic change that can remove or move series and
 * episodes in bulk (PROTECTION-SÉRIES), on the model of the films
 * (lib/missing-films-guard.ts) and with the same limits (lib/mass-removal-guard.ts).
 *
 * Found on 2026-12-09: LEON started with the series folder pointed at an empty
 * temporary folder took all 44 series for "ghosts" and would have deleted
 * them, episodes included (the database deletes the episodes of a series with
 * it). A NAS disk that is not mounted, a renamed folder or a wrong setting
 * would do the same in production. So, before any bulk change:
 * - the series folder must be readable, and not empty while the database
 *   holds series;
 * - a series whose folder is not under the configured series folder is never
 *   a ghost: it is left alone and reported;
 * - more than a small share of the series touched at once, or of the
 *   episodes whose file cannot be found (in total, or within one series),
 *   is taken for an accident: nothing is done, and the admin is told.
 *
 * Every refusal carries a French sentence that the Tableau de bord shows as is.
 */

import path from 'path'
import { MASS_REMOVAL_LIMIT, exceedsMassLimit, readFolderState } from '@/lib/mass-removal-guard'

// ─── Where a series folder stands ───────────────────────────────────────────

/**
 * The direct child of `seriesDir` that holds `folder` (the folder of the
 * series itself), or null when `folder` is not strictly under `seriesDir`.
 * Computed in one step: the former loop climbed parent by parent and never
 * ended for a folder outside `seriesDir` (the parent of "/" is "/").
 */
export function seriesRootOf(folder: string, seriesDir: string): string | null {
  const root = path.resolve(seriesDir)
  const relative = path.relative(root, path.resolve(folder))
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return null
  }
  return path.join(root, relative.split(path.sep)[0])
}

export type SeriesPlacement =
  /** A direct child of the series folder: a normal series */
  | { kind: 'root' }
  /** Deeper under the series folder: a duplicate created by a parsing error */
  | { kind: 'ghost'; rootFolder: string }
  /** Not under the configured series folder: never touched */
  | { kind: 'outside' }
  /** No folder recorded: nothing to judge */
  | { kind: 'no-folder' }

export function placeSeries(folder: string | null | undefined, seriesDir: string): SeriesPlacement {
  if (!folder) return { kind: 'no-folder' }
  const root = seriesRootOf(folder, seriesDir)
  if (!root) return { kind: 'outside' }
  return path.resolve(folder) === root ? { kind: 'root' } : { kind: 'ghost', rootFolder: root }
}

// ─── Refusals ───────────────────────────────────────────────────────────────

export type SeriesSafetyReason = 'folder' | 'outside' | 'threshold' | 'episodes'

export interface SeriesSafetyRefusal {
  reason: SeriesSafetyReason
  /** French sentence shown as is by the Tableau de bord */
  message: string
}

const NOTHING_TOUCHED = "aucune série ni aucun épisode n'est touché."
const CHECK_NAS = 'Vérifiez que le dossier des séries est bien accessible sur le NAS.'
const LIMIT_TEXT = `${Math.round(MASS_REMOVAL_LIMIT.share * 100)} % ou ${MASS_REMOVAL_LIMIT.count}`

function count(value: number, one: string, many: string): string {
  return `${value} ${value === 1 ? one : many}`
}

/** "« A », « B » et 3 autres" */
function titleList(titles: string[], shown = 3): string {
  const quoted = titles.slice(0, shown).map((title) => `« ${title} »`)
  const rest = titles.length - quoted.length
  if (rest > 0) return `${quoted.join(', ')} et ${count(rest, 'autre', 'autres')}`
  if (quoted.length <= 1) return quoted.join('')
  return `${quoted.slice(0, -1).join(', ')} et ${quoted[quoted.length - 1]}`
}

/**
 * Refusal when the series folder cannot be read, or holds nothing while the
 * database holds series (an empty folder with an empty catalogue is fine).
 */
export async function seriesFolderRefusal(
  dir: string,
  seriesInDatabase: number,
  readdir?: (path: string) => Promise<string[]>,
): Promise<SeriesSafetyRefusal | null> {
  const folder = await readFolderState(dir, readdir)
  if (folder.state === 'unreadable') {
    console.warn(`[WATCHER] Series folder unreadable (${dir}):`, folder.error)
    return {
      reason: 'folder',
      message: `Le dossier des séries est illisible : ${NOTHING_TOUCHED} ${CHECK_NAS}`,
    }
  }
  if (folder.state === 'empty' && seriesInDatabase > 0) {
    return {
      reason: 'folder',
      message:
        `Le dossier des séries est vide alors que la base compte ${count(seriesInDatabase, 'série', 'séries')} : ` +
        `${NOTHING_TOUCHED} ${CHECK_NAS}`,
    }
  }
  return null
}

/**
 * Refusal when the series out of the configured folder, or the ghosts about
 * to be removed, are an abnormal share of the series.
 * - Many series out of the folder: the setting of the folder looks wrong.
 * - Many ghosts at once: a parsing error makes one ghost, not tens.
 */
export function seriesThresholdRefusal(input: {
  ghosts: number
  outside: number
  total: number
}): SeriesSafetyRefusal | null {
  const { ghosts, outside, total } = input
  if (exceedsMassLimit(outside, total)) {
    return {
      reason: 'outside',
      message:
        `${count(outside, "série n'est pas rangée", 'séries ne sont pas rangées')} sous le dossier des séries configuré, ` +
        `sur ${count(total, 'série', 'séries')} : le réglage du dossier semble faux, ${NOTHING_TOUCHED} ${CHECK_NAS}`,
    }
  }
  if (exceedsMassLimit(ghosts, total)) {
    return {
      reason: 'threshold',
      message:
        `${count(ghosts, 'série serait retirée', 'séries seraient retirées')} d'un coup comme doublons, ` +
        `sur ${count(total, 'série', 'séries')}, plus que la limite de sécurité (${LIMIT_TEXT} séries) : ` +
        `${NOTHING_TOUCHED} ${CHECK_NAS}`,
    }
  }
  return null
}

/** One episode of the database and whether its file was found on the NAS */
export interface EpisodeFileCheck {
  seriesId: string
  seriesTitle: string
  missing: boolean
}

/**
 * Whether the missing episodes of one series look like an accident: the same
 * limit as for the whole catalogue, applied within the series, and every
 * episode of the series gone at once. A single episode is never a bulk
 * removal: one file really deleted must still be taken into account.
 */
function seriesLooksUnmounted(missing: number, total: number): boolean {
  if (missing < 2) return false
  return missing === total || exceedsMassLimit(missing, total)
}

/**
 * Refusal when the episodes whose file cannot be found exceed the limit in
 * total, or within one series. Such a NAS looks partly unmounted: no bulk
 * change is trusted until it is back.
 */
export function missingEpisodesRefusal(episodes: EpisodeFileCheck[]): SeriesSafetyRefusal | null {
  const missingTotal = episodes.filter((episode) => episode.missing).length
  if (missingTotal === 0) return null

  if (exceedsMassLimit(missingTotal, episodes.length)) {
    return {
      reason: 'episodes',
      message:
        `${count(missingTotal, 'épisode semble disparu', 'épisodes semblent disparus')} ` +
        `sur ${count(episodes.length, 'épisode vérifié', 'épisodes vérifiés')}, ` +
        `plus que la limite de sécurité (${LIMIT_TEXT} épisodes) : ${NOTHING_TOUCHED} ${CHECK_NAS}`,
    }
  }

  const bySeries = new Map<string, { title: string; total: number; missing: number }>()
  for (const episode of episodes) {
    const entry = bySeries.get(episode.seriesId) ?? { title: episode.seriesTitle, total: 0, missing: 0 }
    entry.total++
    if (episode.missing) entry.missing++
    bySeries.set(episode.seriesId, entry)
  }
  const struck = Array.from(bySeries.values()).filter((entry) => seriesLooksUnmounted(entry.missing, entry.total))
  if (struck.length === 0) return null

  const first = struck[0]
  const detail = struck.length === 1
    ? first.missing === first.total
      ? `Tous les épisodes de « ${first.title} » (${first.total}) semblent disparus`
      : `${first.missing} épisodes de « ${first.title} » sur ${first.total} semblent disparus`
    : `Une grande part des épisodes de ${titleList(struck.map((entry) => entry.title))} semble disparue`
  return { reason: 'episodes', message: `${detail} : ${NOTHING_TOUCHED} ${CHECK_NAS}` }
}

// ─── Last report, read by the Tableau de bord ───────────────────────────────

/** A series the cleanup left alone, and why */
export interface IgnoredSeries {
  title: string
  folder: string | null
  /** Not under the configured series folder, or a ghost whose main series is not in the database */
  reason: 'outside' | 'no-parent'
}

export interface SeriesSafetyReport {
  /** ISO date of the check */
  checkedAt: string
  /** Set when a guard blocked the cleanup: nothing was changed */
  refusal: SeriesSafetyRefusal | null
  /** Series left alone by a cleanup that went on for the others */
  ignored: IgnoredSeries[]
}

declare global {
  // The watcher (started by instrumentation.ts) and the admin routes may load
  // separate copies of this module: the report lives on the global object.
  // eslint-disable-next-line no-var
  var __leonSeriesSafetyReport: SeriesSafetyReport | null | undefined
}

/** Keep the outcome of the last check; a report with nothing to say is cleared */
export function recordSeriesSafetyReport(report: SeriesSafetyReport): void {
  globalThis.__leonSeriesSafetyReport = report.refusal || report.ignored.length > 0 ? report : null
}

/** The last check that has something to say, null when all is well */
export function getSeriesSafetyReport(): SeriesSafetyReport | null {
  return globalThis.__leonSeriesSafetyReport ?? null
}
