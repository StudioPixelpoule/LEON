/**
 * The upload manager of a page (TÉLÉVERSEMENT-4): the queue
 * (lib/uploads/queue.ts) and the list kept in this browser
 * (lib/uploads/kept.ts), tied together.
 *
 * - Every file put in the queue is kept with what identifies it (name on the
 *   device, size, date) and where it goes, until it is arrived, refused or
 *   cancelled. Each change of the queue is written at once; a heartbeat says
 *   the page is still there (HEARTBEAT_MS).
 * - At its creation the manager takes over what the pages gone left behind:
 *   the leftovers, that the upload panel describes. A leftover goes away when
 *   its file is put in the queue again, resumed, or set aside as already on
 *   the NAS; « Tout oublier » clears them.
 * - `close` (the page is being left) marks the record so that the next page
 *   takes it over at once; `dispose` stops the queue for good.
 *
 * Created once per page, for an administrator only, by the admin page
 * (components/admin/uploads/useActivateUploads.ts); held by UploadProvider at
 * the level of the whole application, so that it goes on from the admin to
 * Films, Séries or Ma liste. Everything it touches is handed over: the same
 * code runs in the tests.
 */

import {
  HEARTBEAT_MS,
  KEPT_KEY,
  claimLeftovers,
  closePage,
  parseKept,
  serializeKept,
  uniqueFiles,
  withoutFiles,
  writePage,
  type FileIdentity,
  type KeptFile,
  type KeptState,
} from './kept'
import { destinationOfView, type UploadView } from './prepare'
import { createUploadQueue, hasUnfinished, type QueueDeps, type QueueEntry, type QueueItem, type ResumedEntry, type UploadQueue } from './queue'

/** The part of localStorage the manager uses */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** What is kept of a file besides its upload id */
export type KeptMeta = Omit<KeptFile, 'uploadId'>

export interface ManagerDeps {
  /** The queue's own needs; ignored when `queue` is given */
  queueDeps?: QueueDeps
  /** For tests: a queue already made */
  queue?: UploadQueue
  /** localStorage, or null when this browser refuses it (nothing is kept then) */
  storage: StorageLike | null
  /** Id of this page among the tabs of the browser */
  pageId: string
  now: () => number
  /** Calls `callback` every `ms`; answers how to stop */
  every: (callback: () => void, ms: number) => () => void
}

export interface ManagerSnapshot {
  items: readonly QueueItem[]
  /** Files left behind by a page gone (a reload), not dealt with yet */
  leftovers: readonly KeptFile[]
  /** Something is still to send: the page warns before being closed */
  unfinished: boolean
}

/** A file is kept while something is left to do for it */
function stillToSend(item: QueueItem): boolean {
  return item.status !== 'done' && item.status !== 'refused'
}

/** What is kept of an interrupted upload resumed from the list of the server */
export function metaOfView(view: Pick<UploadView, 'kind' | 'fileName' | 'size' | 'lastModified' | 'destination'>, deviceName: string): KeptMeta {
  const series = view.kind === 'episode' ? view.destination.split(/[\\/]/).filter(Boolean)[0] ?? null : null
  return {
    deviceName,
    size: view.size,
    lastModified: view.lastModified,
    kind: view.kind,
    fileName: view.fileName,
    series,
    destination: destinationOfView(view),
  }
}

export type UploadManager = ReturnType<typeof createUploadManager>

