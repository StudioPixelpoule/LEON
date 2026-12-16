/**
 * What the player reports when it shows an error message (ALERTES-2): the
 * kind of problem and a short detail with the real cause, which the member
 * never sees (the message on screen stays the same).
 *
 * Pure module: the player hooks describe what happened, these functions
 * decide the incident. null means « shown, but not reported »:
 * - an expired session (the member is sent to sign in);
 * - a load stopped by the browser at the member's request (MediaError 1).
 */

import type { GiveUpReason } from '@/lib/playback-retry'
import type { IncidentKind } from './kinds'
import type { IncidentReport } from './report'

export interface PlayerIncident {
  kind: IncidentKind
  detail: string
}

/** MediaError.MEDIA_ERR_ABORTED: the browser stopped the load on request. */
const MEDIA_ERR_ABORTED = 1

/** The title the player plays, as the report names it. */
export function playerTitle(
  mediaId: string | undefined,
  mediaType: 'movie' | 'episode',
): Pick<IncidentReport, 'mediaId' | 'episodeId'> {
  if (!mediaId) return {}
  return mediaType === 'episode' ? { episodeId: mediaId } : { mediaId }
}

/** Never started, or stopped on the way: what an end of playback is. */
function playbackKind(played: boolean): IncidentKind {
  return played ? 'playback_stopped' : 'playback_start'
}

/** « frag:main » → « segment vidéo »: the request, in words. */
export function describeChannel(channel: string): string {
  switch (channel) {
    case 'frag:main': return 'segment vidéo'
    case 'frag:audio': return 'segment audio'
    case 'frag:subtitle': return 'segment de sous-titres'
    case 'playlist:manifest': return 'liste de lecture principale'
    case 'playlist:level': return 'liste de lecture vidéo'
    case 'playlist:audioTrack': return 'liste de lecture audio'
    case 'playlist:subtitleTrack': return 'liste de lecture des sous-titres'
    default: return channel
  }
}

export interface LoadFailureInput {
  /** Why the player stopped (lib/playback-retry.ts) */
  reason: GiveUpReason
  /** True once this video has shown a frame */
  played: boolean
  /** HLS.js error details: fragLoadError, manifestLoadTimeOut… */
  details: string
  /** HTTP status of the last answer, null when none came */
  status: number | null
  /** channelOf() of useVideoCore: frag:main, playlist:manifest… */
  channel: string
  /** Tries made before stopping */
  attempts: number
}

/**
 * A load the player gave up on. A segment that the server says is not there
 * (404) is a missing segment; anything else ends the playback.
 */
export function loadFailureIncident(input: LoadFailureInput): PlayerIncident | null {
  if (input.reason === 'session-expired') return null
  const answer = input.status === null ? 'sans réponse' : `réponse ${input.status}`
  const detail = `${input.details}, ${answer}, ${describeChannel(input.channel)}, ${input.attempts} essai${input.attempts > 1 ? 's' : ''}`
  if (input.channel.startsWith('frag:') && input.status === 404) {
    return { kind: 'segment_missing', detail }
  }
  return { kind: playbackKind(input.played), detail }
}

/** Decoding or internal errors the player could not recover from. */
export function decodeFailureIncident(input: {
  played: boolean
  type: string
  details: string
  recoveries: number
}): PlayerIncident {
  return {
    kind: playbackKind(input.played),
    detail: `${input.type} ${input.details}, abandon après ${input.recoveries} reprises`,
  }
}

/** An error of the video element itself (MediaError). */
export function mediaElementIncident(input: {
  played: boolean
  code: number
  message?: string | null
}): PlayerIncident | null {
  if (input.code === MEDIA_ERR_ABORTED) return null
  const message = input.message ? `: ${input.message}` : ''
  return { kind: playbackKind(input.played), detail: `MediaError ${input.code}${message}` }
}

/** Neither HLS.js nor the browser itself can play HLS. */
export function unsupportedFormatIncident(userAgent: string | null): PlayerIncident {
  const browser = userAgent ? ` (${userAgent})` : ''
  return { kind: 'playback_start', detail: `HLS non pris en charge par ce navigateur${browser}` }
}

/** HTTP status that means an expired session: the member is sent to sign in. */
export function isSessionRefusal(status: number | null | undefined): boolean {
  return status === 401
}
