/**
 * Admin Médiathèque list (ADMIN-4A): the rules and the French wording of the
 * list of films and series. Pure: no database, no file system, no clock (the
 * caller passes `now`), so each rule is tested on its own.
 *
 * Shared by the route that answers the list (GET /api/admin/library-search
 * with view=list) and by the screen that shows it.
 *
 * Rules:
 * - a film is "converting" when the conversion service is working on its
 *   file, "converted" when the database says so, "pending" otherwise;
 * - a series is "converting" when one of its episodes is, "converted" when it
 *   has episodes and none awaits its conversion, "pending" otherwise;
 * - the date of a conversion is only shown when it is known (the end marker
 *   the conversion writes); nothing is guessed;
 * - a film or a series is "without a poster" by the rule of the former
 *   Affiches screen: no poster, a placeholder poster, or no TMDB id (ADMIN-4C).
 */

import { countLabel, formatCount } from '@/lib/admin-overview-text'
import type { CatchUpResult, CatchUpStep } from '@/lib/catch-up/catch-up'
import type { CatalogReading } from '@/lib/admin-overview'

const FRENCH = 'fr-FR'

export type LibraryKind = 'movie' | 'series'
export type ConversionState = 'converted' | 'converting' | 'pending'

/** Rows shown at first, and added by each "Afficher plus" */
export const LIBRARY_PAGE_SIZE = 50
/** Largest slice the route answers */
export const LIBRARY_MAX_PAGE_SIZE = 100
/** Shortest text that counts as a search */
export const LIBRARY_MIN_QUERY_LENGTH = 2
/** Leading cast members whose name is searched (the rule of the films page) */
export const PEOPLE_CAST_LIMIT = 10
/** Most films or series a person search adds to the title matches */
export const PEOPLE_MATCH_LIMIT = 100

// ─── Route answer (list mode) ───────────────────────────────────────────────

export interface LibraryMovieAnswer {
  id: string
  title: string
  year: number | null
  poster_url: string | null
  pcloud_fileid: string | null
  tmdb_id: number | null
  created_at: string | null
  is_transcoded: boolean | null
  conversion: ConversionState
  /** ISO date of the end of the conversion, null when unknown */
  converted_at: string | null
}

export interface LibrarySeriesAnswer {
  id: string
  title: string
  first_air_date: string | null
  poster_url: string | null
  tmdb_id: number | null
  created_at: string | null
  episode_count: number
  converted_episodes: number
  conversion: ConversionState
}

export interface LibraryListAnswer {
  success: boolean
  results: { movies: LibraryMovieAnswer[]; series: LibrarySeriesAnswer[] }
  /** Films or series matching the request, whatever the slice answered */
  total: number
  /** False when the names of people could not be searched (title only) */
  peopleSearched: boolean
  /** Films (or series) of the catalogue without a poster, whatever the search; null when unknown (ADMIN-4C) */
  missingPosters?: number | null
}

// ─── Row of the screen ──────────────────────────────────────────────────────

/**
 * A line of the list. Carries the fields of the former library item
 * (MediaItem in types/admin.ts), so the existing detail
 * and poster windows take it as it is.
 */
export interface LibraryRow {
  id: string
  type: LibraryKind
  title: string
  year?: number
  poster_url?: string
  backdrop_url?: string
  filepath?: string
  episode_count?: number
  tmdb_id?: number
  overview?: string
  trailer_url?: string
  first_air_date?: string
  conversion: ConversionState
  converted_at: string | null
  converted_episodes: number | null
}

/** "2021-09-15" → 2021 */
export function yearOf(date: string | null | undefined): number | undefined {
  if (!date) return undefined
  const year = Number.parseInt(date.slice(0, 4), 10)
  return Number.isFinite(year) && year > 0 ? year : undefined
}

