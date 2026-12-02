/**
 * Player retry decision: permanent failures stop fast, transient ones are
 * given about a minute.
 */

import { describe, it, expect } from 'vitest'
import {
  PERMANENT_RETRY_DELAY_MS,
  PLAYBACK_ERROR_MESSAGES,
  TRANSIENT_RETRY_BUDGET_MS,
  TRANSIENT_RETRY_DELAYS_MS,
  decideRetry,
  describeHlsLoadFailure,
  giveUpReason,
  isTransientFailure,
  mediaElementErrorReason,
  type LoadFailure,
  type RetryDecision,
} from '@/lib/playback-retry'

const http = (status: number): LoadFailure => ({ kind: 'http', status })
const TIMEOUT: LoadFailure = { kind: 'timeout' }
const NO_RESPONSE: LoadFailure = { kind: 'no-response' }
const UNREADABLE: LoadFailure = { kind: 'unreadable' }

/**
 * Replay a failure that never goes away, each try failing `failAfterMs` after
 * it starts. Returns the waits that were decided and the final decision.
 */
function replay(failure: LoadFailure, failAfterMs = 0): { delays: number[]; elapsedMs: number; last: RetryDecision } {
  const delays: number[] = []
  let elapsedMs = 0
  for (let attempt = 1; attempt < 1000; attempt++) {
    const decision = decideRetry({ failure, attempt, elapsedMs })
    if (!decision.retry) return { delays, elapsedMs, last: decision }
    delays.push(decision.delayMs)
    elapsedMs += decision.delayMs + failAfterMs
  }
  throw new Error('The player never gave up')
}

describe('permanent failures', () => {
  it.each([
    [404, 'unavailable'],
    [400, 'unavailable'],
    [403, 'unavailable'],
    [410, 'unavailable'],
    [401, 'session-expired'],
  ] as const)('HTTP %i: one more try, then stops (%s)', (status, reason) => {
    expect(isTransientFailure(http(status))).toBe(false)
    expect(decideRetry({ failure: http(status), attempt: 1, elapsedMs: 0 }))
      .toEqual({ retry: true, delayMs: PERMANENT_RETRY_DELAY_MS })
    expect(decideRetry({ failure: http(status), attempt: 2, elapsedMs: PERMANENT_RETRY_DELAY_MS }))
      .toEqual({ retry: false, reason })
  })

  it('never makes more than two tries, whatever the count it is given', () => {
    expect(replay(http(404)).delays).toEqual([PERMANENT_RETRY_DELAY_MS])
    expect(decideRetry({ failure: http(404), attempt: 7, elapsedMs: 0 })).toEqual({ retry: false, reason: 'unavailable' })
  })

  it('treats an unusable answer as permanent', () => {
    expect(isTransientFailure(UNREADABLE)).toBe(false)
    expect(replay(UNREADABLE)).toMatchObject({ delays: [PERMANENT_RETRY_DELAY_MS], last: { retry: false, reason: 'unavailable' } })
  })
})

describe('transient failures', () => {
  it.each([
    ['HTTP 502', http(502)],
    ['HTTP 503', http(503)],
    ['HTTP 504', http(504)],
    ['HTTP 500', http(500)],
    ['HTTP 408', http(408)],
    ['HTTP 429', http(429)],
    ['timeout', TIMEOUT],
    ['no response', NO_RESPONSE],
  ])('%s: tries again, at growing intervals', (_label, failure) => {
    expect(isTransientFailure(failure)).toBe(true)
    expect(giveUpReason(failure)).toBe('connection-lost')
    expect(decideRetry({ failure, attempt: 1, elapsedMs: 0 })).toEqual({ retry: true, delayMs: 1000 })
    expect(decideRetry({ failure, attempt: 2, elapsedMs: 1000 })).toEqual({ retry: true, delayMs: 2000 })
    expect(decideRetry({ failure, attempt: 3, elapsedMs: 3000 })).toEqual({ retry: true, delayMs: 3000 })
  })

  it('keeps trying for about a minute when the server answers at once, then gives up', () => {
    const { delays, elapsedMs, last } = replay(http(502))

    expect(delays).toEqual([1000, 2000, 3000, 5000, 8000, 10000, 10000, 10000, 10000])
    expect(elapsedMs).toBe(59000)
    expect(last).toEqual({ retry: false, reason: 'connection-lost' })
  })

  it('is still trying after a 30 second restart and after a 10 second network cut', () => {
    const { delays } = replay(NO_RESPONSE)
    // Moments at which a new try starts, counted from the first failure
    const tries = delays.map((_, index) => delays.slice(0, index + 1).reduce((sum, delay) => sum + delay, 0))

    expect(tries.some(at => at > 10000 && at <= 20000)).toBe(true)
    expect(tries.some(at => at > 30000 && at <= 40000)).toBe(true)
  })

  it('starts no try past the budget when every try waits 15 seconds before timing out', () => {
    const { delays, elapsedMs, last } = replay(TIMEOUT, 15000)

    expect(delays).toEqual([1000, 2000, 3000, 5000])
    // The last try starts within the budget, and its own timeout is the only overrun
    expect(elapsedMs - 15000).toBeLessThanOrEqual(TRANSIENT_RETRY_BUDGET_MS)
    expect(last).toEqual({ retry: false, reason: 'connection-lost' })
  })

  it('never schedules a try past the budget', () => {
    const last = TRANSIENT_RETRY_DELAYS_MS[TRANSIENT_RETRY_DELAYS_MS.length - 1]
    expect(decideRetry({ failure: http(503), attempt: 3, elapsedMs: TRANSIENT_RETRY_BUDGET_MS - 3000 }))
      .toEqual({ retry: true, delayMs: 3000 })
    expect(decideRetry({ failure: http(503), attempt: 3, elapsedMs: TRANSIENT_RETRY_BUDGET_MS - 2999 }))
      .toEqual({ retry: false, reason: 'connection-lost' })
    expect(decideRetry({ failure: http(503), attempt: 50, elapsedMs: 0 })).toEqual({ retry: true, delayMs: last })
  })
})

