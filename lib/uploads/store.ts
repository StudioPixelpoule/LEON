/**
 * Upload of films and episodes from the admin (TÉLÉVERSEMENT-1).
 *
 * PROTOCOL (home-made, no dependency; routes under /api/admin/uploads)
 *
 * A film weighs several GB, Cloudflare refuses a request body above 100 MB
 * and cuts a request after about 100 s: a file is sent in chunks of
 * UPLOAD_CHUNK_SIZE (25 MiB), one after the other, and can be resumed.
 *
 * 1. POST /api/admin/uploads opens an upload. Body (JSON):
 *      { type: 'film' | 'episode', fileName, size, lastModified,
 *        seriesFolder?  // episode: an existing series folder, as listed by
 *                       // GET /api/admin/uploads/destinations
 *        newSeriesName? // episode: or the name of a new series
 *        season? }      // episode: season number, the one of « SxxEyy »
 *    The server computes the destination itself (never a path from the
 *    browser), refuses a file that already exists there (under either
 *    writing of its accents) or that the volume has no room for, and answers
 *    { upload: { id, received, destination, ... }, chunkSize, resumed }.
 *    The same file (type, name, size, date, destination) opened again while
 *    its upload is unfinished gives back that upload (resumed: true) with the
 *    bytes already received: the browser goes on from there.
 * 2. PUT /api/admin/uploads/<id>?offset=N, raw bytes as body, carries the
 *    chunk that starts at byte N. N must be exactly the bytes received so
 *    far, otherwise 409 { received }: the browser starts again from
 *    `received`. A chunk above chunkSize is refused (413). One chunk at a time
 *    per upload (409 while one is being written). Answer: { received }.
 *    A connection cut in the middle of a chunk keeps the bytes written: the
 *    next PUT starts from `received`.
 * 3. POST /api/admin/uploads/<id>/complete once every byte is there: the
 *    size must be exactly the size announced. The file is flushed to disk,
 *    its season folder created if needed, then moved to its place in one
 *    step, never over an existing file. Answer: { path } (relative to the
 *    films or series folder). The watcher does the rest (import, TMDB,
 *    conversion) as for a file copied on the NAS.
 * 4. GET /api/admin/uploads lists the uploads in progress (to resume after
 *    a page reload), GET /api/admin/uploads/<id> gives one,
 *    DELETE /api/admin/uploads/<id> abandons one and erases its files.
 * 5. POST /api/admin/uploads/present, read-only (TÉLÉVERSEMENT-4): for a list
 *    of files described as at the opening (without size or date), whether
 *    each one is already at its destination. { present: boolean[] }
 *
 * STORAGE: an upload in progress is <root>/.leon-uploads/<id>.part (the
 * bytes received) and <root>/.leon-uploads/<id>.json (type, name, size,
 * destination, dates), root being the films folder for a film and the
 * series folder for an episode: the same mount as the destination, so the
 * final move is a single rename. The watcher, the Médiathèque scanner and
 * the removal of missing films never look into .leon-uploads. Nothing is
 * written to the database.
 *
 * UPDATES (MISE-À-JOUR-1): opening (or resuming) an upload, each chunk
 * received and the completion are reported to `onActivity`, which the
 * routes' store wires to the activity tracker (lib/server-activity.ts):
 * Watchtower postpones an update for 3 minutes after the last of them. An
 * upload paused or waiting to be resumed, and the read-only routes (lists,
 * destinations, presence), report nothing.
 *
 * CLEANUP: an upload with no activity (modification of either file) for
 * more than 48 hours is erased, when an upload is opened or listed.
 *
 * OUTSIDE THE NAS every upload route, readings included, answers 503
 * nas-only before any work (lib/nas-only.ts): the folders are not there.
 *
 * The locks (one chunk at a time, one open or completion at a time) live in
 * memory: LEON runs as a single Node process.
 */

