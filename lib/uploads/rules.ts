/**
 * Pure rules of the upload (TÉLÉVERSEMENT): names, season, destination,
 * resume and staleness. No disk access here; lib/uploads/store.ts reads the
 * disk and applies them.
 *
 * Where a file goes (DECISIONS.md, « rangement des fichiers envoyés ») :
 * - a film goes to the root of the films folder;
 * - an episode goes to the season folder of its series, recognised by
 *   « SNN » at the end of its name whatever the case
 *   (« Kaamelott/Kaamelott S01 », « Better call saul/Better Call Saul S01 »);
 * - without one, to a new folder « <series folder> SNN »;
 * - a mini-series kept without season folders (episodes directly in the
 *   series folder) gets its episodes at the root of its folder.
 */

import path from 'path'
import {
  UPLOAD_MAX_FILE_SIZE,
  UPLOAD_MAX_NAME_LENGTH,
  UPLOAD_MAX_SERIES_NAME_LENGTH,
  UPLOAD_MIN_FILE_SIZE,
  UPLOAD_STALE_AFTER_MS,
} from './limits'

export type UploadKind = 'film' | 'episode'

/** Video extensions accepted for an upload */
export const UPLOAD_EXTENSIONS = ['.mkv', '.mp4', '.m4v', '.avi', '.mov'] as const