describe('describeHlsLoadFailure', () => {
  it.each([
    'manifestLoadTimeOut', 'levelLoadTimeOut', 'audioTrackLoadTimeOut', 'fragLoadTimeOut',
  ])('%s is a timeout', (details) => {
    expect(describeHlsLoadFailure(details, undefined)).toEqual({ kind: 'timeout' })
  })

  it.each([
    'manifestLoadError', 'levelLoadError', 'audioTrackLoadError', 'fragLoadError',
  ])('%s carries the HTTP status, or "no response" without one', (details) => {
    expect(describeHlsLoadFailure(details, 404)).toEqual({ kind: 'http', status: 404 })
    expect(describeHlsLoadFailure(details, 502)).toEqual({ kind: 'http', status: 502 })
    expect(describeHlsLoadFailure(details, 0)).toEqual({ kind: 'no-response' })
    expect(describeHlsLoadFailure(details, undefined)).toEqual({ kind: 'no-response' })
  })

  it.each(['manifestParsingError', 'levelEmptyError', 'manifestIncompatibleCodecsError'])(
    '%s is an unusable answer',
    (details) => {
      expect(describeHlsLoadFailure(details, undefined)).toEqual({ kind: 'unreadable' })
    }
  )

  it('uses the names of the installed HLS.js', async () => {
    const { ErrorDetails } = await import('hls.js')
    expect(describeHlsLoadFailure(ErrorDetails.FRAG_LOAD_ERROR, 404)).toEqual({ kind: 'http', status: 404 })
    expect(describeHlsLoadFailure(ErrorDetails.FRAG_LOAD_TIMEOUT, undefined)).toEqual({ kind: 'timeout' })
    expect(describeHlsLoadFailure(ErrorDetails.LEVEL_LOAD_ERROR, 0)).toEqual({ kind: 'no-response' })
    expect(describeHlsLoadFailure(ErrorDetails.LEVEL_LOAD_TIMEOUT, undefined)).toEqual({ kind: 'timeout' })
    expect(describeHlsLoadFailure(ErrorDetails.MANIFEST_LOAD_ERROR, 503)).toEqual({ kind: 'http', status: 503 })
    expect(describeHlsLoadFailure(ErrorDetails.MANIFEST_LOAD_TIMEOUT, undefined)).toEqual({ kind: 'timeout' })
    expect(describeHlsLoadFailure(ErrorDetails.AUDIO_TRACK_LOAD_ERROR, 404)).toEqual({ kind: 'http', status: 404 })
    expect(describeHlsLoadFailure(ErrorDetails.AUDIO_TRACK_LOAD_TIMEOUT, undefined)).toEqual({ kind: 'timeout' })
    expect(describeHlsLoadFailure(ErrorDetails.SUBTITLE_LOAD_ERROR, 404)).toEqual({ kind: 'http', status: 404 })
    expect(describeHlsLoadFailure(ErrorDetails.SUBTITLE_TRACK_LOAD_TIMEOUT, undefined)).toEqual({ kind: 'timeout' })
  })
})

describe('messages', () => {
  it('are the three sentences shown to the viewer, without position or jargon', () => {
    expect(PLAYBACK_ERROR_MESSAGES).toEqual({
      unavailable: 'Cette vidéo ne peut pas être lue pour l\'instant.',
      'session-expired': 'Votre session a expiré. Rechargez la page.',
      'connection-lost': 'La connexion a été interrompue. Vérifiez votre réseau, puis réessayez.',
    })
  })

  it('maps a video element error to a reason', () => {
    expect(mediaElementErrorReason(2)).toBe('connection-lost')
    expect(mediaElementErrorReason(1)).toBe('unavailable')
    expect(mediaElementErrorReason(3)).toBe('unavailable')
    expect(mediaElementErrorReason(4)).toBe('unavailable')
  })
})
