/**
 * The browser's report function (ALERTES-1, lib/incidents/report.ts), ready
 * for ALERTES-2: fire and forget, never throws, never sends twice in a minute.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { INCIDENTS_URL, REPEAT_MS, reportIncident, resetIncidentReports } from '@/lib/incidents/report'
import { DUNE, KAAMELOTT_S1E3 } from './fake-store'

interface Call {
  url: string
  init: RequestInit
}

let calls: Call[]
const recording = async (url: string, init: RequestInit) => {
  calls.push({ url, init })
  return new Response(null, { status: 204 })
}

beforeEach(() => {
  calls = []
  resetIncidentReports()
})

describe('reportIncident', () => {
  it('posts the kind, the title and the cleaned detail, kept alive past the page', () => {
    const left = reportIncident({ kind: 'playback_start', mediaId: DUNE.mediaId, detail: 'manifest\nLoadError' }, { fetch: recording, now: 0 })
    expect(left).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(INCIDENTS_URL)
    expect(calls[0].init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'same-origin' })
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ kind: 'playback_start', mediaId: DUNE.mediaId, detail: 'manifest LoadError' })
  })

  it('sends an episode id, and leaves out an id that is no UUID', () => {
    reportIncident({ kind: 'subtitles', episodeId: KAAMELOTT_S1E3.episodeId }, { fetch: recording, now: 0 })
    reportIncident({ kind: 'sheet', mediaId: '../../etc' }, { fetch: recording, now: 0 })
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ kind: 'subtitles', episodeId: KAAMELOTT_S1E3.episodeId })
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ kind: 'sheet' })
  })

  it('sends the same report once a minute from one page', () => {
    const report = { kind: 'playback_stopped' as const, mediaId: DUNE.mediaId }
    expect(reportIncident(report, { fetch: recording, now: 0 })).toBe(true)
    expect(reportIncident(report, { fetch: recording, now: 30_000 })).toBe(false)
    expect(reportIncident({ ...report, kind: 'subtitles' }, { fetch: recording, now: 30_000 })).toBe(true)
    expect(reportIncident(report, { fetch: recording, now: REPEAT_MS })).toBe(true)
    expect(calls).toHaveLength(3)
  })

  it('sends nothing while the browser is offline, and the same report leaves once back online', () => {
    const report = { kind: 'playback_start' as const, mediaId: DUNE.mediaId }
    expect(reportIncident(report, { fetch: recording, now: 0, online: false })).toBe(false)
    expect(calls).toHaveLength(0)
    expect(reportIncident(report, { fetch: recording, now: 1000, online: true })).toBe(true)
    expect(calls).toHaveLength(1)
  })

  it('never throws, whether the request fails or cannot even start', async () => {
    expect(reportIncident({ kind: 'page' }, { fetch: () => Promise.reject(new Error('offline')), now: 0 })).toBe(true)
    expect(reportIncident({ kind: 'other' }, { fetch: () => { throw new Error('no fetch') }, now: 0 })).toBe(false)
    // Let the rejected promise settle: no unhandled rejection
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
})
