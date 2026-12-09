/**
 * The files put in the queue and not finished yet, kept in this browser
 * (TÉLÉVERSEMENT-4), pure: what is written to localStorage and read back.
 *
 * A reload, or closing the tab, stops the queue (a page loses its access to
 * the files of the device). What was not sent must not vanish silently: the
 * next admin page of this browser reads what the page left behind and the
 * upload panel says it in plain words (« 7 fichiers d'OVNIs n'ont pas été
 * envoyés »). The files themselves cannot be kept, only what identifies them
 * (name on the device, size, date) and where they were going.
 *
 * Several tabs of LEON may be open in the same browser, each with its own
 * queue: every page writes its own record, keyed by an id of its own, and
 * only takes over the files of a page that is gone. A page is gone once it
 * said so while being left (`closed`, written on pagehide), or once it has
 * not written for PAGE_STALE_MS (a crash, a killed browser): a page with
 * something to keep writes every HEARTBEAT_MS.
 */

import type { UploadKind } from './rules'

/** localStorage key of the kept list */
export const KEPT_KEY = 'leon:upload-kept'

/** A page with files to keep writes at least this often */
export const HEARTBEAT_MS = 10_000

/** A page silent for longer is taken for gone */
export const PAGE_STALE_MS = 30_000

/** What identifies a file of the device: the same name, size and date */
export interface FileIdentity {
  /** Name of the file on the device (it may arrive on the NAS under another name) */
  deviceName: string
  size: number
  lastModified: number
}

/** A file put in the queue, as kept in this browser */
export interface KeptFile extends FileIdentity {
  kind: UploadKind
  /** Name on the NAS */
  fileName: string
  /** Series of an episode (folder or new name), null for a film: names the group in the message */
  series: string | null
  /** Where it was going, written for a person (« OVNIs / OVNIs S01 ») */
  destination: string
  /** The upload opened on the server for it, null before the opening */
  uploadId: string | null
}

/** What one page keeps */
export interface PageRecord {
  /** Last write of the page, in ms */
  seenAt: number
  /** The page said it was being left */
  closed: boolean
  /** Files of its own queue, not finished */
  files: KeptFile[]
  /** Files taken over from a page gone, not dealt with yet: the message of the panel */
  leftovers: KeptFile[]
}

export interface KeptState {
  version: 1
  pages: Record<string, PageRecord>
}

export const EMPTY_KEPT: KeptState = { version: 1, pages: {} }

// ─── Identity ───────────────────────────────────────────────────────────────

/** Whether two files of the device are the same one: name (either writing of its accents), size and date */
export function sameFile(a: FileIdentity, b: FileIdentity): boolean {
  return a.size === b.size && a.lastModified === b.lastModified && a.deviceName.normalize('NFC') === b.deviceName.normalize('NFC')
}

/** The identity of a file chosen on the device */
export function identityOf(file: { name: string; size: number; lastModified: number }): FileIdentity {
  return { deviceName: file.name, size: file.size, lastModified: file.lastModified }
}

/** `files` without duplicates, the first one kept; an upload id found on a later copy is kept too */
export function uniqueFiles(files: readonly KeptFile[]): KeptFile[] {
  const unique: KeptFile[] = []
  for (const file of files) {
    const index = unique.findIndex((other) => sameFile(other, file))
    if (index < 0) unique.push(file)
    else if (unique[index].uploadId === null && file.uploadId !== null) unique[index] = { ...unique[index], uploadId: file.uploadId }
  }
  return unique
}

// ─── Reading ────────────────────────────────────────────────────────────────

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function readFile(value: unknown): KeptFile | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (
    typeof v.deviceName !== 'string' || !v.deviceName ||
    !isNumber(v.size) || v.size < 0 ||
    !isNumber(v.lastModified) ||
    (v.kind !== 'film' && v.kind !== 'episode') ||
    typeof v.fileName !== 'string' ||
    typeof v.destination !== 'string'
  ) {
    return null
  }
  return {
    deviceName: v.deviceName,
    size: v.size,
    lastModified: v.lastModified,
    kind: v.kind,
    fileName: v.fileName,
    series: typeof v.series === 'string' && v.series ? v.series : null,
    destination: v.destination,
    uploadId: typeof v.uploadId === 'string' && v.uploadId ? v.uploadId : null,
  }
}

function readFiles(value: unknown): KeptFile[] {
  if (!Array.isArray(value)) return []
  return value.map(readFile).filter((file): file is KeptFile => file !== null)
}

/** The kept list as written; anything damaged or of another version reads as empty, line by line */
export function parseKept(raw: string | null): KeptState {
  if (!raw) return EMPTY_KEPT
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return EMPTY_KEPT
  }
  if (!parsed || typeof parsed !== 'object') return EMPTY_KEPT
  const { version, pages } = parsed as { version?: unknown; pages?: unknown }
  if (version !== 1 || !pages || typeof pages !== 'object') return EMPTY_KEPT
  const result: Record<string, PageRecord> = {}
  for (const [id, value] of Object.entries(pages as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue
    const record = value as Record<string, unknown>
    result[id] = {
      seenAt: isNumber(record.seenAt) ? record.seenAt : 0,
      closed: record.closed === true,
      files: readFiles(record.files),
      leftovers: readFiles(record.leftovers),
    }
  }
  return { version: 1, pages: result }
}

/** What to write; null when nothing is left to keep (the key is removed) */
export function serializeKept(state: KeptState): string | null {
  return Object.keys(state.pages).length === 0 ? null : JSON.stringify(state)
}

// ─── Changes ────────────────────────────────────────────────────────────────

