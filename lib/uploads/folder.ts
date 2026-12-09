/**
 * A whole folder given to the upload screen (TÉLÉVERSEMENT-3), pure: no
 * React, no request.
 *
 * - reading it: a folder dropped on the panel (the entries of the drop,
 *   read down to the last sub-folder) or chosen with « Choisir un dossier »
 *   (an input with `webkitdirectory`, which lists every file with its path);
 * - sorting out its files: only the video extensions the server accepts are
 *   kept; hidden files (« .DS_Store », the « ._* » of macOS), subtitles,
 *   images and anything else are counted as ignored; hidden folders and the
 *   folders of the NAS (« @eaDir », « #recycle ») are skipped unread;
 * - what the path says when the name of a file has no « SxxEyy » mark: the
 *   season from a folder « Saison 2 », « Season 02 », « S02 » or
 *   « Kaamelott S02 », the series from the folder above it.
 */

import { UPLOAD_EXTENSIONS } from './rules'

// ─── Sorting out the files ──────────────────────────────────────────────────

const SUBTITLE_EXTENSIONS = ['.srt', '.ass', '.ssa', '.sub', '.idx', '.vtt', '.sup', '.smi']
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.tbn', '.heic', '.tif', '.tiff']
/** Files Windows leaves in folders, as hidden in practice as « .DS_Store » */
const SYSTEM_FILES = ['thumbs.db', 'desktop.ini']

/** What a file of a folder is to the upload */
export type FolderFileKind = 'video' | 'subtitle' | 'image' | 'hidden' | 'other'

/** Files of a folder left aside, by kind */
export interface IgnoredFiles {
  subtitles: number
  images: number
  hidden: number
  others: number
}

export const NO_IGNORED: Readonly<IgnoredFiles> = { subtitles: 0, images: 0, hidden: 0, others: 0 }

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

/**
 * A folder never read: hidden (« .git », « .leon-uploads »), or one the NAS
 * keeps for itself (« @eaDir » with its thumbnails, « #recycle »). Its files
 * are not counted: nobody put them there.
 */
export function isSkippedFolder(name: string): boolean {
  return name.startsWith('.') || name.startsWith('@') || name.toLowerCase() === '#recycle'
}

/** What a file is, from its name alone */
export function classifyFile(name: string): FolderFileKind {
  // « ._Kaamelott S01E01.mkv » is the macOS side file of a video, not a video
  if (name.startsWith('.') || SYSTEM_FILES.includes(name.toLowerCase())) return 'hidden'
  const extension = extensionOf(name)
  if ((UPLOAD_EXTENSIONS as readonly string[]).includes(extension)) return 'video'
  if (SUBTITLE_EXTENSIONS.includes(extension)) return 'subtitle'
  if (IMAGE_EXTENSIONS.includes(extension)) return 'image'
  return 'other'
}

/** Parts of a path inside the folder: « Kaamelott/Saison 1/E01.mkv » → three parts */
function partsOf(relativePath: string): string[] {
  return relativePath.split(/[\\/]/).filter(Boolean)
}

/**
 * What a file found in a folder is, from its path inside it; null when it
 * lies in a skipped folder (then it is neither kept nor counted).
 */
export function classifyPath(relativePath: string): FolderFileKind | null {
  const parts = partsOf(relativePath)
  const name = parts.pop() ?? ''
  if (parts.some(isSkippedFolder)) return null
  return classifyFile(name)
}

function countIgnored(ignored: IgnoredFiles, kind: Exclude<FolderFileKind, 'video'>): void {
  if (kind === 'subtitle') ignored.subtitles += 1
  else if (kind === 'image') ignored.images += 1
  else if (kind === 'hidden') ignored.hidden += 1
  else ignored.others += 1
}

