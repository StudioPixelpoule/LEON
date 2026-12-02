/**
 * What the player does when a playlist or a segment fails to load.
 *
 * Every media is fully transcoded before it is offered, so a failure is one
 * of two things:
 * - permanent: the server answered and refuses (file not there, request
 *   rejected, session expired). Asking again will not help: one more try,
 *   then stop with a clear message.
 * - transient: no answer, an answer too slow, or a gateway error while LEON
 *   restarts. It will pass: keep trying for about a minute, at growing
 *   intervals, before giving up.
 *
 * Pure functions only: no timer, no clock, no browser API. The player feeds
 * them and applies the decision.
 */

/** How a load failed, independent of the player library. */
export type LoadFailure =
  /** The server answered with this HTTP status. */
  | { kind: 'http'; status: number }
  /** Nothing came back in time. */
  | { kind: 'timeout' }
  /** The request never reached the server (network down, server stopped). */
  | { kind: 'no-response' }
  /** An answer came back but cannot be used (broken playlist, unusable content). */
  | { kind: 'unreadable' }

/** Why the player stops trying. */
export type GiveUpReason = 'unavailable' | 'session-expired' | 'connection-lost'

export type RetryDecision =
  | { retry: true; delayMs: number }
  | { retry: false; reason: GiveUpReason }

export interface RetryInput {
  failure: LoadFailure
  /**
   * Failures of the same nature (permanent or transient) since the last
   * successful load, this one included (1 for the first).
   */
  attempt: number
  /** Time since the first failure of this run of failures, in milliseconds. */
  elapsedMs: number
}

/** Permanent failures: two tries in all (the first one, then one more). */
export const PERMANENT_MAX_ATTEMPTS = 2
/** Wait before the single retry of a permanent failure. */
export const PERMANENT_RETRY_DELAY_MS = 1000

/** Waits between tries of a transient failure. The last value repeats. */
export const TRANSIENT_RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 3000, 5000, 8000, 10000]
/** No retry is scheduled past this point, counted from the first failure. */
export const TRANSIENT_RETRY_BUDGET_MS = 60000

/** Messages shown to the viewer when the player stops. */
export const PLAYBACK_ERROR_MESSAGES: Readonly<Record<GiveUpReason, string>> = {
  unavailable: 'Cette vidéo ne peut pas être lue pour l\'instant.',
  'session-expired': 'Votre session a expiré. Rechargez la page.',
  'connection-lost': 'La connexion a été interrompue. Vérifiez votre réseau, puis réessayez.',
}

/** Request timeout, too many requests, and every server-side error: they pass. */
function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

/** True when the failure is expected to pass by itself. */
export function isTransientFailure(failure: LoadFailure): boolean {
  switch (failure.kind) {
    case 'timeout':
    case 'no-response':
      return true
    case 'http':
      return isTransientStatus(failure.status)
    case 'unreadable':
      return false
  }
}

/** The reason given to the viewer if the player stops on this failure. */
export function giveUpReason(failure: LoadFailure): GiveUpReason {
  if (isTransientFailure(failure)) return 'connection-lost'
  if (failure.kind === 'http' && failure.status === 401) return 'session-expired'
  return 'unavailable'
}

/**
 * Decide whether to try again after a failed load, and after how long.
 */
export function decideRetry({ failure, attempt, elapsedMs }: RetryInput): RetryDecision {
  const stop: RetryDecision = { retry: false, reason: giveUpReason(failure) }

  if (!isTransientFailure(failure)) {
    return attempt < PERMANENT_MAX_ATTEMPTS
      ? { retry: true, delayMs: PERMANENT_RETRY_DELAY_MS }
      : stop
  }

  const step = Math.min(Math.max(attempt, 1), TRANSIENT_RETRY_DELAYS_MS.length) - 1
  const delayMs = TRANSIENT_RETRY_DELAYS_MS[step]
  return elapsedMs + delayMs <= TRANSIENT_RETRY_BUDGET_MS
    ? { retry: true, delayMs }
    : stop
}

/** HLS.js error details raised when a request got no complete answer in time. */
const TIMEOUT_DETAILS: readonly string[] = [
  'manifestLoadTimeOut',
  'levelLoadTimeOut',
  'audioTrackLoadTimeOut',
  'subtitleTrackLoadTimeOut',
  'fragLoadTimeOut',
  'keyLoadTimeOut',
]

/** HLS.js error details raised when a request failed (HTTP error or no answer). */
const LOAD_ERROR_DETAILS: readonly string[] = [
  'manifestLoadError',
  'levelLoadError',
  'audioTrackLoadError',
  'subtitleTrackLoadError',
  'fragLoadError',
  'keyLoadError',
]

/**
 * Translate an HLS.js network error into a LoadFailure.
 * `details` is the error's `details` field, `responseCode` its `response.code`
 * (0 or absent when the request never got an answer).
 */
export function describeHlsLoadFailure(details: string, responseCode: number | undefined): LoadFailure {
  if (TIMEOUT_DETAILS.indexOf(details) !== -1) return { kind: 'timeout' }
  if (LOAD_ERROR_DETAILS.indexOf(details) !== -1) {
    return responseCode !== undefined && responseCode > 0
      ? { kind: 'http', status: responseCode }
      : { kind: 'no-response' }
  }
  return { kind: 'unreadable' }
}

/**
 * The reason given to the viewer for an error raised by the video element
 * itself (MediaError.code): 2 is a network failure, the others mean the
 * video cannot be played.
 */
export function mediaElementErrorReason(mediaErrorCode: number): GiveUpReason {
  return mediaErrorCode === 2 ? 'connection-lost' : 'unavailable'
}