export function toLibraryRows(answer: LibraryListAnswer, kind: LibraryKind): LibraryRow[] {
  if (kind === 'movie') {
    return (answer.results?.movies ?? []).map((movie) => ({
      id: movie.id,
      type: 'movie',
      title: movie.title,
      year: movie.year ?? undefined,
      poster_url: movie.poster_url ?? undefined,
      filepath: movie.pcloud_fileid ?? undefined,
      tmdb_id: movie.tmdb_id ?? undefined,
      conversion: movie.conversion,
      converted_at: movie.converted_at,
      converted_episodes: null,
    }))
  }
  return (answer.results?.series ?? []).map((series) => ({
    id: series.id,
    type: 'series',
    title: series.title,
    year: yearOf(series.first_air_date),
    poster_url: series.poster_url ?? undefined,
    tmdb_id: series.tmdb_id ?? undefined,
    first_air_date: series.first_air_date ?? undefined,
    episode_count: series.episode_count,
    conversion: series.conversion,
    converted_at: null,
    converted_episodes: series.converted_episodes,
  }))
}

// ─── Conversion state ───────────────────────────────────────────────────────

export function movieConversion(input: { isTranscoded: boolean | null; converting: boolean }): ConversionState {
  if (input.converting) return 'converting'
  return input.isTranscoded === true ? 'converted' : 'pending'
}

export function seriesConversion(input: { episodes: number; pendingEpisodes: number; converting: boolean }): ConversionState {
  if (input.converting) return 'converting'
  return input.episodes > 0 && input.pendingEpisodes <= 0 ? 'converted' : 'pending'
}

/** "4 décembre", with the year when it is not the current one */
export function formatDay(iso: string, now: number, timeZone?: string): string | null {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  const yearFormat = new Intl.DateTimeFormat(FRENCH, { year: 'numeric', timeZone })
  const sameYear = yearFormat.format(date) === yearFormat.format(new Date(now))
  return new Intl.DateTimeFormat(FRENCH, {
    day: 'numeric',
    month: 'long',
    year: sameYear ? undefined : 'numeric',
    timeZone,
  }).format(date)
}

/** Text of the "État" column */
export function stateLabel(
  row: Pick<LibraryRow, 'type' | 'conversion' | 'converted_at' | 'episode_count' | 'converted_episodes'>,
  now: number,
  timeZone?: string
): string {
  if (row.conversion === 'converting') return 'En conversion'
  if (row.conversion === 'converted') {
    const day = row.converted_at ? formatDay(row.converted_at, now, timeZone) : null
    return day ? `Converti le ${day}` : 'Converti'
  }
  const episodes = row.episode_count ?? 0
  const converted = row.converted_episodes ?? 0
  if (row.type === 'series' && converted > 0 && episodes > converted) {
    return `En attente de conversion, ${formatCount(converted)} sur ${countLabel(episodes, 'épisode', 'épisodes')}`
  }
  return 'En attente de conversion'
}

// ─── Sentences of the screen ────────────────────────────────────────────────

export const LIBRARY_TITLE = 'Médiathèque.'

/** "522 films, 42 séries et 2 181 épisodes." */
export function catalogSentence(catalog: CatalogReading): string {
  return `${countLabel(catalog.films, 'film', 'films')}, ${countLabel(catalog.series, 'série', 'séries')} et ${countLabel(catalog.episodes, 'épisode', 'épisodes')}.`
}

/** "6 films affichés sur 522.", "3 films affichés sur 12 sans affiche." */
export function shownSentence(kind: LibraryKind, shown: number, total: number, missingOnly = false): string {
  const of = `sur ${formatCount(total)}${missingOnly ? ' sans affiche' : ''}.`
  if (kind === 'movie') {
    return `${countLabel(shown, 'film affiché', 'films affichés')} ${of}`
  }
  return `${countLabel(shown, 'série affichée', 'séries affichées')} ${of}`
}

/** Line shown instead of the list when it is empty */
export function emptySentence(kind: LibraryKind, query: string, missingOnly = false): string {
  const found = query.trim()
  if (missingOnly) {
    if (found) {
      return kind === 'movie'
        ? `Aucun film sans affiche ne correspond à « ${found} ».`
        : `Aucune série sans affiche ne correspond à « ${found} ».`
    }
    return kind === 'movie' ? 'Tous les films ont une affiche.' : 'Toutes les séries ont une affiche.'
  }
  if (found) {
    return kind === 'movie' ? `Aucun film ne correspond à « ${found} ».` : `Aucune série ne correspond à « ${found} ».`
  }
  return kind === 'movie' ? 'Aucun film pour le moment.' : 'Aucune série pour le moment.'
}

