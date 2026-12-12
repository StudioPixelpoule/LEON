/**
 * Browser side of the upload (TÉLÉVERSEMENT-2): the queue of files being
 * sent, following the protocol at the top of lib/uploads/store.ts.
 *
 * - one file at a time, in the order of the list: the first file waiting
 *   starts when the previous one is done, refused or paused;
 * - for each file: open (POST /api/admin/uploads), then the chunks of the
 *   size the server gives (PUT …/<id>?offset=N, a slice of the file as body),
 *   then the end (POST …/<id>/complete);
 * - 409 with `received`: the server holds another number of bytes, the
 *   next chunk starts there;
 * - a network failure, a 5xx other than 507, a 408 or 429, an expired session
 *   the renewal could not settle: new tries, spaced 2, 5, 10, 30 then every
 *   60 s, without limit while the screen is open;
 * - 507 (no room on the NAS), 413 (chunk too large) and the other refusals:
 *   the file stops with the message of the server, as it is;
 * - a chunk that takes more than 80 s is flagged: Cloudflare cuts a request
 *   after about 100 s;
 * - pause stops the chunk in flight (the server keeps what it wrote, the 409
 *   that follows says where to start again); cancel erases the upload on the
 *   server (DELETE …/<id>).
 *
 * Everything it touches (network, clock, timers) is handed over: the same
 * code runs in the tests. The admin page creates one queue with sessionFetch
 * (components/admin/uploads/UploadProvider.tsx), so that the queue goes on
 * when another entry of the admin is shown.
 */

import { nasOnlyMessage } from '@/lib/nas-only'
import type { UploadFileLike, UploadTarget, UploadView } from './prepare'

export type QueueStatus =
  /** Waits for its turn */
  | 'waiting'
  /** Being sent: opening, a chunk or the end */
  | 'sending'
  /** Stopped by a person; « Reprendre » puts it back in the queue */
  | 'paused'
  /** Waits for a new try (`retryAt`) after a failure */
  | 'retrying'
  /** Arrived on the NAS */
  | 'done'
  /** Refused by the server: `message` is its answer as it is */
  | 'refused'
  /** Being erased on the server after « Annuler » */
  | 'cancelling'

export interface QueueItem {
  key: string
  /** Name on the NAS */
  fileName: string
  size: number
  /** Where it arrives, written for a person (« Films », « Kaamelott / Kaamelott S01 ») */
  destination: string
  status: QueueStatus
  /** Bytes the server holds, as far as the screen knows */
  received: number
  uploadId: string | null
  /** Smoothed speed of the last chunks, null before the first one */
  bytesPerSecond: number | null
  /** When the next try starts (status 'retrying') */
  retryAt: number | null
  /** Why the file is retrying, refused, or how it ended */
  message: string | null
  /** The chunk in flight, or the last one, took more than SLOW_CHUNK_MS */
  slow: boolean
  /** Path on the NAS once arrived, relative to the films or series folder */
  path: string | null
}

export interface QueueSnapshot {
  items: readonly QueueItem[]
}

export interface QueueDeps {
  /** fetch for LEON's own routes (sessionFetch in the browser) */
  request: (url: string, init: RequestInit) => Promise<Response>
  now: () => number
  setTimer: (callback: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  /** Told when the server opened an upload: the name of the file on the device, for a resume after a reload */
  onOpened?: (uploadId: string, deviceFileName: string) => void
  /** Told when an upload is over on the server (arrived or erased) */
  onClosed?: (uploadId: string) => void
}

export interface QueueEntry {
  file: UploadFileLike
  fileName: string
  target: UploadTarget
  destination: string
}

export interface ResumedEntry {
  file: UploadFileLike
  upload: Pick<UploadView, 'id' | 'fileName' | 'size' | 'received'>
  chunkSize: number
  destination: string
}

export const UPLOADS_URL = '/api/admin/uploads'

/** Spacing of the new tries, in ms: then SLOW_RETRY every time */
export const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 30_000, 60_000] as const

/** A chunk slower than this is told: Cloudflare cuts a request after about 100 s */
export const SLOW_CHUNK_MS = 80_000

/** Weight of the last chunk in the speed shown */
const SPEED_SMOOTHING = 0.3

/** Tries to erase an upload on « Annuler » before giving up (the server erases it after 48 h anyway) */
const CANCEL_TRIES_MS = [0, 1_000, 3_000, 10_000] as const

