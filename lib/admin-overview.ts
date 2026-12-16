/**
 * Admin dashboard (ADMIN-2): every figure of the screen, computed from the raw
 * readings of GET /api/admin/overview. Pure: no database, no file system, no
 * clock (the caller passes `now`), so each rule below is tested on its own.
 *
 * Rules:
 * - test accounts (address starting with `e2e-`) count nowhere;
 * - a playback is "now" when its position moved less than 5 minutes ago,
 *   the definition of the former /api/stats/watching (removed by ADMIN-6A);
 * - the signal colour is kept for pending film requests, failed conversions,
 *   a volume used at 90 % or more, a series cleanup that a safety guard
 *   blocked or that left series aside (PROTECTION-SÉRIES), and each group of
 *   error messages seen by members and not settled yet (ALERTES-3): each
 *   group counts as one thing in the title-sentence.
 *
 * A source that could not be read arrives as null and its figures stay null:
 * the screen says so instead of showing a wrong zero.
 */

import { computeIncidents, type IncidentReading, type OverviewIncidents } from '@/lib/admin-incidents'

/** Same window as the former /api/stats/watching (ACTIVE_THRESHOLD_MS) */
export const ACTIVE_PLAYBACK_WINDOW_MS = 5 * 60 * 1000

/** Volume use from which the dashboard asks for attention */
export const VOLUME_ALERT_RATIO = 0.9

/** Address prefix of the end-to-end test accounts */
export const TEST_ACCOUNT_PREFIX = 'e2e-'

// ─── Raw readings (what the route reads) ────────────────────────────────────

export interface CatalogReading {
  /** Films shown in the catalogue (converted) */
  films: number
  /** Series with at least one converted episode */
  series: number
  /** Converted episodes */
  episodes: number
  /** Films and episodes in the database that are not converted yet */
  pendingConversion: number
}

export interface AccountReading {
  id: string
  email: string | null
}

export interface PositionReading {
  userId: string | null
  /** ISO date of the last position update */
  updatedAt: string
}

export interface VolumeReading {
  totalBytes: number
  /** Free blocks, reserved ones included */
  freeBytes: number
  /** Free blocks an ordinary process can use */
  availableBytes: number
}

export interface TranscodeReading {
  activeCount: number
  pendingCount: number
  failedCount: number
  current: { filename: string; progress: number } | null
}

export interface RequestReading {
  userId: string | null
}

/** Last report of the series safety guards (lib/series-safety.ts), null when all is well */
export interface SeriesSafetyReading {
  /** French sentence of the guard that blocked, null when nothing was blocked */
  refusal: string | null
  /** Titles of the series the cleanup left alone */
  ignoredTitles: string[]
}

export interface OverviewSources {
  catalog: CatalogReading | null
  accounts: AccountReading[] | null
  recentPositions: PositionReading[] | null
  volume: VolumeReading | null
  transcode: TranscodeReading | null
  pendingRequests: RequestReading[] | null
  seriesSafety: SeriesSafetyReading | null
  /** Incidents not settled yet (ALERTES-3), null when the table could not be read */
  incidents?: { rows: IncidentReading[]; complete: boolean } | null
  build: { version: string; startedAt: string }
}

// ─── Computed overview (what the route answers) ─────────────────────────────

export interface OverviewVolume {
  totalBytes: number
  usedBytes: number
  availableBytes: number
  /** Share of the usable space in use, as `df` computes it (0 to 1) */
  usedRatio: number
}

export interface OverviewWatching {
  /** Distinct people whose playback moved in the last 5 minutes */
  activeViewers: number
  /** People with an account */
  accounts: number
}

export interface OverviewTranscode {
  active: number
  pending: number
  failed: number
  /** In progress plus waiting (counter of the navigation) */
  queueSize: number
  current: { title: string; progress: number } | null
}

export type FollowUp =
  | { kind: 'pending-requests'; tone: 'signal'; count: number }
  | { kind: 'failed-conversions'; tone: 'signal'; count: number }
  | { kind: 'volume-full'; tone: 'signal'; usedRatio: number }
  | { kind: 'series-cleanup-refused'; tone: 'signal'; message: string }
  | { kind: 'series-cleanup-ignored'; tone: 'signal'; titles: string[] }
  | { kind: 'conversion-running'; tone: 'neutral'; title: string; progress: number }

export interface AdminOverview {
  generatedAt: string
  catalog: CatalogReading | null
  volume: OverviewVolume | null
  watching: OverviewWatching | null
  transcode: OverviewTranscode | null
  /** "À suivre" list, signal lines first */
  followUps: FollowUp[]
  /** Error messages seen by members, not settled yet (ALERTES-3); null when unreadable */
  incidents: OverviewIncidents | null
  /** Lines that ask for attention: signal follow-ups and groups of incidents */
  attentionCount: number
  build: { version: string; startedAt: string }
}

// ─── Rules ──────────────────────────────────────────────────────────────────