/** Line under the list: the former Génériques sub-tab is now in the detail window of a series */
export const CREDITS_HINT = "Le générique d'une série se règle sur sa fiche."

/** The text typed, as sent to the route: empty under the minimum length */
export function effectiveQuery(typed: string): string {
  const query = typed.trim()
  return query.length >= LIBRARY_MIN_QUERY_LENGTH ? query : ''
}

/** True while rows remain to be shown */
export function hasMore(shown: number, total: number): boolean {
  return shown < total
}

/** Add a slice to the rows shown, without repeating a row already there */
export function appendRows(shown: LibraryRow[], slice: LibraryRow[]): LibraryRow[] {
  const known = new Set(shown.map((row) => row.id))
  return [...shown, ...slice.filter((row) => !known.has(row.id))]
}

// ─── Without a poster (ADMIN-4C) ────────────────────────────────────────────

/** Value of the `poster` parameter of the list route that keeps the rows without a poster */
export const MISSING_POSTER_PARAM = 'missing'

/**
 * The rule of the former Affiches screen ("À valider", needsPosterValidation
 * in components/admin/hooks/needsPosterValidation.ts): no poster, a placeholder poster,
 * or no TMDB id.
 */
export function lacksPoster(item: { poster_url?: string | null; tmdb_id?: number | null }): boolean {
  return !item.poster_url || item.poster_url.includes('placeholder') || !item.tmdb_id
}

/** The same rule as a PostgREST `or` filter, for the list route */
export const MISSING_POSTER_FILTER = [
  'poster_url.is.null',
  'poster_url.eq.""',
  'poster_url.like.*placeholder*',
  'tmdb_id.is.null',
  'tmdb_id.eq.0',
].join(',')

/** "Sans affiche (12)", "Sans affiche" while the count is unknown */
export function missingPostersLabel(count: number | null | undefined): string {
  return typeof count === 'number' ? `Sans affiche (${formatCount(count)})` : 'Sans affiche'
}

// ─── Deletion ───────────────────────────────────────────────────────────────

/** What GET /api/admin/delete-media answers before a deletion */
export interface DeletePreviewReading {
  episodes?: number
  favorites: number
  playbackPositions: number
  hasTranscoded: boolean
  hasSourceFiles: boolean
  sourceFilesCount: number
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`
}

/** "Supprimer « Dune » ?" */
export function deleteQuestion(row: Pick<LibraryRow, 'title'>): string {
  return `Supprimer « ${row.title} » ?`
}

/** What the deletion removes, from the preview of the route */
export function deleteConsequences(kind: LibraryKind, preview: DeletePreviewReading): string {
  const items: string[] = []
  if (kind === 'series') {
    const episodes = preview.episodes ?? 0
    items.push('la série')
    if (episodes === 1) items.push('son épisode')
    else if (episodes > 1) items.push(`ses ${countLabel(episodes, 'épisode', 'épisodes')}`)
  } else {
    items.push('le film')
  }
  if (preview.favorites > 0) items.push(countLabel(preview.favorites, 'favori', 'favoris'))
  if (preview.playbackPositions > 0) {
    items.push(countLabel(preview.playbackPositions, 'position de lecture', 'positions de lecture'))
  }
  if (preview.hasTranscoded) items.push('les fichiers convertis')
  return `LEON retire ${joinList(items)}.`
}

/** Label of the box that also removes the original files */
export function sourceFilesLabel(preview: DeletePreviewReading): string {
  const files = preview.sourceFilesCount === 1
    ? "le fichier d'origine"
    : `les ${formatCount(preview.sourceFilesCount)} fichiers d'origine`
  return `Supprimer aussi ${files} du NAS (irréversible)`
}

// ─── Catch-up ("Rechercher les fichiers oubliés") ───────────────────────────

export const CATCH_UP_LABEL = 'Rechercher les fichiers oubliés'
export const CATCH_UP_HINT = 'Ajoute les films et épisodes oubliés et les met en conversion. Ne retire jamais rien.'

const STEP_WORDS: Record<CatchUpStep, string> = {
  import: 'ajout des fichiers oubliés',
  posters: 'recherche des affiches',
  series: 'complément des séries',
  conversion: 'mise en conversion',
}

