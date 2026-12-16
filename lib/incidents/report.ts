/**
 * Browser side of ALERTES-1: tell LEON that a member saw an error message.
 *
 *   import { reportIncident } from '@/lib/incidents/report'
 *   reportIncident({ kind: 'playback_start', mediaId, detail: 'manifestLoadError 404' })
 *
 * Wired to the player and the pages in ALERTES-2; nothing calls it yet.
 *
 * - Fire and forget: it returns at once, never throws, never shows anything,
 *   never sends the member to the login page (plain fetch, not sessionFetch:
 *   a report must never change what the member sees).
 * - keepalive: the report leaves even when the page closes right after.
 * - The same report (kind and title) is sent once per REPEAT_MS from one
 *   page: the server applies its own limits anyway.
 *
 * No server dependency.
 */

import { cleanDetail, isCatalogueId, type IncidentKind } from './kinds'

export const INCIDENTS_URL = '/api/incidents'
/** The same kind and title are reported once a minute from one page. */
export const REPEAT_MS = 60_000

export interface IncidentReport {
  kind: IncidentKind
  /** The film concerned (media.id) */
  mediaId?: string | null
  /** The episode concerned (episodes.id) */
  episodeId?: string | null
  /** A short technical detail, cut at 300 characters */
  detail?: string | null
}

type Fetch = (input: string, init: RequestInit) => Promise<unknown>

const lastSent = new Map<string, number>()

/** Test helper. */
export function resetIncidentReports(): void {
  lastSent.clear()
}

/** The body sent: the kind, a valid title id at most, the cleaned detail. */
export function reportBody(report: IncidentReport): string {
  const body: Record<string, string> = { kind: report.kind }
  if (isCatalogueId(report.mediaId)) body.mediaId = report.mediaId
  else if (isCatalogueId(report.episodeId)) body.episodeId = report.episodeId
  const detail = cleanDetail(report.detail ?? null)
  if (detail) body.detail = detail
  return JSON.stringify(body)
}

/**
 * Report one incident. Returns true when a report left (for the tests),
 * false when it was a repetition or could not be sent.
 */
export function reportIncident(
  report: IncidentReport,
  options: { fetch?: Fetch; now?: number } = {},
): boolean {
  try {
    const send: Fetch | undefined = options.fetch
      ?? (typeof fetch === 'function' ? (input, init) => fetch(input, init) : undefined)
    if (!send) return false

    const now = options.now ?? Date.now()
    const key = `${report.kind}|${report.mediaId ?? ''}|${report.episodeId ?? ''}`
    const last = lastSent.get(key)
    if (last !== undefined && now - last < REPEAT_MS) return false
    lastSent.set(key, now)

    const pending = send(INCIDENTS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: reportBody(report),
      credentials: 'same-origin',
      keepalive: true,
      cache: 'no-store',
    })
    // A failed report is lost: nothing to show, nothing to retry
    Promise.resolve(pending).catch(() => undefined)
    return true
  } catch {
    return false
  }
}