export const SLOW_MESSAGE = 'Connexion trop lente pour Cloudflare : chaque morceau doit passer en moins de 100 s.'
export const ARRIVED_MESSAGE = 'Arrivé. LEON va le reconnaître puis le convertir.'
export const PROBABLY_ARRIVED_MESSAGE =
  'Probablement arrivé : le serveur a fini l\'envoi pendant la coupure et ne le connaît plus. Vérifiez dans Transcodage.'

export function retryDelay(failures: number): number {
  return RETRY_DELAYS_MS[Math.min(Math.max(failures, 1), RETRY_DELAYS_MS.length) - 1]
}

/** Seconds left before a new try, rounded up; 0 when it is due */
export function secondsUntil(retryAt: number | null, now: number): number {
  if (retryAt === null) return 0
  return Math.max(0, Math.ceil((retryAt - now) / 1000))
}

/** Whether something is still to be sent (the page warns before closing) */
export function hasUnfinished(items: readonly QueueItem[]): boolean {
  return items.some((item) => item.status === 'waiting' || item.status === 'sending' || item.status === 'retrying' || item.status === 'paused' || item.status === 'cancelling')
}

// ─── Answers of the server ──────────────────────────────────────────────────

interface Answer {
  status: number
  body: Record<string, unknown>
}

async function readAnswer(response: Response): Promise<Answer> {
  let body: Record<string, unknown> = {}
  try {
    const parsed: unknown = await response.json()
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>
  } catch {
    // Not JSON (a Cloudflare error page): the status says enough
  }
  return { status: response.status, body }
}

function serverMessage(answer: Answer): string {
  const error = answer.body.error
  return typeof error === 'string' && error.trim() ? error : `Refusé par le serveur (HTTP ${answer.status}).`
}