/** "Recherche en cours : recherche des affiches…" */
export function catchUpProgressSentence(step: CatchUpStep | null): string {
  return step ? `Recherche en cours : ${STEP_WORDS[step]}…` : 'Recherche en cours…'
}

function addedLabel(count: number | null, singular: string, pluralForm: string): string {
  return count === null ? `${pluralForm} : nombre inconnu` : countLabel(count, singular, pluralForm)
}

/**
 * "Recherche terminée : 2 films ajoutés, 5 épisodes ajoutés, 1 affiche
 * trouvée, 7 fichiers mis en conversion." and the steps that failed.
 */
export function catchUpSentence(figures: CatchUpResult): string {
  const parts = [
    addedLabel(figures.addedFilms, 'film ajouté', 'films ajoutés'),
    addedLabel(figures.addedEpisodes, 'épisode ajouté', 'épisodes ajoutés'),
    countLabel(figures.postersFound, 'affiche trouvée', 'affiches trouvées'),
    countLabel(figures.queued, 'fichier mis en conversion', 'fichiers mis en conversion'),
  ]
  const sentence = `Recherche terminée : ${parts.join(', ')}.`
  if (figures.failedSteps.length === 0) return sentence
  const failed = joinList(figures.failedSteps.map(step => STEP_WORDS[step]))
  return `${sentence} ${figures.failedSteps.length === 1 ? 'Étape en échec' : 'Étapes en échec'} : ${failed}.`
}

// ─── Films whose file disappeared ("Rarement utile", ADMIN-4C) ──────────────

/** What GET (simulation) and POST /api/admin/cleanup-missing answer */
export interface MissingFilesAnswer {
  success?: boolean
  /** The route refused to act (folder unreadable or empty, too many films missing): nothing removed */
  refused?: 'folder' | 'threshold'
  /** French sentence of a refusal */
  error?: string
  result?: {
    checked?: number
    missing?: number
    deleted?: number
    /** Films of the preview whose file came back: kept (ADMIN-6D) */
    kept?: number
    errors?: number
    details?: Array<{ id?: string; title: string; status?: 'deleted' | 'error' | 'kept' }>
  }
}

/** Titles named in the confirmation; the others are counted */
export const MISSING_TITLES_SHOWN = 5

export const MISSING_FILES_ACTION = 'Retirer les films disparus'
export const MISSING_FILES_LOOKING = "Recherche des films dont le fichier n'existe plus…"
export const MISSING_FILES_UNAVAILABLE =
  'La recherche des films disparus est indisponible : rien ne sera retiré. Réessayez dans un instant.'

/** Sentence of a refusal of the route, null when it did not refuse */
export function missingFilesRefusal(answer: MissingFilesAnswer | null): string | null {
  if (!answer?.refused) return null
  return answer.error?.trim() || "Le retrait des films disparus a été refusé par sécurité : rien n'a été retiré."
}

/**
 * Ids of the films of the preview, the only ones the removal may touch;
 * null when the preview does not name every film it counts.
 */
export function missingFilesIds(answer: MissingFilesAnswer | null): string[] | null {
  const missing = missingFilesCount(answer)
  const details = answer?.result?.details ?? []
  if (missing === null || details.length !== missing) return null
  const ids = details.map((detail) => detail.id)
  return ids.every((id): id is string => typeof id === 'string' && id.length > 0) ? ids : null
}

/** Number of films the simulation would remove, null when it gave no usable answer */
export function missingFilesCount(answer: MissingFilesAnswer | null): number | null {
  if (!answer?.success || typeof answer.result?.missing !== 'number') return null
  return answer.result.missing
}

/** "« Dune », « Heat » et 3 autres" */
export function missingTitles(details: Array<{ title: string }>, shown = MISSING_TITLES_SHOWN): string {
  const titles = details.slice(0, shown).map((detail) => `« ${detail.title} »`)
  const others = details.length - titles.length
  if (others > 0) return `${titles.join(', ')} et ${countLabel(others, 'autre', 'autres')}`
  return joinList(titles)
}

/** Question of the confirmation, from the simulation of the existing route */
export function missingFilesQuestion(answer: MissingFilesAnswer): string {
  const missing = missingFilesCount(answer) ?? 0
  if (missing === 0) {
    const checked = answer.result?.checked ?? 0
    return `Aucun film disparu : tous les fichiers sont sur le NAS (${countLabel(checked, 'film vérifié', 'films vérifiés')}). Rien à retirer.`
  }
  const which = missing === 1
    ? "le film dont le fichier n'existe plus"
    : `les ${formatCount(missing)} films dont le fichier n'existe plus`
  return `Retirer de LEON ${which} sur le NAS ?`
}

