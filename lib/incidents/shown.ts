/**
 * An error message shown to a member, reported once (ALERTES-2).
 *
 *   const reportShown = createShownReporter()
 *   reportShown('Cette vidéo ne peut pas être lue pour l’instant.', { kind: 'playback_start', mediaId })
 *
 * One reporter per place that shows messages (the player, a page, a sheet):
 * it remembers the last message it reported, so the same message shown again
 * in a row (« Réessayer » that fails the same way, a message that comes back
 * after hiding itself) leaves once. Another message, another kind or another
 * title is reported again. Within a minute, the same kind and title leave
 * once anyway (lib/incidents/report.ts), and the server groups the rest.
 *
 * What must not be reported (an expired session, a member who stops on
 * purpose) is decided by the caller, which then passes no report. An offline
 * browser sends nothing (lib/incidents/report.ts), and is not remembered: the
 * same message shown once back online is reported.
 */

import { reportIncident, type IncidentReport } from './report'

export type ShownReporter = (message: string, report: IncidentReport, scope?: string) => boolean

type Send = (report: IncidentReport) => boolean

/**
 * HTTP status that means an expired session: sessionFetch sends the member to
 * sign in, which is no incident.
 */
export function isSessionRefusal(status: number | null | undefined): boolean {
  return status === 401
}

/**
 * `scope` tells apart places that show the same words, such as the address
 * of a page that failed.
 */
export function createShownReporter(send: Send = reportIncident): ShownReporter {
  let lastKey: string | null = null
  return (message, report, scope = '') => {
    const key = [message, report.kind, report.mediaId ?? '', report.episodeId ?? '', scope].join('|')
    if (key === lastKey) return false
    const left = send(report)
    if (left) lastKey = key
    return left
  }
}
