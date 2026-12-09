/**
 * Browser side of the upload (TÉLÉVERSEMENT-2), pure: what the screen does
 * with a chosen file before anything is sent.
 *
 * - film or episode: an episode carries the « SxxEyy » mark, as the watcher
 *   requires; anything else is a film;
 * - the series: the existing folder closest to the name of the file
 *   (GET /api/admin/uploads/destinations), or a new series;
 * - the checks of the server, run as the name is typed: the same functions
 *   of lib/uploads/rules.ts, so that the screen never accepts what the server
 *   refuses, nor refuses what it accepts;
 * - where the file will arrive, computed with the same rule as the server
 *   (episodeFolder), written for a person: « Films », « Kaamelott / Kaamelott S01 ».
 *
 * The server stays the judge: it computes the destination again and may
 * still refuse (a file of the same name already there, no room left).
 */

import { calculateSimilarity, normalizeString } from '@/lib/media-recognition/similarityUtils'
import {
  checkEpisodeName,
  checkFileName,
  checkSeason,
  checkSeriesName,
  checkSize,
  episodeFolder,
  episodeMarker,
  findSeriesFolder,
  UPLOAD_EXTENSIONS,
  type SeriesFolderContent,
  type UploadKind,
} from './rules'
import { guessFromPath } from './folder'
import type { SeriesDestination, UploadView } from './store'

export type { SeriesDestination, UploadView }

/** Value of the file chooser's `accept` */
export const UPLOAD_ACCEPT = UPLOAD_EXTENSIONS.join(',')

/** Name of the folder of the films, as the screen shows it */
export const FILMS_DESTINATION = 'Films'

/** Same refusal as the server for a film named like an episode (lib/uploads/store.ts) */
export const LOOKS_LIKE_EPISODE_MESSAGE = 'Ce nom contient une marque d\'épisode (S01E02) : envoyez-le comme épisode de série.'

/** What the screen needs of a chosen file (a File, or a stand-in in tests) */
export interface UploadFileLike {
  name: string
  size: number
  lastModified: number
  slice(start: number, end: number): Blob
}

/** The series chosen for an episode: an existing folder, or a new series */
export type SeriesChoice = { mode: 'existing'; folder: string } | { mode: 'new'; name: string }

/** A file being prepared, before « Envoyer » */
export interface UploadDraft {
  key: string
  file: UploadFileLike
  kind: UploadKind
  /** Name the file will have on the NAS; the name of the file at first */
  fileName: string
  series: SeriesChoice
  /** Text of the season field, kept as typed */
  season: string
  /**
   * Where the file was in the folder it came from (« Kaamelott/Saison 2/E03.mkv »),
   * or its bare name when it was given alone (TÉLÉVERSEMENT-3)
   */
  relativePath: string
  /**
   * The series was set by hand, on the line or with « Pour tous les épisodes »:
   * the list of folders arriving later leaves it alone (refreshSeries)
   */
  seriesChosenByHand: boolean
}

/** What POST /api/admin/uploads needs besides the file itself */
export type UploadTarget =
  | { kind: 'film' }
  | { kind: 'episode'; season: number; seriesFolder: string }
  | { kind: 'episode'; season: number; newSeriesName: string }

// ─── Film or episode, series ────────────────────────────────────────────────

/**
 * An episode carries « SxxEyy », or lies in a season folder of the folder it
 * came from (« Saison 2/E03.mkv »); anything else is a film.
 */
export function detectKind(fileName: string, relativePath: string = fileName): UploadKind {
  if (episodeMarker(fileName)) return 'episode'
  return guessFromPath(relativePath).season !== null ? 'episode' : 'film'
}

/**
 * The series a file name points to: what comes before « SxxEyy », with dots,
 * underscores and dashes read as spaces. « Kaamelott.S01E02.mkv » → « Kaamelott ».
 * Empty when nothing comes before the mark.
 */
export function seriesNameOf(fileName: string): string {
  const match = fileName.match(/S\d{1,2}E\d{1,3}/i)
  const before = match ? fileName.slice(0, match.index) : fileName.replace(/\.[^.]+$/, '')
  return before
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s-]+|[\s-]+$/g, '')
}

/** « Better Call Saul (2015) » → « Better Call Saul »: a year in brackets says nothing of the name */
function withoutYear(name: string): string {
  return name.replace(/\s*[([]\d{4}[)\]]\s*$/, '').trim()
}

/** Below this, a folder is not taken for the series of the file */
export const SERIES_MATCH_THRESHOLD = 0.8