export function ignoredCount(ignored: IgnoredFiles): number {
  return ignored.subtitles + ignored.images + ignored.hidden + ignored.others
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/**
 * « 4 fichiers ignorés : 2 sous-titres, 1 image, 1 fichier caché. »; null
 * when nothing was left aside.
 */
export function ignoredText(ignored: IgnoredFiles): string | null {
  const total = ignoredCount(ignored)
  if (total === 0) return null
  const parts: string[] = []
  if (ignored.subtitles > 0) parts.push(plural(ignored.subtitles, 'sous-titre', 'sous-titres'))
  if (ignored.images > 0) parts.push(plural(ignored.images, 'image', 'images'))
  if (ignored.hidden > 0) parts.push(plural(ignored.hidden, 'fichier caché', 'fichiers cachés'))
  if (ignored.others > 0) parts.push(plural(ignored.others, 'autre', 'autres'))
  return `${plural(total, 'fichier ignoré', 'fichiers ignorés')} : ${parts.join(', ')}.`
}

// ─── Reading a folder ───────────────────────────────────────────────────────

/** A video found in a folder, with its path inside what was given (« Kaamelott/Saison 1/E01.mkv ») */
export interface FolderFile<F> {
  file: F
  relativePath: string
}

/** What a drop or a chosen folder holds once sorted out */
export interface PickedContent<F> {
  /** Files given one by one, outside any folder: kept as they are, as before */
  loose: F[]
  /** Videos found in the folders, in the order they were read */
  videos: FolderFile<F>[]
  ignored: IgnoredFiles
  /** Folders given (not their sub-folders): 0 when only files were given */
  folders: number
}

/**
 * The part of a FileSystemEntry (the entry of a dropped item) read here:
 * `file()` on a file, `createReader()` on a folder. A stand-in in tests.
 */
export interface EntryLike<F> {
  readonly isFile: boolean
  readonly isDirectory: boolean
  readonly name: string
  /** « /Kaamelott/Saison 1/E01.mkv »: from the dropped item, which is « /Kaamelott » */
  readonly fullPath: string
  file?(success: (file: F) => void, failure?: (error: unknown) => void): void
  createReader?(): DirectoryReaderLike<F>
}

export interface DirectoryReaderLike<F> {
  readEntries(success: (entries: EntryLike<F>[]) => void, failure?: (error: unknown) => void): void
}

function fileOf<F>(entry: EntryLike<F>): Promise<F> {
  return new Promise((resolve, reject) => {
    if (!entry.file) {
      reject(new Error(`No file behind ${entry.fullPath}`))
      return
    }
    entry.file(resolve, reject)
  })
}

/** Every entry of a folder: readEntries gives them by batches (100 in Chrome) until an empty one */
async function childrenOf<F>(entry: EntryLike<F>): Promise<EntryLike<F>[]> {
  if (!entry.createReader) return []
  const reader = entry.createReader()
  const children: EntryLike<F>[] = []
  for (;;) {
    const batch = await new Promise<EntryLike<F>[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (batch.length === 0) return children
    children.push(...batch)
  }
}

function relativeOf(entry: EntryLike<unknown>): string {
  return entry.fullPath.replace(/^[\\/]+/, '') || entry.name
}

/** Reads a folder down to its last sub-folder; only the videos are opened as files */
async function walk<F>(folder: EntryLike<F>, content: PickedContent<F>): Promise<void> {
  const children = await childrenOf(folder)
  for (const child of children) {
    if (child.isDirectory) {
      if (!isSkippedFolder(child.name)) await walk(child, content)
      continue
    }
    if (!child.isFile) continue
    const kind = classifyFile(child.name)
    if (kind === 'video') content.videos.push({ file: await fileOf(child), relativePath: relativeOf(child) })
    else countIgnored(content.ignored, kind)
  }
}

/**
 * What the entries of a drop hold: a dropped file stays a loose file, a
 * dropped folder is read with its sub-folders. A dropped hidden folder is
 * skipped like any other.
 */
export async function readEntries<F>(roots: readonly EntryLike<F>[]): Promise<PickedContent<F>> {
  const content: PickedContent<F> = { loose: [], videos: [], ignored: { ...NO_IGNORED }, folders: 0 }
  for (const root of roots) {
    if (root.isDirectory) {
      content.folders += 1
      if (!isSkippedFolder(root.name)) await walk(root, content)
    } else if (root.isFile) {
      content.loose.push(await fileOf(root))
    }
  }
  return content
}

/** The part of a DataTransfer read on a drop */
export interface DataTransferLike {
  readonly items?: ArrayLike<{ readonly kind: string; webkitGetAsEntry?: () => unknown }> | null
  readonly files: ArrayLike<File>
}

/**
 * What a drop holds. The entries must be taken while the drop event runs
 * (the browser empties the DataTransfer right after it): this function takes
 * them at once, then reads the folders. A browser without entries gives the
 * files alone, as before.
 */
export function readDrop(transfer: DataTransferLike): Promise<PickedContent<File>> {
  const roots: EntryLike<File>[] = []
  for (const item of Array.from(transfer.items ?? [])) {
    if (item.kind !== 'file' || typeof item.webkitGetAsEntry !== 'function') continue
    // A FileSystemEntry: FileSystemFileEntry.file() and FileSystemDirectoryEntry.createReader() match EntryLike
    const entry = item.webkitGetAsEntry() as EntryLike<File> | null
    if (entry) roots.push(entry)
  }
  if (roots.length === 0) {
    return Promise.resolve({ loose: Array.from(transfer.files), videos: [], ignored: { ...NO_IGNORED }, folders: 0 })
  }
  return readEntries(roots)
}

/**
 * The files of a folder chosen with « Choisir un dossier »: the browser lists
 * them all, sub-folders included, each with `webkitRelativePath`
 * (« Kaamelott/Saison 1/E01.mkv »), and ignores `accept`: they are sorted out here.
 */
export function readChosenFolder<F extends { name: string; webkitRelativePath?: string }>(files: ArrayLike<F>): PickedContent<F> {
  const content: PickedContent<F> = { loose: [], videos: [], ignored: { ...NO_IGNORED }, folders: 0 }
  const roots = new Set<string>()
  for (const file of Array.from(files)) {
    const relativePath = file.webkitRelativePath || file.name
    const parts = partsOf(relativePath)
    if (parts.length > 1) roots.add(parts[0])
    const kind = classifyPath(relativePath)
    if (kind === null) continue
    if (kind === 'video') content.videos.push({ file, relativePath })
    else countIgnored(content.ignored, kind)
  }
  content.folders = roots.size
  return content
}

// ─── What the path says ─────────────────────────────────────────────────────

/**
 * A season folder: « Saison 2 », « Season 02 », « S02 », « s2 », and the
 * NAS's own « Kaamelott S02 » or « Kaamelott - Saison 2 », with or without a
 * year in brackets after it (« Saison 1 (2005) »). Group 1: what comes
 * before the season word, group 2: the number.
 */
const SEASON_FOLDER = /^(?:(.*?)[\s._-]+)?(?:saison|season|s)[\s._-]*0*(\d{1,2})(?:[\s._-]*[([][^)\]]*[)\]])?$/i

