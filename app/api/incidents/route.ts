/**
 * API Route: an error message seen by a member, reported by the browser
 * POST /api/incidents   { kind, mediaId?, episodeId?, detail? }
 *
 * ALERTES-1. Called by lib/incidents/report.ts (wired to the player and the
 * pages in ALERTES-2). Noted by lib/incidents/record.ts, which also decides
 * on the email to Lionel.
 *
 * - Signed-in members only (401 otherwise). Playback grace: a report from a
 *   player whose session just expired still counts.
 * - The content is checked: a kind of the closed list, at most one title id
 *   (a UUID of a film or of an episode), a detail cut at 300 characters, a
 *   body of 2 KB at most. Anything else: 400, empty.
 * - At most REPORTS_PER_WINDOW reports per member in ten minutes; above, the
 *   reports are dropped without a word.
 * - Every accepted report is answered 204, empty: whether it was noted, was a
 *   repetition, or this server is not the NAS, the answer says nothing.
 *   The noting is not awaited.
 */

import { NextRequest, NextResponse } from 'next/server'
import { authErrorResponse, requireAuth } from '@/lib/api-auth'
import { allowAttempt } from '@/lib/rate-limit'
import { parseReport } from '@/lib/incidents/report-body'
import { noteIncident } from '@/lib/incidents/record'

export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 2048
const REPORTS_PER_WINDOW = 20
const WINDOW_MS = 10 * 60_000

function empty(status: number): NextResponse {
  return new NextResponse(null, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request, { allowPlaybackGrace: true })
  if (!auth.user) {
    return authErrorResponse(auth.error || 'Non authentifié', auth.status ?? 401)
  }

  let raw: string
  try {
    raw = await request.text()
  } catch {
    return empty(400)
  }
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) return empty(400)

  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return empty(400)
  }

  const report = parseReport(body)
  if (!report) return empty(400)

  if (!allowAttempt(`incident-report:${auth.user.id}`, REPORTS_PER_WINDOW, WINDOW_MS)) {
    return empty(204)
  }

  noteIncident({
    kind: report.kind,
    source: 'browser',
    userId: auth.user.id,
    title: report.title,
    detail: report.detail,
  })
  return empty(204)
}