function closeness(wanted: string, folder: string): number {
  const a = normalizeString(withoutYear(wanted))
  const candidates = [normalizeString(folder), normalizeString(withoutYear(folder))]
  let best = 0
  for (const b of candidates) {
    if (!a || !b) continue
    if (a === b) return 1
    best = Math.max(best, calculateSimilarity(a, b))
    // « The Office » for « The Office US », never « Lost » for « Lost in Space » alone
    const [short, long] = a.length <= b.length ? [a, b] : [b, a]
    if (short.length >= 4 && ` ${long} `.includes(` ${short} `) && short.length / long.length >= 0.6) best = Math.max(best, 0.9)
  }
  return best
}

/**
 * The existing series folder closest to the name of the file, or null:
 * the same name first (whatever the case and the writing of accents, as the
 * server compares), then the closest one above SERIES_MATCH_THRESHOLD.
 */
export function closestSeries(fileName: string, folders: readonly string[]): string | null {
  return closestSeriesFolder(seriesNameOf(fileName), folders)
}

/** The existing series folder closest to a series name (closestSeries without the file name) */
export function closestSeriesFolder(wanted: string, folders: readonly string[]): string | null {
  if (!wanted) return null
  const same = findSeriesFolder(wanted, [...folders])
  if (same) return same
  let best: { folder: string; score: number } | null = null
  for (const folder of folders) {
    const score = closeness(wanted, folder)
    if (score >= SERIES_MATCH_THRESHOLD && (!best || score > best.score)) best = { folder, score }
  }
  return best?.folder ?? null
}

/**
 * The series of a file: the names it may go by, best first, each looked for
 * among the existing folders; the first one found wins, else a new series of
 * the first name. The name of the file comes first when it carries the
 * « SxxEyy » mark; the folders it came from fill what the name does not say.
 */
function seriesOf(file: UploadFileLike, kind: UploadKind, relativePath: string, folders: readonly string[]): SeriesChoice {
  const marked = episodeMarker(file.name) !== null
  const names = kind === 'film'
    // Kept for a switch to « Épisode » by hand: what the name says, as before
    ? [seriesNameOf(file.name)]
    : [marked ? seriesNameOf(file.name) : '', guessFromPath(relativePath).series ?? ''].filter(Boolean)
  for (const name of names) {
    const folder = closestSeriesFolder(name, folders)
    if (folder) return { mode: 'existing', folder }
  }
  return { mode: 'new', name: names[0] ?? '' }
}

/**
 * A file just chosen, prepared with what its name says and, for a file
 * found in a folder, with what its path says (`relativePath`, TÉLÉVERSEMENT-3):
 * the season of its season folder and the series above it, when its name has
 * no « SxxEyy » mark.
 */
export function prepareDraft(
  key: string,
  file: UploadFileLike,
  destinations: readonly SeriesDestination[],
  relativePath: string = file.name,
): UploadDraft {
  const kind = detectKind(file.name, relativePath)
  const marker = episodeMarker(file.name)
  const fromPath = guessFromPath(relativePath).season
  return {
    key,
    file,
    kind,
    fileName: file.name,
    series: seriesOf(file, kind, relativePath, destinations.map((entry) => entry.folder)),
    season: String(marker?.season ?? fromPath ?? 1),
    relativePath,
    seriesChosenByHand: false,
  }
}

// ─── Checks ─────────────────────────────────────────────────────────────────

/** The season field read as the server reads `season`, or null when it is not a whole number */
export function seasonOf(draft: Pick<UploadDraft, 'season'>): number | null {
  const text = draft.season.trim()
  if (!/^\d{1,2}$/.test(text)) return null
  const value = parseInt(text, 10)
  return checkSeason(value).ok ? value : null
}

/**
 * What the server would refuse in this draft, in its own words; empty when
 * nothing. Only the refusals the screen can foresee: a file of the same name
 * already on the NAS or a lack of room are told by the server when sending.
 */
export function draftProblems(draft: UploadDraft, destinations: readonly SeriesDestination[]): string[] {
  const problems: string[] = []
  const name = checkFileName(draft.fileName)
  if (!name.ok) problems.push(name.message)
  const size = checkSize(draft.file.size)
  if (!size.ok) problems.push(size.message)

  if (draft.kind === 'film') {
    if (episodeMarker(draft.fileName)) problems.push(LOOKS_LIKE_EPISODE_MESSAGE)
    return problems
  }

  const season = seasonOf(draft)
  if (season === null) {
    // The field is not a whole number: the server's own refusal of such a season
    const refused = checkSeason(Number.NaN)
    if (!refused.ok) problems.push(refused.message)
  } else {
    const episode = checkEpisodeName(draft.fileName, season)
    if (!episode.ok) problems.push(episode.message)
  }
  if (draft.series.mode === 'new') {
    const series = checkSeriesName(draft.series.name)
    if (!series.ok) problems.push(series.message)
  } else {
    const { folder } = draft.series
    if (!destinations.some((entry) => entry.folder === folder)) problems.push('Cette série n\'existe pas dans le dossier des séries.')
  }
  return problems
}