import { randomUUID } from 'crypto'
import type { Dirent } from 'fs'
import { link, mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'fs/promises'
import path from 'path'
import { validateMediaPath } from '@/lib/path-validator'
import { getActivityTracker } from '@/lib/server-activity'
import { UPLOAD_STAGING_DIR } from '@/lib/upload-staging'
import { MEDIA_DIR, SERIES_DIR } from '@/lib/watcher/types'
import { freeBytes as volumeFreeBytes } from './disk-space'
import { UPLOAD_CHUNK_SIZE, UPLOAD_FREE_SPACE_MARGIN, UPLOAD_PRESENCE_MAX_FILES, UPLOAD_STALE_AFTER_MS } from './limits'
import {
  checkEpisodeName,
  checkFileName,
  checkLastModified,
  checkSeason,
  checkSeriesName,
  checkSize,
  chunkLimit,
  episodeFolder,
  episodeMarker,
  findSeriesFolder,
  isSameUpload,
  isStale,
  isSystemEntry,
  sameDestination,
  seasonFolders,
  isSeasonless,
  type RuleResult,
  type SeasonFolder,
  type SeriesFolderContent,
  type UploadErrorCode,
  type UploadKind,
} from './rules'

// ─── Errors ─────────────────────────────────────────────────────────────────

const STATUS_OF: Record<UploadErrorCode, number> = {
  'invalid-body': 400,
  'invalid-kind': 400,
  'invalid-name': 400,
  'invalid-extension': 400,
  'looks-like-episode': 400,
  'missing-episode-marker': 400,
  'invalid-season': 400,
  'season-mismatch': 400,
  'invalid-series': 400,
  'series-not-found': 400,
  'invalid-size': 400,
  'invalid-date': 400,
  'invalid-id': 400,
  'invalid-offset': 400,
  'invalid-destination': 400,
  'chunk-beyond-end': 400,
  interrupted: 400,
  'not-found': 404,
  'already-exists': 409,
  'upload-in-progress': 409,
  'offset-mismatch': 409,
  busy: 409,
  'size-mismatch': 409,
  'chunk-too-large': 413,
  'insufficient-space': 507,
}

/** A refusal of the upload, answered as is by the routes */
export class UploadError extends Error {
  readonly status: number

  constructor(
    readonly code: UploadErrorCode,
    message: string,
    /** Bytes really received, for the refusals the browser resumes from */
    readonly received?: number,
  ) {
    super(message)
    this.name = 'UploadError'
    this.status = STATUS_OF[code]
  }
}

function unwrap<T>(result: RuleResult<T>): T {
  if (!result.ok) throw new UploadError(result.code, result.message)
  return result.value
}

// ─── Types ──────────────────────────────────────────────────────────────────

/** The small record kept next to the bytes: <id>.json */
interface UploadRecord {
  version: 1
  id: string
  kind: UploadKind
  fileName: string
  size: number
  lastModified: number
  /** Final path, relative to the films folder (film) or the series folder (episode) */
  relativePath: string
  /** Episode: the series folder, as on the disk or as it will be created */
  seriesFolder: string | null
  season: number | null
  createdAt: string
}

/** An upload as the routes answer it */
export interface UploadView {
  id: string
  kind: UploadKind
  fileName: string
  size: number
  /** Modification date of the file, in ms, as the browser gave it: checked before a resume */
  lastModified: number
  received: number
  /** Final path, relative to the films folder (film) or the series folder (episode) */
  destination: string
  createdAt: string
  updatedAt: string
}

export interface OpenedUpload {
  upload: UploadView
  chunkSize: number
  /** An unfinished upload of the same file was given back */
  resumed: boolean
}

export interface SeriesDestination {
  /** Name of the series folder, to send back as `seriesFolder` */
  folder: string
  seasons: SeasonFolder[]
  /** Kept without season folders: episodes go to the root of the folder */
  seasonless: boolean
}

export interface UploadStoreOptions {
  filmsRoot: string
  seriesRoot: string
  chunkSize: number
  freeSpaceMargin: number
  staleAfterMs: number
  freeBytes: (dir: string) => Promise<number>
  now: () => number
  /** Called when an upload is opened or resumed, on each chunk received and on completion */
  onActivity?: () => void
}

interface Located {
  record: UploadRecord
  root: string
  partPath: string
  recordPath: string
  received: number
  updatedAt: number
}

interface Destination {
  root: string
  relativePath: string
  absolutePath: string
  seriesFolder: string | null
}

// ─── Shared in-process state ────────────────────────────────────────────────

declare global {
  // eslint-disable-next-line no-var
  var __leonUploadBusy: Set<string> | undefined
  // eslint-disable-next-line no-var
  var __leonUploadQueue: Promise<unknown> | undefined
}

/** Uploads with a chunk being written, a completion or an abandon in progress */
const busy: Set<string> = (globalThis.__leonUploadBusy ??= new Set<string>())

/** Openings and completions run one at a time: two of them never race for one destination */
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const previous = globalThis.__leonUploadQueue ?? Promise.resolve()
  const run = previous.catch(() => undefined).then(task)
  globalThis.__leonUploadQueue = run.catch(() => undefined)
  return run
}

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const STAGED_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(part|json)$/