/** Whether the page of this record is gone: it said so, or it has been silent too long */
export function isGone(record: PageRecord, now: number): boolean {
  return record.closed || now - record.seenAt > PAGE_STALE_MS
}

/**
 * Takes over what the pages gone left behind: their queue and their own
 * leftovers become leftovers of `pageId`, and their records go away. Answers
 * the new state and every leftover of `pageId`, without duplicates.
 */
export function claimLeftovers(state: KeptState, pageId: string, now: number): { state: KeptState; leftovers: KeptFile[] } {
  const own = state.pages[pageId]
  const pages: Record<string, PageRecord> = {}
  const taken: KeptFile[] = []
  for (const [id, record] of Object.entries(state.pages)) {
    if (id === pageId) continue
    if (isGone(record, now)) taken.push(...record.leftovers, ...record.files)
    else pages[id] = record
  }
  const leftovers = uniqueFiles([...(own?.leftovers ?? []), ...taken])
  const next = writePage({ version: 1, pages: own ? { ...pages, [pageId]: own } : pages }, pageId, { files: own?.files ?? [], leftovers }, now)
  return { state: next, leftovers }
}

/** Writes the record of `pageId`; a page with nothing to keep has no record */
export function writePage(
  state: KeptState,
  pageId: string,
  content: Pick<PageRecord, 'files' | 'leftovers'>,
  now: number,
): KeptState {
  const pages = { ...state.pages }
  if (content.files.length === 0 && content.leftovers.length === 0) delete pages[pageId]
  else pages[pageId] = { seenAt: now, closed: false, files: [...content.files], leftovers: [...content.leftovers] }
  return { version: 1, pages }
}

/** Marks the page of `pageId` as left: the next page takes over what it kept */
export function closePage(state: KeptState, pageId: string): KeptState {
  const record = state.pages[pageId]
  if (!record) return state
  return { version: 1, pages: { ...state.pages, [pageId]: { ...record, closed: true } } }
}

/** `leftovers` without the files of `resolved` (sent again, set aside as already sent, resumed) */
export function withoutFiles(leftovers: readonly KeptFile[], resolved: readonly FileIdentity[]): KeptFile[] {
  return leftovers.filter((file) => !resolved.some((other) => sameFile(file, other)))
}

// ─── Words ──────────────────────────────────────────────────────────────────

/** « d'OVNIs », « de Kaamelott »: the French elision before a vowel */
export function ofSeries(series: string): string {
  return /^[aeiouyàâäéèêëîïôöùûüœæ]/i.test(series) ? `d'${series}` : `de ${series}`
}

/**
 * What the panel says of the files left behind, in plain words, and what to
 * do. `started`: the leftovers whose upload the server still holds.
 * « 7 fichiers d'OVNIs n'ont pas été envoyés (dont 1 commencé). Redéposez le
 * dossier ou les fichiers pour continuer. »
 */
export function leftoversText(leftovers: readonly KeptFile[], started: number): string | null {
  const count = leftovers.length
  if (count === 0) return null
  const startedCount = Math.min(started, count)
  if (count === 1) {
    const [file] = leftovers
    const where = file.kind === 'episode' && file.series ? ` ${ofSeries(file.series)}` : ''
    const subject = file.kind === 'film' ? `Le film « ${file.deviceName} »` : `L'épisode${where} « ${file.deviceName} »`
    return `${subject} n'a pas été envoyé${startedCount > 0 ? ' (commencé)' : ''}. Redéposez le fichier ou son dossier pour continuer.`
  }
  const films = leftovers.every((file) => file.kind === 'film')
  const seriesNames = new Set(leftovers.map((file) => (file.kind === 'episode' ? file.series : null)))
  const oneSeries = !films && seriesNames.size === 1 && !seriesNames.has(null) ? [...seriesNames][0] : null
  const subject = films ? `${count} films` : oneSeries ? `${count} fichiers ${ofSeries(oneSeries)}` : `${count} fichiers`
  const startedPart = startedCount === 0 ? '' : startedCount === 1 ? ' (dont 1 commencé)' : ` (dont ${startedCount} commencés)`
  const how = films ? 'Redéposez les fichiers pour continuer.' : 'Redéposez le dossier ou les fichiers pour continuer.'
  return `${subject} n'ont pas été envoyés${startedPart}. ${how}`
}

/**
 * What the confirmation of « Tout oublier » says will happen: the uploads
 * started are erased from the NAS (as « Abandonner » does), nothing else is.
 */
export function forgetConfirmText(
  leftovers: readonly KeptFile[],
  started: ReadonlyArray<{ fileName: string; received: number }>,
  formatBytes: (bytes: number) => string,
): { question: string; detail: string; action: string } {
  const one = leftovers.length === 1
  const question = one ? `Oublier « ${leftovers[0].deviceName} » ?` : `Oublier ces ${leftovers.length} fichiers ?`
  const action = one ? 'Oublier le fichier' : 'Oublier les fichiers'
  if (started.length === 0) {
    return { question, detail: one ? 'Il sort de cette liste ; rien n\'est effacé du NAS.' : 'Ils sortent de cette liste ; rien n\'est effacé du NAS.', action }
  }
  const received = formatBytes(started.reduce((total, upload) => total + upload.received, 0))
  const detail = started.length === 1
    ? `L'envoi commencé de « ${started[0].fileName} » sera effacé du NAS (${received} reçus) ; il faudra tout envoyer à nouveau.`
    : `Les ${started.length} envois commencés seront effacés du NAS (${received} reçus) ; il faudra tout envoyer à nouveau.`
  return { question, detail, action }
}