/** Extensions the watcher reads as a video: a series folder holding one has loose episodes */
const VIDEO_EXTENSIONS = ['.mkv', '.mp4', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v']

export type UploadErrorCode =
  | 'invalid-body'
  | 'invalid-kind'
  | 'invalid-name'
  | 'invalid-extension'
  | 'looks-like-episode'
  | 'missing-episode-marker'
  | 'invalid-season'
  | 'season-mismatch'
  | 'invalid-series'
  | 'series-not-found'
  | 'invalid-size'
  | 'invalid-date'
  | 'invalid-id'
  | 'invalid-offset'
  | 'invalid-destination'
  | 'already-exists'
  | 'upload-in-progress'
  | 'insufficient-space'
  | 'not-found'
  | 'offset-mismatch'
  | 'busy'
  | 'chunk-too-large'
  | 'chunk-beyond-end'
  | 'interrupted'
  | 'size-mismatch'

export type RuleResult<T> = { ok: true; value: T } | { ok: false; code: UploadErrorCode; message: string }

function refuse<T>(code: UploadErrorCode, message: string): RuleResult<T> {
  return { ok: false, code, message }
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/
/** Refused by lib/path-validator.ts too; refused here first with a clear message */
const SHELL_CHARACTERS = /[<>|`]|\$\(/

/**
 * Same rule as lib/path-validator.ts (POINTS-DOUBLES): « .. » is refused only
 * as a whole path segment. Two dots inside a name (« Bobby.Kennedy..2024.mkv »)
 * are accepted.
 */
function hasParentSegment(name: string): boolean {
  return name.split(/[\\/]/).some((segment) => segment === '..')
}

/** Checks shared by file names and series folder names */
function nameProblem(name: string, maxLength: number): string | null {
  if (name.length === 0) return 'Le nom est vide.'
  if (name.length > maxLength || Buffer.byteLength(name, 'utf8') > 255) return `Le nom est trop long (${maxLength} caractères au plus).`
  if (name !== name.trim()) return 'Le nom ne doit ni commencer ni finir par un espace.'
  if (hasParentSegment(name)) return 'Le nom ne doit pas contenir le dossier parent « .. ».'
  if (name.includes('/') || name.includes('\\')) return 'Le nom ne doit pas contenir de « / » ni de « \\ ».'
  if (CONTROL_CHARACTERS.test(name)) return 'Le nom contient un caractère invisible non autorisé.'
  if (SHELL_CHARACTERS.test(name)) return 'Le nom contient un caractère non autorisé (< > | ` $().'
  // Hidden names and Synology's own folders are skipped by every scanner
  if (name.startsWith('.') || name.startsWith('@') || name === '#recycle') return 'Le nom ne doit commencer ni par « . » ni par « @ ».'
  return null
}

/** A file name as the browser sent it: kept as is, never cleaned */
export function checkFileName(value: unknown): RuleResult<string> {
  if (typeof value !== 'string') return refuse('invalid-name', 'Le nom du fichier est manquant.')
  const problem = nameProblem(value, UPLOAD_MAX_NAME_LENGTH)
  if (problem) return refuse('invalid-name', problem)
  const extension = path.extname(value).toLowerCase()
  if (!(UPLOAD_EXTENSIONS as readonly string[]).includes(extension)) {
    return refuse('invalid-extension', `Seuls les fichiers vidéo sont acceptés (${UPLOAD_EXTENSIONS.join(', ')}).`)
  }
  return { ok: true, value }
}

/** A new series name: spaces around it are removed, then the file name rules apply */
export function checkSeriesName(value: unknown): RuleResult<string> {
  if (typeof value !== 'string') return refuse('invalid-series', 'Le nom de la série est manquant.')
  const cleaned = value.trim().replace(/\s+/g, ' ')
  const problem = nameProblem(cleaned, UPLOAD_MAX_SERIES_NAME_LENGTH)
  if (problem) return refuse('invalid-series', problem)
  return { ok: true, value: cleaned }
}

/** Season and episode of the « SxxEyy » mark, null without one */
export function episodeMarker(fileName: string): { season: number; episode: number } | null {
  const match = fileName.match(/S(\d{1,2})E(\d{1,3})/i)
  if (!match) return null
  return { season: parseInt(match[1], 10), episode: parseInt(match[2], 10) }
}

/** A season number as sent: an integer from 0 (specials) to 99 */
export function checkSeason(value: unknown): RuleResult<number> {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 99) {
    return refuse('invalid-season', 'Le numéro de saison doit être un nombre entier de 0 à 99.')
  }
  return { ok: true, value }
}

/**
 * An episode name must carry « SxxEyy » (the watcher imports nothing else)
 * and its season must be the one chosen.
 */
export function checkEpisodeName(fileName: string, season: number): RuleResult<{ season: number; episode: number }> {
  const marker = episodeMarker(fileName)
  if (!marker) {
    return refuse('missing-episode-marker', 'Le nom d\'un épisode doit contenir sa saison et son numéro sous la forme S01E02.')
  }
  if (marker.season !== season) {
    return refuse('season-mismatch', `Le nom du fichier indique la saison ${marker.season}, pas la saison ${season} choisie.`)
  }
  return { ok: true, value: marker }
}

/** A size in bytes, between the smallest file the watcher imports and a sane maximum */
export function checkSize(value: unknown): RuleResult<number> {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    return refuse('invalid-size', 'La taille du fichier est invalide.')
  }
  if (value < UPLOAD_MIN_FILE_SIZE) {
    return refuse('invalid-size', `Le fichier est trop petit pour être un film ou un épisode (${Math.round(UPLOAD_MIN_FILE_SIZE / (1024 * 1024))} Mo au moins).`)
  }
  if (value > UPLOAD_MAX_FILE_SIZE) return refuse('invalid-size', 'Le fichier est trop gros.')
  return { ok: true, value }
}

/** The modification date of the file, in milliseconds, as the browser gives it */
export function checkLastModified(value: unknown): RuleResult<number> {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    return refuse('invalid-date', 'La date de modification du fichier est invalide.')
  }
  return { ok: true, value }
}

// ─── Destination ────────────────────────────────────────────────────────────

/** How two names are compared when the case and the writing of accents do not matter */
export function looseName(name: string): string {
  return name.normalize('NFC').toLocaleLowerCase('fr')
}

/** Folders of a listing that are not series nor seasons: hidden, Synology's own */
export function isSystemEntry(name: string): boolean {
  return name.startsWith('.') || name.startsWith('@') || name === '#recycle'
}

/** The season number a folder name ends with (« Kaamelott S01 » → 1), null otherwise */
export function seasonOfFolder(folderName: string): number | null {
  const match = folderName.trimEnd().match(/(?:^|[\s._-])S(\d{1,2})$/i)
  return match ? parseInt(match[1], 10) : null
}

/** Name of a season folder created for a series: « <series folder> S01 » */
export function newSeasonFolderName(seriesFolder: string, season: number): string {
  return `${seriesFolder} S${String(season).padStart(2, '0')}`
}