function assertId(id: string): void {
  if (!ID_PATTERN.test(id)) throw new UploadError('invalid-id', 'Identifiant d\'envoi invalide.')
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

function gib(bytes: number): string {
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1).replace('.', ',')} Go`
}

function parseRecord(raw: string, id: string): UploadRecord | null {
  try {
    const value = JSON.parse(raw) as Partial<UploadRecord>
    if (
      value.version !== 1 ||
      value.id !== id ||
      (value.kind !== 'film' && value.kind !== 'episode') ||
      typeof value.fileName !== 'string' ||
      typeof value.size !== 'number' ||
      typeof value.lastModified !== 'number' ||
      typeof value.relativePath !== 'string' ||
      typeof value.createdAt !== 'string'
    ) {
      return null
    }
    return {
      version: 1,
      id,
      kind: value.kind,
      fileName: value.fileName,
      size: value.size,
      lastModified: value.lastModified,
      relativePath: value.relativePath,
      seriesFolder: typeof value.seriesFolder === 'string' ? value.seriesFolder : null,
      season: typeof value.season === 'number' ? value.season : null,
      createdAt: value.createdAt,
    }
  } catch {
    return null
  }
}

async function listDir(dir: string): Promise<Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (isNotFound(error)) return []
    throw error
  }
}

async function folderContent(dir: string): Promise<SeriesFolderContent | null> {
  let entries: Dirent[]
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
  return {
    folders: entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name),
    files: entries.filter((entry) => entry.isFile()).map((entry) => entry.name),
  }
}

/** Whether `dir` holds a file named `fileName` under either writing of its accents */
async function fileExistsIn(dir: string, fileName: string): Promise<boolean> {
  const wanted = fileName.normalize('NFC')
  const entries = await listDir(dir)
  return entries.some((entry) => entry.name.normalize('NFC') === wanted)
}

// ─── Store ──────────────────────────────────────────────────────────────────

export function createUploadStore(options: UploadStoreOptions) {
  const { filmsRoot, seriesRoot, chunkSize, freeSpaceMargin, staleAfterMs, freeBytes, now } = options
  const reportActivity = (): void => options.onActivity?.()
  const roots = [filmsRoot, seriesRoot]

  const rootOf = (kind: UploadKind): string => (kind === 'film' ? filmsRoot : seriesRoot)
  const stagingOf = (root: string): string => path.join(root, UPLOAD_STAGING_DIR)
  const partOf = (root: string, id: string): string => path.join(stagingOf(root), `${id}.part`)
  const recordOf = (root: string, id: string): string => path.join(stagingOf(root), `${id}.json`)

  function view(located: Located): UploadView {
    const { record } = located
    return {
      id: record.id,
      kind: record.kind,
      fileName: record.fileName,
      size: record.size,
      lastModified: record.lastModified,
      received: located.received,
      destination: record.relativePath,
      createdAt: record.createdAt,
      updatedAt: new Date(located.updatedAt).toISOString(),
    }
  }

  /** The upload `id` in `root`, null when either of its files is missing or unreadable */
  async function locateIn(root: string, id: string): Promise<Located | null> {
    const partPath = partOf(root, id)
    const recordPath = recordOf(root, id)
    try {
      const [raw, partStats, recordStats] = await Promise.all([readFile(recordPath, 'utf8'), stat(partPath), stat(recordPath)])
      const record = parseRecord(raw, id)
      if (!record) return null
      return {
        record,
        root,
        partPath,
        recordPath,
        received: partStats.size,
        updatedAt: Math.max(partStats.mtimeMs, recordStats.mtimeMs),
      }
    } catch (error) {
      if (isNotFound(error)) return null
      throw error
    }
  }

  async function locate(id: string): Promise<Located> {
    for (const root of roots) {
      const found = await locateIn(root, id)
      if (found) return found
    }
    throw new UploadError('not-found', 'Cet envoi n\'existe pas ou a été effacé.')
  }

  async function uploadsIn(root: string): Promise<Located[]> {
    const ids = (await listDir(stagingOf(root)))
      .map((entry) => entry.name.match(STAGED_FILE))
      .filter((match): match is RegExpMatchArray => match !== null && match[2] === 'json')
      .map((match) => match[1])
    const found = await Promise.all(ids.map((id) => locateIn(root, id)))
    return found.filter((entry): entry is Located => entry !== null)
  }

  async function seriesFolders(): Promise<string[]> {
    const entries = await readdir(seriesRoot, { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory() && !isSystemEntry(entry.name)).map((entry) => entry.name)
  }

  /**
   * Where a file goes, computed from the disk as it is now. A series folder
   * that does not exist (new series) is created at completion.
   */
  async function destinationOf(kind: UploadKind, fileName: string, seriesName: string | null, season: number | null): Promise<Destination> {
    const root = rootOf(kind)
    let relativeDir = ''
    let seriesFolder: string | null = null
    if (kind === 'episode') {
      if (seriesName === null || season === null) throw new UploadError('invalid-series', 'La série et la saison sont requises pour un épisode.')
      seriesFolder = findSeriesFolder(seriesName, await seriesFolders()) ?? seriesName
      const content = await folderContent(path.join(root, seriesFolder))
      relativeDir = episodeFolder(seriesFolder, season, content).relativeDir
    }
    const relativePath = path.join(relativeDir, fileName)
    const absolutePath = path.join(root, relativePath)
    const checked = validateMediaPath(absolutePath, { allowedRoots: [root], checkDisk: false })
    const inside = path.relative(root, absolutePath)
    if (!checked.valid || checked.normalized !== path.resolve(absolutePath) || inside.startsWith('..') || path.isAbsolute(inside)) {
      console.warn(`[UPLOAD] Destination refusée: fichier="${fileName}" (${checked.error ?? 'hors du dossier'})`)
      throw new UploadError('invalid-destination', 'Destination refusée pour ce fichier.')
    }
    return { root, relativePath, absolutePath, seriesFolder }
  }

  async function assertFree(destination: Destination): Promise<void> {
    if (await fileExistsIn(path.dirname(destination.absolutePath), path.basename(destination.absolutePath))) {
      throw new UploadError('already-exists', `Un fichier du même nom existe déjà : ${destination.relativePath}. Rien n'est écrasé.`)
    }
  }

  async function erase(root: string, id: string): Promise<void> {
    await Promise.all([rm(partOf(root, id), { force: true }), rm(recordOf(root, id), { force: true })])
  }

  /** Erase the uploads with no activity for more than 48 hours; answers how many */
  async function cleanupStale(): Promise<number> {
    let erased = 0
    for (const root of roots) {
      const groups = new Map<string, string[]>()
      for (const entry of await listDir(stagingOf(root))) {
        const match = entry.name.match(STAGED_FILE)
        if (!match) continue
        groups.set(match[1], [...(groups.get(match[1]) ?? []), path.join(stagingOf(root), entry.name)])
      }
      for (const [id, files] of groups) {
        if (busy.has(id)) continue
        const times = await Promise.all(files.map((file) => stat(file).then((stats) => stats.mtimeMs, () => 0)))
        if (!isStale(Math.max(...times), now(), staleAfterMs)) continue
        const record = await readFile(recordOf(root, id), 'utf8').then((raw) => parseRecord(raw, id), () => null)
        await erase(root, id)
        erased++
        console.log(`[UPLOAD] Envoi abandonné effacé (plus de 48 h sans activité): id=${id} fichier="${record?.fileName ?? '?'}"`)
      }
    }
    return erased
  }

  async function cleanupQuietly(): Promise<void> {
    try {
      await cleanupStale()
    } catch (error) {
      console.error('[UPLOAD] Nettoyage des envois abandonnés impossible:', error instanceof Error ? error.message : error)
    }
  }

  /** Read and check the body of POST /api/admin/uploads */
  async function readOpenRequest(body: unknown) {
    if (!body || typeof body !== 'object') throw new UploadError('invalid-body', 'Demande invalide.')
    const input = body as Record<string, unknown>
    const kind = readKind(input)
    const fileName = unwrap(checkFileName(input.fileName))
    const size = unwrap(checkSize(input.size))
    const lastModified = unwrap(checkLastModified(input.lastModified))
    return { kind, fileName, size, lastModified, ...(await readPlace(input, kind, fileName)) }
  }

  function readKind(input: Record<string, unknown>): UploadKind {
    if (input.type !== 'film' && input.type !== 'episode') throw new UploadError('invalid-kind', 'Le type doit être « film » ou « episode ».')
    return input.type
  }

  /** The series and season of an episode (null for a film), checked as at the opening */
  async function readPlace(input: Record<string, unknown>, kind: UploadKind, fileName: string): Promise<{ seriesName: string | null; season: number | null }> {
    if (kind === 'film') {
      // The watcher imports any name carrying « SxxEyy » as an episode
      if (episodeMarker(fileName)) {
        throw new UploadError('looks-like-episode', 'Ce nom contient une marque d\'épisode (S01E02) : envoyez-le comme épisode de série.')
      }
      return { seriesName: null, season: null }
    }
    const season = unwrap(checkSeason(input.season))
    unwrap(checkEpisodeName(fileName, season))
    const hasFolder = input.seriesFolder !== undefined && input.seriesFolder !== null && input.seriesFolder !== ''
    const hasNewName = input.newSeriesName !== undefined && input.newSeriesName !== null && input.newSeriesName !== ''
    if (hasFolder === hasNewName) {
      throw new UploadError('invalid-series', 'Choisissez une série existante ou donnez le nom d\'une nouvelle série.')
    }
    let seriesName: string
    if (hasFolder) {
      if (typeof input.seriesFolder !== 'string') throw new UploadError('invalid-series', 'Série invalide.')
      const existing = findSeriesFolder(input.seriesFolder, await seriesFolders())
      if (!existing) throw new UploadError('series-not-found', 'Cette série n\'existe pas dans le dossier des séries.')
      seriesName = existing
    } else {
      seriesName = unwrap(checkSeriesName(input.newSeriesName))
    }
    return { seriesName, season }
  }

  /**
   * Whether one file asked by POST /api/admin/uploads/present is already at
   * its destination. Same checks as the opening (name, kind, series, season,
   * destination inside the films or series folder), without size or date. A
   * file whose destination is refused, or whose series does not exist, is
   * not there.
   */
  async function isPresent(value: unknown): Promise<boolean> {
    try {
      if (!value || typeof value !== 'object') return false
      const input = value as Record<string, unknown>
      const kind = readKind(input)
      const fileName = unwrap(checkFileName(input.fileName))
      const { seriesName, season } = await readPlace(input, kind, fileName)
      const destination = await destinationOf(kind, fileName, seriesName, season)
      return await fileExistsIn(path.dirname(destination.absolutePath), path.basename(destination.absolutePath))
    } catch (error) {
      if (error instanceof UploadError) return false
      throw error
    }
  }

  return {
    chunkSize,

    /** The series folders and their season folders, read-only */
    async destinations(): Promise<SeriesDestination[]> {
      const folders = await seriesFolders()
      const list = await Promise.all(
        folders.map(async (folder) => {
          const content = (await folderContent(path.join(seriesRoot, folder))) ?? { folders: [], files: [] }
          return { folder, seasons: seasonFolders(content), seasonless: isSeasonless(content) }
        }),
      )
      return list.sort((a, b) => a.folder.localeCompare(b.folder, 'fr', { sensitivity: 'base' }))
    },

    /** Open an upload, or give back the unfinished upload of the same file */
    async open(body: unknown): Promise<OpenedUpload> {
      return serialized(async () => {
        const request = await readOpenRequest(body)
        await cleanupQuietly()
        const destination = await destinationOf(request.kind, request.fileName, request.seriesName, request.season)
        await assertFree(destination)

        const identity = { ...request, relativePath: destination.relativePath }
        const inProgress = await uploadsIn(destination.root)
        const same = inProgress.find((upload) => isSameUpload(upload.record, identity))
        const remaining = request.size - (same?.received ?? 0)
        const available = await freeBytes(destination.root)
        if (available < remaining + freeSpaceMargin) {
          throw new UploadError(
            'insufficient-space',
            `Place insuffisante sur le NAS : ${gib(available)} libres, il faut ${gib(remaining)} pour le fichier et ${gib(freeSpaceMargin)} de marge.`,
          )
        }
        if (same) {
          console.log(`[UPLOAD] Envoi repris: id=${same.record.id} fichier="${same.record.fileName}" reçu=${same.received}/${same.record.size}`)
          reportActivity()
          return { upload: view(same), chunkSize, resumed: true }
        }
        const other = inProgress.find((upload) => sameDestination(upload.record, identity))
        if (other) {
          throw new UploadError('upload-in-progress', `Un autre envoi vers ${destination.relativePath} est en cours (${other.record.id}) : reprenez-le ou abandonnez-le d'abord.`)
        }

        const id = randomUUID()
        const record: UploadRecord = {
          version: 1,
          id,
          kind: request.kind,
          fileName: request.fileName,
          size: request.size,
          lastModified: request.lastModified,
          relativePath: destination.relativePath,
          seriesFolder: destination.seriesFolder,
          season: request.season,
          createdAt: new Date(now()).toISOString(),
        }
        await mkdir(stagingOf(destination.root), { recursive: true })
        await writeFile(partOf(destination.root, id), '', { flag: 'wx' })
        await writeFile(recordOf(destination.root, id), JSON.stringify(record, null, 2), { flag: 'wx' })
        console.log(`[UPLOAD] Envoi ouvert: id=${id} type=${record.kind} fichier="${record.fileName}" taille=${record.size} destination="${record.relativePath}"`)
        reportActivity()
        return { upload: view(await locate(id)), chunkSize, resumed: false }
      })
    },

    /** Write the chunk that starts at `offset`; answers the bytes received */
    async receiveChunk(id: string, offset: number, body: ReadableStream<Uint8Array> | null, declaredLength: number | null): Promise<{ received: number }> {
      assertId(id)
      if (!Number.isSafeInteger(offset) || offset < 0) throw new UploadError('invalid-offset', 'Décalage invalide.')
      if (busy.has(id)) {
        const current = await locate(id)
        throw new UploadError('busy', 'Un morceau de cet envoi est déjà en cours d\'écriture.', current.received)
      }
      busy.add(id)
      try {
        const upload = await locate(id)
        if (offset !== upload.received) {
          throw new UploadError('offset-mismatch', `Le morceau doit commencer à l'octet ${upload.received}.`, upload.received)
        }
        if (declaredLength !== null && declaredLength > chunkSize) {
          throw new UploadError('chunk-too-large', `Morceau trop gros (${chunkSize} octets au plus).`, upload.received)
        }
        const limit = chunkLimit(offset, upload.record.size, chunkSize)
        if (declaredLength !== null && declaredLength > limit) {
          throw new UploadError('chunk-beyond-end', 'Le morceau dépasse la taille annoncée du fichier.', upload.received)
        }
        if (!body) return { received: upload.received }

        // A chunk accepted: a 25 MiB chunk on a slow connection may take up to Cloudflare's 100 s
        reportActivity()
        const handle = await open(upload.partPath, 'r+')
        const reader = body.getReader()
        let written = 0
        try {
          for (;;) {
            let chunk: ReadableStreamReadResult<Uint8Array>
            try {
              chunk = await reader.read()
            } catch (error) {
              console.warn(`[UPLOAD] Morceau interrompu: id=${id} fichier="${upload.record.fileName}" reçu=${offset + written}`, error instanceof Error ? error.message : error)
              throw new UploadError('interrupted', 'La connexion a été coupée pendant l\'envoi du morceau.', offset + written)
            }
            if (chunk.done) break
            const bytes = chunk.value
            if (written + bytes.length > limit) {
              await reader.cancel().catch(() => undefined)
              // The whole chunk is refused: the file goes back to where it started
              await handle.truncate(offset)
              const tooLarge = written + bytes.length > chunkSize
              throw new UploadError(
                tooLarge ? 'chunk-too-large' : 'chunk-beyond-end',
                tooLarge ? `Morceau trop gros (${chunkSize} octets au plus).` : 'Le morceau dépasse la taille annoncée du fichier.',
                offset,
              )
            }
            let done = 0
            while (done < bytes.length) {
              const { bytesWritten } = await handle.write(bytes, done, bytes.length - done, offset + written + done)
              done += bytesWritten
            }
            written += bytes.length
          }
        } finally {
          await handle.close()
        }
        reportActivity()
        return { received: offset + written }
      } finally {
        busy.delete(id)
      }
    },

    /** One upload in progress */
    async get(id: string): Promise<UploadView> {
      assertId(id)
      return view(await locate(id))
    },

    /** Every upload in progress, oldest first; abandoned ones are erased first */
    async list(): Promise<UploadView[]> {
      await cleanupQuietly()
      const all = (await Promise.all(roots.map((root) => uploadsIn(root)))).flat()
      return all.map(view).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    },

    /** Move a fully received file to its place; answers its path relative to its root */
    async complete(id: string): Promise<{ path: string; kind: UploadKind }> {
      assertId(id)
      return serialized(async () => {
        if (busy.has(id)) {
          const current = await locate(id)
          throw new UploadError('busy', 'Un morceau de cet envoi est encore en cours d\'écriture.', current.received)
        }
        busy.add(id)
        try {
          const upload = await locate(id)
          const { record } = upload
          if (upload.received !== record.size) {
            throw new UploadError('size-mismatch', `Fichier incomplet : ${upload.received} octets reçus sur ${record.size}.`, upload.received)
          }
          // Flushing several GB then moving them must not be cut by a restart either
          reportActivity()

          const handle = await open(upload.partPath, 'r+')
          try {
            await handle.sync()
          } finally {
            await handle.close()
          }

          // Computed again: another upload may have created the series or season folder since
          const destination = await destinationOf(record.kind, record.fileName, record.seriesFolder, record.season)
          await mkdir(path.dirname(destination.absolutePath), { recursive: true })
          await assertFree(destination)
          try {
            // A hard link never replaces an existing file (EEXIST): the move cannot overwrite
            await link(upload.partPath, destination.absolutePath)
            await unlink(upload.partPath)
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code
            if (code === 'EEXIST') {
              throw new UploadError('already-exists', `Un fichier du même nom existe déjà : ${destination.relativePath}. Rien n'est écrasé.`)
            }
            // A volume without hard links: checked again just before the rename
            console.warn(`[UPLOAD] Lien impossible (${code ?? 'inconnu'}), déplacement simple: id=${id}`)
            await assertFree(destination)
            await rename(upload.partPath, destination.absolutePath)
          }
          await rm(upload.recordPath, { force: true })
          console.log(`[UPLOAD] Envoi terminé: id=${id} fichier="${record.fileName}" chemin="${destination.relativePath}"`)
          reportActivity()
          return { path: destination.relativePath, kind: record.kind }
        } finally {
          busy.delete(id)
        }
      })
    },

    /** Abandon an upload and erase its files */
    async abort(id: string): Promise<void> {
      assertId(id)
      if (busy.has(id)) {
        const current = await locate(id)
        throw new UploadError('busy', 'Un morceau de cet envoi est en cours d\'écriture : réessayez dans un instant.', current.received)
      }
      busy.add(id)
      try {
        const upload = await locate(id)
        await erase(upload.root, id)
        console.log(`[UPLOAD] Envoi abandonné: id=${id} fichier="${upload.record.fileName}"`)
      } finally {
        busy.delete(id)
      }
    },

    /**
     * Read-only: for each file of `body.files` (at most UPLOAD_PRESENCE_MAX_FILES),
     * whether a file of that name is already at its destination. Answers
     * nothing else; nothing is written.
     */
    async present(body: unknown): Promise<boolean[]> {
      const files = (body as { files?: unknown } | null)?.files
      if (!Array.isArray(files) || files.length > UPLOAD_PRESENCE_MAX_FILES) {
        throw new UploadError('invalid-body', `Demande invalide : une liste de ${UPLOAD_PRESENCE_MAX_FILES} fichiers au plus.`)
      }
      const present: boolean[] = []
      // One after the other: a season of episodes, small reads of a few folders each
      for (const file of files) present.push(await isPresent(file))
      return present
    },

    cleanupStale,
  }
}

export type UploadStore = ReturnType<typeof createUploadStore>

let defaultStore: UploadStore | null = null

/** The store of the films and series folders the watcher watches */
export function getUploadStore(): UploadStore {
  defaultStore ??= createUploadStore({
    filmsRoot: MEDIA_DIR,
    seriesRoot: SERIES_DIR,
    chunkSize: UPLOAD_CHUNK_SIZE,
    freeSpaceMargin: UPLOAD_FREE_SPACE_MARGIN,
    staleAfterMs: UPLOAD_STALE_AFTER_MS,
    freeBytes: volumeFreeBytes,
    now: () => Date.now(),
    // LEON is busy for the updates while an upload goes on (MISE-À-JOUR-1)
    onActivity: () => getActivityTracker().record('upload'),
  })
  return defaultStore
}
