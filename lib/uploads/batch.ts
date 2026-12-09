/**
 * The files being prepared, taken together (TÉLÉVERSEMENT-3), pure:
 *
 * - their order: films first, then the episodes by series, season and
 *   episode number, the order in which they are listed and sent;
 * - « Pour tous les épisodes »: one series and one season set on every
 *   episode being prepared, films left alone, each line counted as chosen by
 *   hand and still editable after;
 * - the list of series folders arriving after the files were chosen: the
 *   series is looked for again, except where it was chosen by hand.
 */

import { checkSeason, checkSeriesName, episodeMarker } from './rules'
import { prepareDraft, seasonOf, type SeriesChoice, type SeriesDestination, type UploadDraft } from './prepare'

// ─── Order ──────────────────────────────────────────────────────────────────

/** « Épisode 2 » before « Épisode 10 », whatever the case and the accents */
const byName = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' })

/** The series of an episode as a person reads it: the folder, or the name of the new series */
export function seriesLabel(series: SeriesChoice): string {
  return series.mode === 'existing' ? series.folder : series.name.trim()
}

/** Numbers first in increasing order, then what has none */
function byNumber(a: number | null, b: number | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a - b
}

/**
 * Films first, by name; then episodes by series, season, episode number of
 * their « SxxEyy » mark, then by name (« E2 » before « E10 ») for those
 * without one. Last, the path they came from, so that the order never
 * depends on the order of reading.
 */
export function compareDrafts(a: UploadDraft, b: UploadDraft): number {
  if (a.kind !== b.kind) return a.kind === 'film' ? -1 : 1
  if (a.kind === 'episode') {
    const series = byName.compare(seriesLabel(a.series), seriesLabel(b.series))
    if (series !== 0) return series
    const season = byNumber(seasonOf(a), seasonOf(b))
    if (season !== 0) return season
    const episode = byNumber(episodeMarker(a.fileName)?.episode ?? null, episodeMarker(b.fileName)?.episode ?? null)
    if (episode !== 0) return episode
  }
  return byName.compare(a.fileName, b.fileName) || byName.compare(a.relativePath, b.relativePath)
}

/** A sorted copy */
export function sortDrafts(drafts: readonly UploadDraft[]): UploadDraft[] {
  return [...drafts].sort(compareDrafts)
}

// ─── « Pour tous les épisodes » ─────────────────────────────────────────────

/** The series and the season set for every episode at once */
export interface EpisodesSetting {
  series: SeriesChoice
  /** Text of the season field, kept as typed, as on a line */
  season: string
}

export function episodeCount(drafts: readonly UploadDraft[]): number {
  return drafts.filter((draft) => draft.kind === 'episode').length
}

/** From this many episodes on, « Pour tous les épisodes » is offered */
export const EPISODES_SETTING_FROM = 2

/**
 * What stops « Appliquer », in the words of the checks of a line; empty
 * when nothing. The checks of each line (its name and its « SxxEyy » mark
 * against the season) stay on the line.
 */
export function settingProblems(setting: EpisodesSetting, destinations: readonly SeriesDestination[]): string[] {
  const problems: string[] = []
  if (setting.series.mode === 'new') {
    const series = checkSeriesName(setting.series.name)
    if (!series.ok) problems.push(series.message)
  } else {
    const { folder } = setting.series
    if (!destinations.some((entry) => entry.folder === folder)) problems.push('Cette série n\'existe pas dans le dossier des séries.')
  }
  if (seasonOf(setting) === null) {
    // The server's own refusal of a season that is not a whole number
    const refused = checkSeason(Number.NaN)
    if (!refused.ok) problems.push(refused.message)
  }
  return problems
}

/**
 * Every episode gets the series and the season, counted as chosen by hand;
 * films are returned as they are. The order is left to sortDrafts.
 */
export function applyToEpisodes(drafts: readonly UploadDraft[], setting: EpisodesSetting): UploadDraft[] {
  return drafts.map((draft) => (
    draft.kind === 'episode'
      ? { ...draft, series: { ...setting.series }, season: setting.season.trim(), seriesChosenByHand: true }
      : draft
  ))
}

// ─── The series folders, arriving late ──────────────────────────────────────

/**
 * The list of series folders arrived after files were chosen: the closest
 * series is looked for again, from the name and the path of each file,
 * except where it was chosen by hand.
 */
export function refreshSeries(drafts: readonly UploadDraft[], destinations: readonly SeriesDestination[]): UploadDraft[] {
  return drafts.map((draft) => (
    draft.seriesChosenByHand
      ? draft
      : { ...draft, series: prepareDraft(draft.key, draft.file, destinations, draft.relativePath).series }
  ))
}