function receivedOf(answer: Answer): number | null {
  const value = answer.body.received
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function retryReason(answer: Answer): string {
  if (answer.status === 401) return 'Connexion à LEON expirée.'
  if (answer.status === 409) return 'Le serveur termine d\'écrire le morceau précédent.'
  if (answer.status === 400) return 'La connexion a été coupée pendant un morceau.'
  return `Le serveur ne répond pas correctement (HTTP ${answer.status}).`
}

/** What a refusal leads to: try again later, go on from the bytes received, or stop */
type Verdict =
  | { kind: 'retry'; reason: string; received?: number }
  | { kind: 'resync'; received: number }
  | { kind: 'refused'; message: string }

function judge(answer: Answer): Verdict {
  const { status } = answer
  const code = answer.body.code
  const received = receivedOf(answer)
  // Outside the NAS no upload is possible: trying again would change nothing
  const offNas = nasOnlyMessage(answer.body)
  if (offNas) return { kind: 'refused', message: offNas }
  if (status === 409 && received !== null) {
    // One chunk at a time on the server: the previous one, cut, is still being written
    if (code === 'busy') return { kind: 'retry', reason: retryReason(answer), received }
    return { kind: 'resync', received }
  }
  // A chunk cut on its way: the server kept what it wrote
  if (status === 400 && code === 'interrupted' && received !== null) return { kind: 'retry', reason: retryReason(answer), received }
  if (status === 401 || status === 408 || status === 429 || (status >= 500 && status !== 507)) {
    return { kind: 'retry', reason: retryReason(answer) }
  }
  return { kind: 'refused', message: serverMessage(answer) }
}

// ─── Queue ──────────────────────────────────────────────────────────────────

interface Runtime {
  file: UploadFileLike
  target: UploadTarget | null
  chunkSize: number | null
  failures: number
  /** Request in flight that may be stopped (a chunk) */
  abort: AbortController | null
  /** Wakes the wait before a new try */
  wake: (() => void) | null
  retryTimer: unknown
  slowTimer: unknown
  pauseRequested: boolean
  cancelRequested: boolean
  /** The end was asked before: a 404 now means its answer was lost and the file arrived */
  completeAsked: boolean
  /** Ends when the file stops being driven */
  driving: Promise<void> | null
}

type Step = 'continue' | 'retry' | 'stop'

export type UploadQueue = ReturnType<typeof createUploadQueue>

export function createUploadQueue(deps: QueueDeps) {
  let items: QueueItem[] = []
  let snapshot: QueueSnapshot = { items }
  const runtimes = new Map<string, Runtime>()
  const listeners = new Set<() => void>()
  let current: string | null = null
  let counter = 0
  let disposed = false

  function emit(): void {
    snapshot = { items }
    for (const listener of listeners) listener()
  }

  function find(key: string): QueueItem | undefined {
    return items.find((item) => item.key === key)
  }

  function update(key: string, change: Partial<QueueItem>): void {
    let changed = false
    items = items.map((item) => {
      if (item.key !== key) return item
      changed = true
      return { ...item, ...change }
    })
    if (changed) emit()
  }

  function newKey(): string {
    counter += 1
    return `upload-${counter}`
  }

  function blankItem(key: string, fields: Pick<QueueItem, 'fileName' | 'size' | 'destination'> & Partial<QueueItem>): QueueItem {
    return {
      key,
      status: 'waiting',
      received: 0,
      uploadId: null,
      bytesPerSecond: null,
      retryAt: null,
      message: null,
      slow: false,
      path: null,
      ...fields,
    }
  }

  function blankRuntime(file: UploadFileLike, target: UploadTarget | null, chunkSize: number | null): Runtime {
    return {
      file, target, chunkSize, failures: 0, abort: null, wake: null, retryTimer: null, slowTimer: null,
      pauseRequested: false, cancelRequested: false, completeAsked: false, driving: null,
    }
  }

  function stopping(runtime: Runtime): boolean {
    return disposed || runtime.pauseRequested || runtime.cancelRequested
  }

  function clearSlowTimer(runtime: Runtime): void {
    if (runtime.slowTimer !== null) deps.clearTimer(runtime.slowTimer)
    runtime.slowTimer = null
  }

  // ─── The three requests ────────────────────────────────────────────────

  async function open(key: string, runtime: Runtime, item: QueueItem): Promise<Step> {
    const target = runtime.target
    if (!target) {
      update(key, { status: 'refused', message: 'Envoi incomplet : choisissez à nouveau le fichier.' })
      return 'stop'
    }
    const body: Record<string, unknown> = {
      type: target.kind,
      fileName: item.fileName,
      size: runtime.file.size,
      lastModified: runtime.file.lastModified,
    }
    if (target.kind === 'episode') {
      body.season = target.season
      if ('seriesFolder' in target) body.seriesFolder = target.seriesFolder
      else body.newSeriesName = target.newSeriesName
    }
    let answer: Answer
    try {
      // Never stopped half-way: an upload opened on the server is then known here
      const response = await deps.request(UPLOADS_URL, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      answer = await readAnswer(response)
    } catch {
      return fail(key, runtime, 'La connexion au serveur a été coupée.')
    }
    if (answer.status === 200 || answer.status === 201) {
      const upload = answer.body.upload as Partial<UploadView> | undefined
      const chunkSize = answer.body.chunkSize
      if (!upload || typeof upload.id !== 'string' || typeof upload.received !== 'number' || typeof chunkSize !== 'number' || chunkSize <= 0) {
        update(key, { status: 'refused', message: 'Réponse inattendue du serveur à l\'ouverture de l\'envoi.' })
        return 'stop'
      }
      runtime.chunkSize = chunkSize
      runtime.failures = 0
      update(key, { uploadId: upload.id, received: upload.received, message: null, retryAt: null })
      deps.onOpened?.(upload.id, runtime.file.name)
      return 'continue'
    }
    return follow(key, runtime, answer)
  }

  async function sendChunk(key: string, runtime: Runtime, item: QueueItem): Promise<Step> {
    const uploadId = item.uploadId as string
    const chunkSize = runtime.chunkSize as number
    const start = item.received
    const end = Math.min(start + chunkSize, item.size)
    const controller = new AbortController()
    runtime.abort = controller
    const startedAt = deps.now()
    runtime.slowTimer = deps.setTimer(() => {
      runtime.slowTimer = null
      update(key, { slow: true })
    }, SLOW_CHUNK_MS)
    let answer: Answer
    try {
      const response = await deps.request(`${UPLOADS_URL}/${encodeURIComponent(uploadId)}?offset=${start}`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: runtime.file.slice(start, end),
        signal: controller.signal,
      })
      answer = await readAnswer(response)
    } catch {
      clearSlowTimer(runtime)
      runtime.abort = null
      if (stopping(runtime)) return 'stop'
      return fail(key, runtime, 'La connexion au serveur a été coupée.')
    }
    clearSlowTimer(runtime)
    runtime.abort = null
    const elapsed = Math.max(1, deps.now() - startedAt)
    if (answer.status === 200) {
      const received = receivedOf(answer)
      if (received === null) {
        update(key, { status: 'refused', message: 'Réponse inattendue du serveur pendant l\'envoi.' })
        return 'stop'
      }
      const speed = ((received - start) * 1000) / elapsed
      const previous = find(key)?.bytesPerSecond ?? null
      runtime.failures = 0
      update(key, {
        received,
        bytesPerSecond: speed > 0 ? (previous === null ? speed : previous * (1 - SPEED_SMOOTHING) + speed * SPEED_SMOOTHING) : previous,
        slow: elapsed >= SLOW_CHUNK_MS,
        message: null,
        retryAt: null,
      })
      return 'continue'
    }
    if (stopping(runtime)) return 'stop'
    return follow(key, runtime, answer)
  }

  async function complete(key: string, runtime: Runtime, item: QueueItem): Promise<Step> {
    const uploadId = item.uploadId as string
    let answer: Answer
    const askedBefore = runtime.completeAsked
    runtime.completeAsked = true
    try {
      const response = await deps.request(`${UPLOADS_URL}/${encodeURIComponent(uploadId)}/complete`, {
        method: 'POST',
        credentials: 'include',
      })
      answer = await readAnswer(response)
    } catch {
      return fail(key, runtime, 'La connexion au serveur a été coupée à la fin de l\'envoi.')
    }
    if (answer.status === 200) {
      const path = typeof answer.body.path === 'string' ? answer.body.path : null
      update(key, { status: 'done', path, message: ARRIVED_MESSAGE, retryAt: null, slow: false, bytesPerSecond: null })
      deps.onClosed?.(uploadId)
      return 'stop'
    }
    if (answer.status === 404 && askedBefore) {
      // The end was asked, the answer was lost, and the upload is gone: it was moved to its place
      update(key, { status: 'done', path: null, message: PROBABLY_ARRIVED_MESSAGE, retryAt: null, slow: false, bytesPerSecond: null })
      deps.onClosed?.(uploadId)
      return 'stop'
    }
    return follow(key, runtime, answer)
  }

  /** What to do with a refusal of the server */
  function follow(key: string, runtime: Runtime, answer: Answer): Step {
    const verdict = judge(answer)
    if (verdict.kind === 'resync') {
      runtime.failures = 0
      update(key, { received: verdict.received })
      return 'continue'
    }
    if (verdict.kind === 'retry') {
      if (verdict.received !== undefined) update(key, { received: verdict.received })
      return fail(key, runtime, verdict.reason)
    }
    // A cancel under way keeps its own state
    if (runtime.cancelRequested) return 'stop'
    update(key, { status: 'refused', message: verdict.message, retryAt: null, slow: false, bytesPerSecond: null })
    return 'stop'
  }

  function fail(key: string, runtime: Runtime, reason: string): Step {
    if (runtime.cancelRequested) return 'stop'
    runtime.failures += 1
    update(key, { status: 'retrying', retryAt: deps.now() + retryDelay(runtime.failures), message: reason, bytesPerSecond: null })
    return 'retry'
  }

  /** Waits for the new try; false when a pause or a cancel came first */
  function waitForRetry(key: string, runtime: Runtime): Promise<boolean> {
    const retryAt = find(key)?.retryAt ?? deps.now()
    return new Promise((resolve) => {
      const done = (proceed: boolean) => {
        if (runtime.retryTimer !== null) deps.clearTimer(runtime.retryTimer)
        runtime.retryTimer = null
        runtime.wake = null
        resolve(proceed)
      }
      runtime.wake = () => done(false)
      runtime.retryTimer = deps.setTimer(() => done(true), Math.max(0, retryAt - deps.now()))
    })
  }

  // ─── Driving one file ──────────────────────────────────────────────────

  async function drive(key: string, runtime: Runtime): Promise<void> {
    update(key, { status: 'sending', retryAt: null })
    for (;;) {
      const item = find(key)
      if (!item || stopping(runtime)) break
      let step: Step
      if (item.uploadId === null) step = await open(key, runtime, item)
      else if (item.received < item.size) step = await sendChunk(key, runtime, item)
      else step = await complete(key, runtime, item)
      if (step === 'stop') break
      if (step === 'retry') {
        if (stopping(runtime)) break
        const proceed = await waitForRetry(key, runtime)
        if (!proceed || stopping(runtime)) break
        update(key, { status: 'sending', retryAt: null })
      }
    }
    const item = find(key)
    if (item && runtime.pauseRequested && !runtime.cancelRequested && (item.status === 'sending' || item.status === 'retrying')) {
      update(key, { status: 'paused', retryAt: null, bytesPerSecond: null, slow: false })
    }
  }

  /** Starts the first file waiting when nothing is being sent */
  function pump(): void {
    if (disposed || current !== null) return
    const next = items.find((item) => item.status === 'waiting')
    if (!next) return
    const runtime = runtimes.get(next.key)
    if (!runtime) return
    current = next.key
    runtime.driving = drive(next.key, runtime).finally(() => {
      runtime.driving = null
      if (current === next.key) current = null
      pump()
    })
  }

  // ─── Actions ───────────────────────────────────────────────────────────

  return {
    getSnapshot(): QueueSnapshot {
      return snapshot
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    /** Puts prepared files at the end of the queue */
    add(entries: readonly QueueEntry[]): string[] {
      const keys = entries.map((entry) => {
        const key = newKey()
        runtimes.set(key, blankRuntime(entry.file, entry.target, null))
        items = [...items, blankItem(key, { fileName: entry.fileName, size: entry.file.size, destination: entry.destination })]
        return key
      })
      emit()
      pump()
      return keys
    },

    /**
     * Puts an interrupted upload back in the queue, from the bytes the
     * server holds. The file must have been checked first (resumeProblem).
     */
    adopt(entry: ResumedEntry): string {
      const key = newKey()
      runtimes.set(key, blankRuntime(entry.file, null, entry.chunkSize))
      items = [...items, blankItem(key, {
        fileName: entry.upload.fileName,
        size: entry.upload.size,
        destination: entry.destination,
        uploadId: entry.upload.id,
        received: entry.upload.received,
      })]
      emit()
      pump()
      return key
    },

    pause(key: string): void {
      const item = find(key)
      const runtime = runtimes.get(key)
      if (!item || !runtime) return
      if (item.status === 'waiting') {
        update(key, { status: 'paused' })
        return
      }
      if (item.status !== 'sending' && item.status !== 'retrying') return
      runtime.pauseRequested = true
      // The chunk in flight stops at once; an opening or an end is let finish
      runtime.abort?.abort()
      runtime.wake?.()
    },

    resume(key: string): void {
      const item = find(key)
      const runtime = runtimes.get(key)
      if (!item || !runtime || item.status !== 'paused') return
      runtime.pauseRequested = false
      runtime.failures = 0
      update(key, { status: 'waiting', message: null })
      pump()
    },

    /** Stops the file and erases what the server received; the line goes away */
    async cancel(key: string): Promise<void> {
      const item = find(key)
      const runtime = runtimes.get(key)
      if (!item || !runtime || item.status === 'done' || item.status === 'cancelling') return
      runtime.cancelRequested = true
      runtime.abort?.abort()
      runtime.wake?.()
      update(key, { status: 'cancelling', retryAt: null, slow: false, bytesPerSecond: null })
      if (runtime.driving) await runtime.driving
      // Arrived while the cancel was asked: it stays, as it is on the NAS
      if (find(key)?.status === 'done') return
      const uploadId = find(key)?.uploadId ?? null
      if (uploadId !== null) {
        let lastProblem: string | null = null
        for (const delay of CANCEL_TRIES_MS) {
          if (delay > 0) await new Promise<void>((resolve) => deps.setTimer(resolve, delay))
          try {
            const response = await deps.request(`${UPLOADS_URL}/${encodeURIComponent(uploadId)}`, { method: 'DELETE', credentials: 'include' })
            const answer = await readAnswer(response)
            // Already gone is what was asked
            if (answer.status === 200 || answer.status === 404) {
              lastProblem = null
              break
            }
            lastProblem = serverMessage(answer)
            if (judge(answer).kind === 'refused' && answer.status !== 409) break
          } catch {
            lastProblem = 'La connexion au serveur a été coupée.'
          }
        }
        if (lastProblem !== null) {
          update(key, {
            status: 'refused',
            message: `L'envoi n'a pas pu être effacé du NAS (${lastProblem}) Il le sera de lui-même après 48 h sans activité.`,
          })
          return
        }
        deps.onClosed?.(uploadId)
      }
      runtimes.delete(key)
      items = items.filter((entry) => entry.key !== key)
      emit()
    },

    /** Takes a finished line (arrived or refused) off the list */
    remove(key: string): void {
      const item = find(key)
      if (!item || (item.status !== 'done' && item.status !== 'refused')) return
      runtimes.delete(key)
      items = items.filter((entry) => entry.key !== key)
      emit()
    },

    /** Stops everything (the admin page is left): what the server holds can be resumed */
    dispose(): void {
      disposed = true
      for (const runtime of runtimes.values()) {
        runtime.abort?.abort()
        runtime.wake?.()
        clearSlowTimer(runtime)
      }
      listeners.clear()
    },
  }
}