/** A folder name read as a series name: dots and underscores are spaces */
function cleanName(name: string): string {
  return name.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s-]+|[\s-]+$/g, '')
}

/** The season a folder name stands for, and the series it names first if any; null when it is not a season folder */
export function seasonFolderOf(name: string): { season: number; series: string | null } | null {
  const match = name.trim().match(SEASON_FOLDER)
  if (!match) return null
  const series = match[1] ? cleanName(match[1]) : ''
  return { season: parseInt(match[2], 10), series: series || null }
}

/** What the folders above a file say of it */
export interface PathGuess {
  /** From the closest season folder above the file; null without one */
  season: number | null
  /**
   * The series: the name before the season word of that folder
   * (« Kaamelott S02 »), else the folder above it (« Kaamelott/Saison 2 »);
   * without a season folder, the folder holding the file. Null for a file
   * given alone.
   */
  series: string | null
}

export function guessFromPath(relativePath: string): PathGuess {
  const folders = partsOf(relativePath).slice(0, -1)
  for (let index = folders.length - 1; index >= 0; index -= 1) {
    const found = seasonFolderOf(folders[index])
    if (!found) continue
    const above = index > 0 ? cleanName(folders[index - 1]) : ''
    return { season: found.season, series: found.series ?? (above || null) }
  }
  const holder = folders.length > 0 ? cleanName(folders[folders.length - 1]) : ''
  return { season: null, series: holder || null }
}

/** The folders above a file, written for a person (« Kaamelott / Saison 2 »); empty for a file given alone */
export function folderLabel(relativePath: string): string {
  return partsOf(relativePath).slice(0, -1).join(' / ')
}