export function createUploadManager(deps: ManagerDeps) {
  const { storage, pageId, now } = deps
  const queue = deps.queue ?? createUploadQueue(deps.queueDeps as QueueDeps)
  const metas = new Map<string, KeptMeta>()
  const listeners = new Set<() => void>()
  let leftovers: KeptFile[] = []
  let snapshot = snapshotOf()
  let lastWritten: string | null = null
  let closed = false
  let disposed = false

  // ─── Storage ───────────────────────────────────────────────────────────

  function read(): KeptState {
    if (!storage) return parseKept(null)
    try {
      return parseKept(storage.getItem(KEPT_KEY))
    } catch {
      // Storage refused: nothing kept, the queue still works
      return parseKept(null)
    }
  }

  function write(state: KeptState): void {
    if (!storage) return
    try {
      const raw = serializeKept(state)
      if (raw === null) storage.removeItem(KEPT_KEY)
      else storage.setItem(KEPT_KEY, raw)
    } catch (error) {
      console.warn('[UPLOAD] Liste des envois impossible à garder dans ce navigateur:', error instanceof Error ? error.message : error)
    }
  }

  /** The files of this page's queue still to send, as kept */
  function ownFiles(): KeptFile[] {
    const files: KeptFile[] = []
    for (const item of queue.getSnapshot().items) {
      const meta = metas.get(item.key)
      if (meta && stillToSend(item)) files.push({ ...meta, uploadId: item.uploadId })
    }
    return uniqueFiles(files)
  }

  /**
   * Writes the record of this page when what it keeps changed, or always
   * for the heartbeat. Read again first: other tabs write their own records.
   */
  function persist(heartbeat = false): void {
    if (!storage || closed || disposed) return
    const content = { files: ownFiles(), leftovers }
    const key = JSON.stringify(content)
    const empty = content.files.length === 0 && content.leftovers.length === 0
    if (!heartbeat && key === lastWritten) return
    if (heartbeat && empty && lastWritten === null) return
    write(writePage(read(), pageId, content, now()))
    lastWritten = empty ? null : key
  }

  // ─── Snapshot ──────────────────────────────────────────────────────────

  function snapshotOf(): ManagerSnapshot {
    const { items } = queue.getSnapshot()
    return { items, leftovers, unfinished: hasUnfinished(items) }
  }

  function emit(): void {
    snapshot = snapshotOf()
    for (const listener of listeners) listener()
  }

  function setLeftovers(next: KeptFile[]): void {
    if (next.length === leftovers.length && next.every((file, index) => file === leftovers[index])) return
    leftovers = next
    persist()
    emit()
  }

  // What the pages gone left behind, taken over once
  {
    const claimed = claimLeftovers(read(), pageId, now())
    leftovers = claimed.leftovers
    if (storage) write(claimed.state)
    lastWritten = leftovers.length === 0 ? null : JSON.stringify({ files: [], leftovers })
    snapshot = snapshotOf()
  }

  const unsubscribeQueue = queue.subscribe(() => {
    persist()
    emit()
  })
  const stopHeartbeat = deps.every(() => persist(true), HEARTBEAT_MS)

  function close(): void {
    if (closed || disposed) return
    persist(true)
    closed = true
    write(closePage(read(), pageId))
  }

  return {
    queue,

    getSnapshot(): ManagerSnapshot {
      return snapshot
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    /** Puts prepared files in the queue; their leftovers, if any, are dealt with */
    add(entries: ReadonlyArray<QueueEntry & { meta: KeptMeta }>): string[] {
      const keys = queue.add(entries)
      keys.forEach((key, index) => metas.set(key, entries[index].meta))
      setLeftovers(withoutFiles(leftovers, entries.map((entry) => entry.meta)))
      persist()
      return keys
    },

    /** Puts an interrupted upload back in the queue; its leftover, if any, is dealt with */
    adopt(entry: ResumedEntry & { meta: KeptMeta }): string {
      const key = queue.adopt(entry)
      metas.set(key, entry.meta)
      setLeftovers(withoutFiles(leftovers, [entry.meta]))
      persist()
      return key
    },

    /** The files of the queue still to send: a file dropped again is not added twice */
    queuedFiles(): FileIdentity[] {
      return ownFiles()
    },

    /** Leftovers dealt with otherwise (set aside as already on the NAS) */
    resolveLeftovers(files: readonly FileIdentity[]): void {
      setLeftovers(withoutFiles(leftovers, files))
    },

    /** An interrupted upload was abandoned: its file, if left behind, is no longer started */
    detachUpload(uploadId: string): void {
      if (!leftovers.some((file) => file.uploadId === uploadId)) return
      setLeftovers(leftovers.map((file) => (file.uploadId === uploadId ? { ...file, uploadId: null } : file)))
    },

    /** « Tout oublier »: the leftovers given go away (all of them by default) */
    forgetLeftovers(files: readonly FileIdentity[] = leftovers): void {
      setLeftovers(withoutFiles(leftovers, files))
    },

    /** The page is being left (pagehide): the next page takes over what is kept */
    close,

    /** The page came back from the browser's cache (pageshow): it keeps its own files again */
    reopen(): void {
      if (!closed || disposed) return
      closed = false
      lastWritten = null
      persist(true)
    },

    /** Stops everything for good (sign-out): what the server holds can be resumed, what is kept stays */
    dispose(): void {
      if (disposed) return
      close()
      disposed = true
      stopHeartbeat()
      unsubscribeQueue()
      queue.dispose()
      listeners.clear()
    },
  }
}
