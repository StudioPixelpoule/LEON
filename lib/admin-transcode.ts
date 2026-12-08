/**
 * Admin Transcodage screen (ADMIN-3B): what the screen shows, worked out from
 * the answer of GET /api/transcode?quick=true, and the French wording of it.
 * Pure, so the states, plurals and sentences are tested without rendering.
 *
 * Nothing here is invented: a detail the service does not expose (output
 * resolution, encoder, output size) is simply not shown.
 */

import { titleFromFilename } from '@/lib/admin-overview'
import { countLabel, formatCount, numberInWords } from '@/lib/admin-overview-text'

const FRENCH = 'fr-FR'
const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** Queue lines shown before "Afficher les N autres" */
export const QUEUE_PREVIEW_SIZE = 6
/** Finished conversions listed under "Terminés récemment" */
export const RECENT_SIZE = 5
/** Refresh while a conversion is under way, and otherwise */
export const REFRESH_ACTIVE_MS = 5_000
export const REFRESH_IDLE_MS = 30_000
/** A failure reason longer than this, or on several lines, is folded */
export const REASON_PREVIEW_CHARS = 120

// ─── What the route answers (the parts read here) ───────────────────────────

export interface TranscodeJobReading {
  id: string
  filename: string
  /** Catalogue title of a finished conversion, found by the route from its path (ADMIN-6D) */
  title?: string
  progress?: number
  startedAt?: string
  completedAt?: string
  /** Duration of the source, in seconds */
  estimatedDuration?: number
  /** Position FFmpeg has reached in the current pass, in seconds */
  currentTime?: number
  /** FFmpeg speed (2 = twice real time), frozen time left out */
  speed?: number
}

export interface FailedJobReading {
  id: string
  filename: string
  title?: string
  failedAt: string
  reason: string
}

export interface TranscodeReading {
  stats: {
    pendingFiles: number
    activeCount?: number
    currentJob?: TranscodeJobReading | null
    isRunning: boolean
    isPaused: boolean
    pauseReason?: 'manual' | 'playback' | null
    watcherActive?: boolean
  }
  /** First 50 waiting jobs, in order */
  queue?: TranscodeJobReading[]
  /** Last 20 finished jobs, oldest first */
  completed?: TranscodeJobReading[]
  /** Definitive failures, oldest first */
  failed?: FailedJobReading[]
  watcher?: { isWatching?: boolean } | null
}

// ─── What the screen shows ──────────────────────────────────────────────────

export type TranscodeStatus = 'running' | 'paused-manual' | 'paused-playback' | 'idle'

export interface CurrentConversion {
  title: string
  /** 0 to 100, whole */
  progress: number
  /** Estimated end (ms since epoch), only while the conversion moves */
  endsAt: number | null
}

export interface QueueLine {
  id: string
  /** Place in the queue, from 1 */
  rank: number
  title: string
}

export interface FailureLine {
  id: string
  title: string
  failedAt: string
  reason: string
}

export interface RecentLine {
  id: string
  title: string
  completedAt: string
  /** Time between start and end, pauses included; null when unknown */
  elapsedMs: number | null
}

export interface TranscodeScreenState {
  status: TranscodeStatus
  current: CurrentConversion | null
  /** Films waiting, all of them (the queue list may hold fewer) */
  pendingCount: number
  queue: QueueLine[]
  failures: FailureLine[]
  recent: RecentLine[]
  /** Conversions in progress plus waiting: the counter of the admin menu */
  queueSize: number
  canStart: boolean
  canPause: boolean
  canResume: boolean
  canStop: boolean
  watcherActive: boolean
}

