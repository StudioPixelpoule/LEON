/**
 * A message shown to a member is reported once (ALERTES-2,
 * lib/incidents/shown.ts): the same message again in a row leaves once.
 */

import { describe, it, expect, vi } from 'vitest'
import { createShownReporter } from '@/lib/incidents/shown'
import type { IncidentReport } from '@/lib/incidents/report'
import { DUNE, KAAMELOTT_S1E3 } from './fake-store'

const UNAVAILABLE = 'Cette vidéo ne peut pas être lue pour l’instant.'

describe('createShownReporter', () => {
  it('reports the same message shown again in a row once', () => {
    const send = vi.fn((_report: IncidentReport) => true)
    const reportShown = createShownReporter(send)
    const report = { kind: 'playback_start' as const, mediaId: DUNE.mediaId }

    expect(reportShown(UNAVAILABLE, report)).toBe(true)
    expect(reportShown(UNAVAILABLE, report)).toBe(false)
    expect(reportShown(UNAVAILABLE, { ...report, detail: 'another cause' })).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('reports again another message, another kind, another title or another scope', () => {
    const send = vi.fn((_report: IncidentReport) => true)
    const reportShown = createShownReporter(send)
    const report = { kind: 'playback_start' as const, mediaId: DUNE.mediaId }

    reportShown(UNAVAILABLE, report)
    reportShown('La connexion a été interrompue.', report)
    reportShown('La connexion a été interrompue.', { ...report, kind: 'playback_stopped' })
    reportShown('La connexion a été interrompue.', { kind: 'playback_stopped', episodeId: KAAMELOTT_S1E3.episodeId })
    reportShown('Oups', { kind: 'page' }, '/films')
    reportShown('Oups', { kind: 'page' }, '/series')
    expect(send).toHaveBeenCalledTimes(6)
  })

  it('reports a message again when it was not sent (offline browser)', () => {
    const send = vi.fn((_report: IncidentReport) => false)
    const reportShown = createShownReporter(send)
    const report = { kind: 'track_list' as const, mediaId: DUNE.mediaId }

    expect(reportShown('x', report)).toBe(false)
    send.mockReturnValue(true)
    expect(reportShown('x', report)).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
  })
})
