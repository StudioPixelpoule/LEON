/**
 * The incident behind each message of the player (ALERTES-2,
 * lib/incidents/player.ts): the kind of problem, the real cause, and the
 * messages that are not reported.
 */

import { describe, it, expect } from 'vitest'
import {
  decodeFailureIncident,
  loadFailureIncident,
  mediaElementIncident,
  playerTitle,
  unsupportedFormatIncident,
} from '@/lib/incidents/player'

const load = { played: false, details: 'fragLoadError', status: 404, channel: 'frag:main', attempts: 2 } as const

describe('loadFailureIncident', () => {
  it('a segment the server says is not there is a missing segment, whether it played or not', () => {
    expect(loadFailureIncident({ ...load, reason: 'unavailable' })?.kind).toBe('segment_missing')
    expect(loadFailureIncident({ ...load, reason: 'unavailable', played: true })?.kind).toBe('segment_missing')
  })

  it('anything else is a playback that never started, or that stopped', () => {
    const playlist = { ...load, details: 'manifestLoadError', channel: 'playlist:manifest' }
    expect(loadFailureIncident({ ...playlist, reason: 'unavailable' })?.kind).toBe('playback_start')
    expect(loadFailureIncident({ ...playlist, reason: 'unavailable', played: true })?.kind).toBe('playback_stopped')
    expect(loadFailureIncident({ ...load, reason: 'connection-lost', status: 502, played: true })?.kind).toBe('playback_stopped')
  })

  it('says the real cause, a request without answer included', () => {
    expect(loadFailureIncident({ ...load, reason: 'connection-lost', status: null, details: 'fragLoadTimeOut', attempts: 7 })?.detail)
      .toBe('fragLoadTimeOut, sans réponse, segment vidéo, 7 essais')
  })

  it('an expired session is no incident', () => {
    expect(loadFailureIncident({ ...load, reason: 'session-expired', status: 401 })).toBeNull()
  })
})

describe('the other causes', () => {
  it('a decoding error the player could not recover from', () => {
    expect(decodeFailureIncident({ played: true, type: 'mediaError', details: 'bufferAppendError', recoveries: 3 }))
      .toEqual({ kind: 'playback_stopped', detail: 'mediaError bufferAppendError, abandon après 3 reprises' })
  })

  it('an error of the video element; one stopped by the browser on request is not reported', () => {
    expect(mediaElementIncident({ played: false, code: 4, message: 'unsupported' }))
      .toEqual({ kind: 'playback_start', detail: 'MediaError 4: unsupported' })
    expect(mediaElementIncident({ played: true, code: 1 })).toBeNull()
  })

  it('a browser that cannot play HLS', () => {
    expect(unsupportedFormatIncident('Firefox/12')).toEqual({ kind: 'playback_start', detail: 'HLS non pris en charge par ce navigateur (Firefox/12)' })
  })

  it('the title: a film, or an episode', () => {
    expect(playerTitle('m1', 'movie')).toEqual({ mediaId: 'm1' })
    expect(playerTitle('e1', 'episode')).toEqual({ episodeId: 'e1' })
    expect(playerTitle(undefined, 'movie')).toEqual({})
  })
})