/** What a series folder holds, as far as the destination is concerned */
export interface SeriesFolderContent {
  /** Names of its sub-folders */
  folders: string[]
  /** Names of its files */
  files: string[]
}

export interface SeasonFolder {
  number: number
  folder: string
}

/** The season folders of a series, by number then name */
export function seasonFolders(content: SeriesFolderContent): SeasonFolder[] {
  return content.folders
    .filter((folder) => !isSystemEntry(folder))
    .map((folder) => ({ number: seasonOfFolder(folder), folder }))
    .filter((entry): entry is SeasonFolder => entry.number !== null)
    .sort((a, b) => a.number - b.number || a.folder.localeCompare(b.folder, 'fr'))
}

/** A series kept without season folders: no season folder, at least one video at its root */
export function isSeasonless(content: SeriesFolderContent): boolean {
  if (seasonFolders(content).length > 0) return false
  return content.files.some((file) => !isSystemEntry(file) && VIDEO_EXTENSIONS.includes(path.extname(file).toLowerCase()))
}

/**
 * The existing folder a series name designates: the same name first, then
 * the same name whatever the case and the writing of accents. Null when
 * there is none.
 */
export function findSeriesFolder(name: string, existing: string[]): string | null {
  const candidates = existing.filter((folder) => !isSystemEntry(folder))
  if (candidates.includes(name)) return name
  const wanted = looseName(name)
  return candidates.filter((folder) => looseName(folder) === wanted).sort()[0] ?? null
}

export interface EpisodeFolder {
  /** Folder of the episode, relative to the series root */
  relativeDir: string
  /** The season folder does not exist yet and will be created */
  createsSeasonFolder: boolean
}

/**
 * Where an episode goes inside its series folder. `content` is null for a
 * series folder that does not exist yet.
 */
export function episodeFolder(seriesFolder: string, season: number, content: SeriesFolderContent | null): EpisodeFolder {
  if (!content) {
    return { relativeDir: path.join(seriesFolder, newSeasonFolderName(seriesFolder, season)), createsSeasonFolder: true }
  }
  if (isSeasonless(content)) return { relativeDir: seriesFolder, createsSeasonFolder: false }
  const matching = seasonFolders(content).filter((entry) => entry.number === season)
  if (matching.length > 0) {
    const preferred = matching.find((entry) => entry.folder === newSeasonFolderName(seriesFolder, season)) ?? matching[0]
    return { relativeDir: path.join(seriesFolder, preferred.folder), createsSeasonFolder: false }
  }
  return { relativeDir: path.join(seriesFolder, newSeasonFolderName(seriesFolder, season)), createsSeasonFolder: true }
}

// ─── Resume and staleness ───────────────────────────────────────────────────

/** What identifies an upload: the same file sent to the same place */
export interface UploadIdentity {
  kind: UploadKind
  fileName: string
  size: number
  lastModified: number
  /** Final path, relative to the root of its kind */
  relativePath: string
}

/** Whether an upload in progress is the one being opened again (resume) */
export function isSameUpload(a: UploadIdentity, b: UploadIdentity): boolean {
  return (
    a.kind === b.kind &&
    a.fileName.normalize('NFC') === b.fileName.normalize('NFC') &&
    a.size === b.size &&
    a.lastModified === b.lastModified &&
    a.relativePath.normalize('NFC') === b.relativePath.normalize('NFC')
  )
}

/** Whether two uploads would end at the same place */
export function sameDestination(a: Pick<UploadIdentity, 'relativePath'>, b: Pick<UploadIdentity, 'relativePath'>): boolean {
  return a.relativePath.normalize('NFC') === b.relativePath.normalize('NFC')
}

/** Whether an upload whose last activity is `lastActivityMs` is abandoned */
export function isStale(lastActivityMs: number, nowMs: number, staleAfterMs: number = UPLOAD_STALE_AFTER_MS): boolean {
  return nowMs - lastActivityMs > staleAfterMs
}

/** What the chunk at `offset` may hold: the chunk size, never past the end of the file */
export function chunkLimit(offset: number, size: number, chunkSize: number): number {
  return Math.max(0, Math.min(chunkSize, size - offset))
}