function nonNegative(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function wholeProgress(progress: number | undefined): number {
  // Rounded down: 99.6 % is not finished yet
  return Math.min(100, Math.floor(nonNegative(progress)))
}

/** End of the running conversion, from the position and speed FFmpeg reports */
export function estimatedEnd(job: TranscodeJobReading, now: number): number | null {
  const speed = nonNegative(job.speed)
  const duration = nonNegative(job.estimatedDuration)
  const position = nonNegative(job.currentTime)
  if (speed <= 0 || duration <= 0 || position <= 0 || position >= duration) return null
  return now + Math.round(((duration - position) / speed) * 1000)
}

function statusOf(stats: TranscodeReading['stats'], hasCurrent: boolean): TranscodeStatus {
  if (stats.isPaused) return 'paused-manual'
  if (stats.pauseReason === 'playback') return 'paused-playback'
  return hasCurrent ? 'running' : 'idle'
}

export function toTranscodeScreen(reading: TranscodeReading, now: number): TranscodeScreenState {
  const { stats } = reading
  const job = stats.currentJob ?? null
  const activeCount = Math.max(nonNegative(stats.activeCount), job ? 1 : 0)
  const status = statusOf(stats, job !== null)
  const pendingCount = Math.max(nonNegative(stats.pendingFiles), reading.queue?.length ?? 0)

  const current: CurrentConversion | null = job
    ? {
        title: titleFromFilename(job.filename),
        progress: wholeProgress(job.progress),
        endsAt: status === 'running' ? estimatedEnd(job, now) : null,
      }
    : null

  const recent = [...(reading.completed ?? [])]
    .filter((done) => typeof done.completedAt === 'string')
    .sort((a, b) => Date.parse(b.completedAt as string) - Date.parse(a.completedAt as string))
    .slice(0, RECENT_SIZE)
    .map((done): RecentLine => {
      const elapsed = done.startedAt ? Date.parse(done.completedAt as string) - Date.parse(done.startedAt) : NaN
      return {
        id: done.id,
        title: done.title?.trim() || titleFromFilename(done.filename),
        completedAt: done.completedAt as string,
        elapsedMs: Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null,
      }
    })

  return {
    status,
    current,
    pendingCount,
    queue: (reading.queue ?? []).map((waiting, index) => ({
      id: waiting.id,
      rank: index + 1,
      title: titleFromFilename(waiting.filename),
    })),
    // Most recent failure first
    failures: [...(reading.failed ?? [])].reverse().map((failure) => ({
      id: failure.id,
      title: failure.title?.trim() || titleFromFilename(failure.filename),
      failedAt: failure.failedAt,
      reason: failure.reason,
    })),
    recent,
    queueSize: activeCount + pendingCount,
    canStart: !stats.isRunning && !stats.isPaused && pendingCount > 0,
    canPause: !stats.isPaused && (job !== null || status === 'paused-playback'),
    canResume: stats.isPaused,
    canStop: job !== null,
    watcherActive: reading.watcher?.isWatching ?? stats.watcherActive ?? false,
  }
}

/** Refresh often while a conversion exists (it moves or may resume any moment) */
export function refreshDelay(screen: TranscodeScreenState | null): number {
  return screen?.current ? REFRESH_ACTIVE_MS : REFRESH_IDLE_MS
}

// ─── Wording ────────────────────────────────────────────────────────────────

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function transcodeHeadline(status: TranscodeStatus): string {
  switch (status) {
    case 'running': return 'Une conversion en cours.'
    case 'paused-manual': return 'Conversion en pause.'
    case 'paused-playback': return "En pause\u00a0: quelqu'un regarde un film."
    case 'idle': return 'Aucune conversion en cours.'
  }
}

function waitingClause(pending: number): string {
  if (pending <= 0) return "aucun film n'attend son tour"
  if (pending === 1) return 'un film attend son tour'
  return `${numberInWords(pending)} films attendent leur tour`
}

function failureClause(failures: number): string {
  if (failures <= 0) return 'aucun échec'
  return `${numberInWords(failures)} ${failures === 1 ? 'échec' : 'échecs'}`
}

/** Grey sentence after the title: films waiting, failures */
export function transcodeSummary(pending: number, failures: number): string {
  return `${capitalize(waitingClause(pending))}, ${failureClause(failures)}.`
}

/** "42 %" (narrow no-break space, as on the dashboard) */
export function progressLabel(progress: number): string {
  return `${progress} %`
}

interface DateParts {
  day: string
  month: string
  year: string
  hour: number
  minute: string
}

function dateParts(time: number, timeZone?: string): DateParts {
  const parts = new Intl.DateTimeFormat(FRENCH, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(new Date(time))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  return { day: part('day'), month: part('month'), year: part('year'), hour: Number(part('hour')), minute: part('minute') }
}

function clock(parts: DateParts): string {
  return `${parts.hour} h ${parts.minute}`
}

function sameDay(a: DateParts, b: DateParts): boolean {
  return a.day === b.day && a.month === b.month && a.year === b.year
}

/** "4 décembre, 7 h 17"; empty for an unreadable date */
export function formatDateTime(iso: string, timeZone?: string): string {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return ''
  const parts = dateParts(time, timeZone)
  return `${parts.day} ${parts.month}, ${clock(parts)}`
}

/** "fin vers 7 h 17", "fin vers demain, 3 h 10", "fin vers le 9 décembre, 3 h 10" */
export function endLabel(endsAt: number, now: number, timeZone?: string): string {
  const end = dateParts(endsAt, timeZone)
  if (sameDay(end, dateParts(now, timeZone))) return `fin vers ${clock(end)}`
  if (sameDay(end, dateParts(now + DAY_MS, timeZone))) return `fin vers demain, ${clock(end)}`
  return `fin vers le ${end.day} ${end.month}, ${clock(end)}`
}

/** "42 %, fin vers 7 h 17", or "42 %" when no end is known */
export function currentProgressLabel(current: CurrentConversion, now: number, timeZone?: string): string {
  const percent = progressLabel(current.progress)
  return current.endsAt === null ? percent : `${percent}, ${endLabel(current.endsAt, now, timeZone)}`
}

/** "en 4 h 25", "en 52 min", "en moins d'une minute" */
export function elapsedLabel(elapsedMs: number): string {
  const minutes = Math.round(elapsedMs / MINUTE_MS)
  if (minutes < 1) return "en moins d'une minute"
  if (minutes < 60) return `en ${minutes} min`
  const hours = Math.floor(minutes / 60)
  return `en ${hours} h ${String(minutes % 60).padStart(2, '0')}`
}

/** "4 décembre, 7 h 17, en 4 h 25" */
export function recentDetail(line: RecentLine, timeZone?: string): string {
  const when = formatDateTime(line.completedAt, timeZone)
  if (line.elapsedMs === null) return when
  return when ? `${when}, ${elapsedLabel(line.elapsedMs)}` : capitalize(elapsedLabel(line.elapsedMs))
}

// ─── Queue preview ──────────────────────────────────────────────────────────

export interface QueuePreview {
  lines: QueueLine[]
  /** "6 films affichés sur 12.", when some films are not listed */
  shownLabel: string | null
  /** "Afficher les 6 autres", when the list holds more than what is shown */
  moreLabel: string | null
}

export function queuePreview(queue: QueueLine[], pendingCount: number, expanded: boolean): QueuePreview {
  const lines = expanded ? queue : queue.slice(0, QUEUE_PREVIEW_SIZE)
  const hidden = queue.length - lines.length
  const total = Math.max(pendingCount, queue.length)
  return {
    lines,
    shownLabel: lines.length < total
      ? `${countLabel(lines.length, 'film affiché', 'films affichés')} sur ${formatCount(total)}.`
      : null,
    moreLabel: hidden <= 0 ? null : hidden === 1 ? "Afficher l'autre" : `Afficher les ${hidden} autres`,
  }
}

// ─── Failure reasons ────────────────────────────────────────────────────────

/** A reason worth folding: long or on several lines */
export function isLongReason(reason: string): boolean {
  return reason.length > REASON_PREVIEW_CHARS || reason.trim().includes('\n')
}

/** First line of a reason, cut to the preview length */
export function shortReason(reason: string): string {
  const firstLine = reason.trim().split(/\r?\n/)[0] ?? ''
  if (firstLine.length <= REASON_PREVIEW_CHARS) return firstLine
  return `${firstLine.slice(0, REASON_PREVIEW_CHARS - 1).trimEnd()}…`
}

// ─── Action messages ────────────────────────────────────────────────────────

/** "Aucun nouveau film à convertir", "1 film ajouté à la file", "3 films ajoutés à la file" */
export function scanMessage(count: number): string {
  if (count <= 0) return 'Aucun nouveau film à convertir'
  return `${countLabel(count, 'film ajouté', 'films ajoutés')} à la file`
}

/** "Aucune conversion incomplète", "2 conversions incomplètes supprimées" */
export function cleanupMessage(cleaned: number): string {
  if (cleaned <= 0) return 'Aucune conversion incomplète'
  return countLabel(cleaned, 'conversion incomplète supprimée', 'conversions incomplètes supprimées')
}