/** What to send for a draft without problems */
export function targetOf(draft: UploadDraft): UploadTarget {
  if (draft.kind === 'film') return { kind: 'film' }
  const season = seasonOf(draft) ?? 0
  return draft.series.mode === 'existing'
    ? { kind: 'episode', season, seriesFolder: draft.series.folder }
    : { kind: 'episode', season, newSeriesName: draft.series.name.trim().replace(/\s+/g, ' ') }
}

// ─── Destination ────────────────────────────────────────────────────────────

/**
 * The content of a series folder as far as episodeFolder is concerned,
 * rebuilt from what the destinations route says of it: its season folders,
 * and one video at its root when it is kept without season folders.
 */
function contentOf(destination: SeriesDestination): SeriesFolderContent {
  return {
    folders: destination.seasons.map((season) => season.folder),
    files: destination.seasonless ? ['episode.mkv'] : [],
  }
}

/** A folder path written for a person: « Kaamelott/Kaamelott S01 » → « Kaamelott / Kaamelott S01 » */
function readablePath(relativeDir: string): string {
  return relativeDir.split(/[\\/]/).filter(Boolean).join(' / ')
}

/**
 * Where the draft will arrive, written for a person; null while the series
 * or the season is not valid. Same rule as the server: an existing season
 * folder, else a new « <series> SNN », else the root of a series kept
 * without season folders.
 */
export function destinationOf(draft: UploadDraft, destinations: readonly SeriesDestination[]): string | null {
  if (draft.kind === 'film') return FILMS_DESTINATION
  const season = seasonOf(draft)
  if (season === null) return null
  let seriesName: string
  if (draft.series.mode === 'existing') {
    seriesName = draft.series.folder
  } else {
    const checked = checkSeriesName(draft.series.name)
    if (!checked.ok) return null
    seriesName = checked.value
  }
  const folder = findSeriesFolder(seriesName, destinations.map((entry) => entry.folder))
  const existing = folder ? destinations.find((entry) => entry.folder === folder) ?? null : null
  return readablePath(episodeFolder(folder ?? seriesName, season, existing ? contentOf(existing) : null).relativeDir)
}

/** Where an upload listed by the server arrives, written for a person */
export function destinationOfView(view: Pick<UploadView, 'kind' | 'destination'>): string {
  if (view.kind === 'film') return FILMS_DESTINATION
  const parts = view.destination.split(/[\\/]/).filter(Boolean)
  return parts.slice(0, -1).join(' / ') || view.destination
}

// ─── Resume after a reload ──────────────────────────────────────────────────

/**
 * Whether the file chosen again is the one of the interrupted upload: same
 * name, size and modification date. Null when it is, otherwise what differs.
 * `expectedName` is the name of the file on the device: the name kept in this
 * browser when the upload was opened, else the name on the NAS.
 */
export function resumeProblem(
  view: Pick<UploadView, 'size' | 'lastModified'>,
  expectedName: string,
  file: Pick<UploadFileLike, 'name' | 'size' | 'lastModified'>,
): string | null {
  if (file.name.normalize('NFC') !== expectedName.normalize('NFC')) {
    return `Ce n'est pas le même fichier : choisissez « ${expectedName} ».`
  }
  if (file.size !== view.size) {
    return `Ce fichier ne fait pas la même taille (${formatBytes(file.size)} au lieu de ${formatBytes(view.size)}) : ce n'est pas le même.`
  }
  if (typeof view.lastModified === 'number' && file.lastModified !== view.lastModified) {
    return 'Ce fichier a été modifié depuis le début de l\'envoi : il ne peut pas être repris. Abandonnez cet envoi, puis envoyez le fichier à nouveau.'
  }
  return null
}

// ─── Figures ────────────────────────────────────────────────────────────────

const MB = 1024 * 1024
const GB = 1024 * MB

const oneDecimal = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const noDecimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })

/** « 4,2 Go », « 812 Mo », « 3,2 Mo », « 512 Ko » */
export function formatBytes(bytes: number): string {
  if (bytes >= GB) return `${oneDecimal.format(bytes / GB)} Go`
  if (bytes >= 10 * MB) return `${noDecimal.format(bytes / MB)} Mo`
  if (bytes >= MB) return `${oneDecimal.format(bytes / MB)} Mo`
  return `${noDecimal.format(bytes / 1024)} Ko`
}

/** « 3,2 Mo/s » */
export function formatSpeed(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`
}

/** « moins d'une minute », « 12 min », « 1 h 05 » */
export function formatRemaining(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return ''
  if (seconds < 60) return 'moins d\'une minute'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${String(minutes % 60).padStart(2, '0')}`
}

/** Whole percentage received, 100 only when every byte is there */
export function percentOf(received: number, size: number): number {
  if (size <= 0) return 0
  if (received >= size) return 100
  return Math.min(99, Math.floor((received / size) * 100))
}