export function isTestAccount(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.trim().toLowerCase().startsWith(TEST_ACCOUNT_PREFIX)
}

/** Ids of the test accounts, to leave their activity out */
function testAccountIds(accounts: AccountReading[] | null): Set<string> {
  return new Set((accounts ?? []).filter((account) => isTestAccount(account.email)).map((account) => account.id))
}

export function countAccounts(accounts: AccountReading[]): number {
  return accounts.filter((account) => !isTestAccount(account.email)).length
}

/** Distinct people (test accounts excluded) whose position moved within the window */
export function countActiveViewers(positions: PositionReading[], excluded: Set<string>, now: number): number {
  const viewers = new Set<string>()
  for (const position of positions) {
    if (!position.userId || excluded.has(position.userId)) continue
    const updatedAt = Date.parse(position.updatedAt)
    if (Number.isNaN(updatedAt)) continue
    const age = now - updatedAt
    if (age >= 0 && age < ACTIVE_PLAYBACK_WINDOW_MS) viewers.add(position.userId)
  }
  return viewers.size
}

export function computeVolume(reading: VolumeReading): OverviewVolume | null {
  const { totalBytes, freeBytes, availableBytes } = reading
  if (!(totalBytes > 0) || freeBytes < 0 || availableBytes < 0 || freeBytes > totalBytes) return null
  const usedBytes = totalBytes - freeBytes
  const usable = usedBytes + availableBytes
  return {
    totalBytes,
    usedBytes,
    availableBytes,
    usedRatio: usable > 0 ? usedBytes / usable : 0,
  }
}

/** Film title shown for a conversion: the file name without its extension */
export function titleFromFilename(filename: string): string {
  const base = filename.split('/').pop() ?? filename
  const withoutExtension = base.replace(/\.[a-z0-9]{2,4}$/i, '')
  return withoutExtension.trim() || base
}

function clampProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0
  return Math.min(100, Math.max(0, Math.round(progress)))
}

export function computeTranscode(reading: TranscodeReading): OverviewTranscode {
  const active = Math.max(0, reading.activeCount)
  const pending = Math.max(0, reading.pendingCount)
  return {
    active,
    pending,
    failed: Math.max(0, reading.failedCount),
    queueSize: active + pending,
    current: active > 0 && reading.current
      ? { title: titleFromFilename(reading.current.filename), progress: clampProgress(reading.current.progress) }
      : null,
  }
}

export function buildFollowUps(input: {
  pendingRequests: number
  transcode: OverviewTranscode | null
  volume: OverviewVolume | null
  seriesSafety?: SeriesSafetyReading | null
}): FollowUp[] {
  const followUps: FollowUp[] = []
  if (input.seriesSafety?.refusal) {
    followUps.push({ kind: 'series-cleanup-refused', tone: 'signal', message: input.seriesSafety.refusal })
  } else if (input.seriesSafety && input.seriesSafety.ignoredTitles.length > 0) {
    followUps.push({ kind: 'series-cleanup-ignored', tone: 'signal', titles: input.seriesSafety.ignoredTitles })
  }
  if (input.pendingRequests > 0) {
    followUps.push({ kind: 'pending-requests', tone: 'signal', count: input.pendingRequests })
  }
  if (input.transcode && input.transcode.failed > 0) {
    followUps.push({ kind: 'failed-conversions', tone: 'signal', count: input.transcode.failed })
  }
  if (input.volume && input.volume.usedRatio >= VOLUME_ALERT_RATIO) {
    followUps.push({ kind: 'volume-full', tone: 'signal', usedRatio: input.volume.usedRatio })
  }
  if (input.transcode?.current) {
    followUps.push({
      kind: 'conversion-running',
      tone: 'neutral',
      title: input.transcode.current.title,
      progress: input.transcode.current.progress,
    })
  }
  return followUps
}

export function computeOverview(sources: OverviewSources, now: number): AdminOverview {
  const excluded = testAccountIds(sources.accounts)

  const watching: OverviewWatching | null = sources.accounts && sources.recentPositions
    ? {
        activeViewers: countActiveViewers(sources.recentPositions, excluded, now),
        accounts: countAccounts(sources.accounts),
      }
    : null

  const volume = sources.volume ? computeVolume(sources.volume) : null
  const transcode = sources.transcode ? computeTranscode(sources.transcode) : null
  const pendingRequests = (sources.pendingRequests ?? [])
    .filter((request) => !request.userId || !excluded.has(request.userId))
    .length

  const followUps = buildFollowUps({ pendingRequests, transcode, volume, seriesSafety: sources.seriesSafety })
  const incidents = sources.incidents ? computeIncidents(sources.incidents) : null

  return {
    generatedAt: new Date(now).toISOString(),
    catalog: sources.catalog,
    volume,
    watching,
    transcode,
    followUps,
    incidents,
    attentionCount: followUps.filter((followUp) => followUp.tone === 'signal').length + (incidents?.groups.length ?? 0),
    build: sources.build,
  }
}
