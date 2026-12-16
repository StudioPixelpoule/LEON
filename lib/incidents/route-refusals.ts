/**
 * Refusals of the playback routes, noted by the server itself (ALERTES-1):
 * when a route that serves a video (playlists, segments, audio tracks,
 * subtitles, track list) refuses or fails for a title of the catalogue, with
 * a member signed in, an incident is noted, without waiting.
 *
 * This is how the files whose name holds two dots (« Bobby Kennedy ») would
 * have been known at once: every playback route refused their path.
 *
 * Wraps a route handler and looks at its answer only:
 * - noted: 400, 404, 415 and 500, the definitive refusals and failures;
 * - not noted: 401 and 403 (no member, or the session expired: the
 *   member is sent to sign in), 503 (passing, the player tries again),
 *   any success or redirection;
 * - a path that is no title of the catalogue is no incident.
 *
 * The member is read again only for a refusal, from the verification cache
 * of lib/auth-cache.ts. Repetitions (a missing segment asked once a second)
 * stop in memory in lib/incidents/record.ts before any database read.
 */

import type { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/api-auth'
import type { IncidentKind } from './kinds'
import { noteIncident, type IncidentInput } from './record'

/** The statuses that are an incident. */
const NOTED_STATUSES = new Set([400, 404, 415, 500])

export interface RefusalContext {
  /** The problem a refusal of this request means; null to note nothing */
  kind: IncidentKind
  /** Short words for the detail: « /api/hls, liste de lecture » */
  what: string
}

type Handler = (request: NextRequest) => Promise<NextResponse> | NextResponse
type Classifier = (request: NextRequest) => RefusalContext | null
type Note = (input: IncidentInput) => void

/** The error message of a JSON answer, when it has one. */
async function answerMessage(response: NextResponse): Promise<string | null> {
  try {
    const body: unknown = await response.clone().json()
    if (body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string') {
      return (body as { error: string }).error
    }
  } catch {
    // Not JSON (or already read): the status alone is the detail
  }
  return null
}

/**
 * Note the refusal behind this answer, when it is one. Never throws, never
 * changes the answer.
 */
export async function noteRefusal(
  request: NextRequest,
  response: NextResponse,
  classify: Classifier,
  note: Note = noteIncident,
): Promise<void> {
  try {
    if (!NOTED_STATUSES.has(response.status)) return
    const path = request.nextUrl.searchParams.get('path')
    if (!path) return
    const context = classify(request)
    if (!context) return

    const auth = await requireAuth(request, { allowPlaybackGrace: true })
    if (!auth.user) return

    const message = await answerMessage(response)
    note({
      kind: context.kind,
      source: 'server',
      userId: auth.user.id,
      title: { path },
      detail: `${context.what} : ${response.status}${message ? ` « ${message} »` : ''}`,
      catalogueOnly: true,
    })
  } catch (error) {
    console.error(`[INCIDENT] refusal not noted: ${error instanceof Error ? error.name : 'unknown'}`)
  }
}

/** The handler, with its refusals noted. Same answers, nothing awaited. */
export function withRefusalIncidents(classify: Classifier, handler: Handler, note: Note = noteIncident): Handler {
  return async (request) => {
    const response = await handler(request)
    void noteRefusal(request, response, classify, note)
    return response
  }
}