/** What goes, by name, and what is not touched */
export function missingFilesDetail(answer: MissingFilesAnswer): string {
  const details = answer.result?.details ?? []
  const titles = details.length > 0 ? `${missingTitles(details)}. ` : ''
  return `${titles}Leur fiche est retirée du catalogue ; aucun fichier n'est touché.`
}

/** Label of the button that confirms */
export function missingFilesConfirmLabel(missing: number): string {
  return `Retirer ${countLabel(missing, 'film', 'films')}`
}

/** "Nettoyage terminé : 3 films retirés." */
export function missingFilesOutcome(answer: MissingFilesAnswer | null): string {
  const refusal = missingFilesRefusal(answer)
  if (refusal) return refusal
  if (!answer?.success || !answer.result) return "Le nettoyage a échoué : rien n'a été retiré."
  const deleted = answer.result.deleted ?? 0
  const errors = answer.result.errors ?? 0
  const kept = answer.result.kept ?? 0
  const sentences = [deleted === 0
    ? 'Nettoyage terminé : aucun film retiré.'
    : `Nettoyage terminé : ${countLabel(deleted, 'film retiré', 'films retirés')}.`]
  if (kept > 0) {
    const titles = (answer.result.details ?? []).filter((detail) => detail.status === 'kept')
    const named = titles.length === kept ? ` (${missingTitles(titles)})` : ''
    sentences.push(kept === 1
      ? `1 film${named} est revenu sur le NAS depuis l'aperçu : il est gardé.`
      : `${formatCount(kept)} films${named} sont revenus sur le NAS depuis l'aperçu : ils sont gardés.`)
  }
  if (errors > 0) {
    sentences.push(errors === 1
      ? "1 film n'a pas pu être retiré."
      : `${formatCount(errors)} films n'ont pas pu être retirés.`)
  }
  return sentences.join(' ')
}

// ─── Search by person ───────────────────────────────────────────────────────

/** Lower case, accents removed: "Timothée" and "timothee" compare equal */
export function normalizeName(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

/** Name of the stored director: a plain name, or the `name` of a TMDB crew entry */
export function directorName(raw: unknown): string | null {
  if (typeof raw === 'string') return raw.length > 0 ? raw : null
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    const name = (raw as Record<string, unknown>).name
    return typeof name === 'string' && name.length > 0 ? name : null
  }
  return null
}

/** True when one of the names contains the text searched */
export function matchesPerson(names: Array<string | null | undefined>, query: string): boolean {
  const wanted = normalizeName(query)
  if (!wanted) return false
  return names.some((name) => typeof name === 'string' && normalizeName(name).includes(wanted))
}

// ─── Database filter ────────────────────────────────────────────────────────

/** A value inside a PostgREST `or` filter: quoted, so commas and brackets stay text */
function quoted(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/**
 * PostgREST `or` filter of a search: the title or the original title
 * contains the text, or the row is one of those found by a person's name.
 */
export function searchFilter(query: string, ids: string[] = []): string {
  const pattern = quoted(`%${query}%`)
  const parts = [`title.ilike.${pattern}`, `original_title.ilike.${pattern}`]
  if (ids.length > 0) parts.push(`id.in.(${ids.slice(0, PEOPLE_MATCH_LIMIT).join(',')})`)
  return parts.join(',')
}

/** Slice asked to the route: whole numbers within bounds */
export function parseSlice(offset: string | null, limit: string | null): { offset: number; limit: number } {
  const parsedOffset = Number.parseInt(offset ?? '', 10)
  const parsedLimit = Number.parseInt(limit ?? '', 10)
  return {
    offset: Number.isFinite(parsedOffset) && parsedOffset > 0 ? parsedOffset : 0,
    limit: Number.isFinite(parsedLimit) && parsedLimit > 0
      ? Math.min(parsedLimit, LIBRARY_MAX_PAGE_SIZE)
      : LIBRARY_PAGE_SIZE,
  }
}
