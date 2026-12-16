'use client'

/**
 * Error messages seen by members and not settled yet (ALERTES-3), on the
 * dashboard under « À suivre ». One line per title and kind of problem, a
 * Rouille pixel in front: the words of the email, how many times, how many
 * members, when the last one happened (Toronto time), the last technical
 * detail in small, « Voir la fiche » and « Réglé ».
 *
 * The groups come with the other figures of the dashboard (GET
 * /api/admin/overview); « Réglé » sends POST /api/admin/incidents/resolve
 * with the newest row shown, then asks for a new reading. Until it arrives
 * the line stays hidden, unless the group changed (a new incident): then it
 * shows again at once.
 *
 * The incident emails link here (/admin#incidents): the heading then takes
 * the focus, which brings it into view.
 */

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useAdminToast } from '@/components/admin/Toast/Toast'
import { incidentGroupKey, type IncidentGroup, type OverviewIncidents as Incidents } from '@/lib/admin-incidents'
import { INCIDENTS_ANCHOR } from '@/lib/admin-navigation'
import {
  INCIDENTS_LABEL,
  INCIDENTS_UNAVAILABLE,
  NO_INCIDENTS,
  RESOLVE_LABEL,
  incidentDetails,
  incidentSheetLink,
  incidentText,
  resolveButtonName,
  resolvedNote,
} from '@/lib/admin-overview-text'
import { sessionFetch } from '@/lib/session-client'
import styles from './OverviewView.module.css'

export const RESOLVE_INCIDENTS_URL = '/api/admin/incidents/resolve'

interface OverviewIncidentsProps {
  /** Null when the incidents could not be read */
  incidents: Incidents | null
  /** Asks for a new reading of the dashboard after « Réglé » */
  onResolved?: () => void
}

export function OverviewIncidents({ incidents, onResolved }: OverviewIncidentsProps) {
  const { addToast } = useAdminToast()
  // Groups settled here, with the newest row they had: hidden while that is still their newest row
  const [settled, setSettled] = useState<ReadonlyMap<string, number>>(() => new Map())
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(() => new Set())
  const [note, setNote] = useState('')
  const headingRef = useRef<HTMLHeadingElement>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // Opened from an incident email (#incidents): the heading takes the focus
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (window.location.hash === `#${INCIDENTS_ANCHOR}`) headingRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  const groups = (incidents?.groups ?? []).filter((group) => settled.get(incidentGroupKey(group)) !== group.lastId)

  async function resolve(group: IncidentGroup) {
    const key = incidentGroupKey(group)
    setBusyKeys((previous) => new Set(previous).add(key))
    try {
      const response = await sessionFetch(RESOLVE_INCIDENTS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: group.kind, titleKey: group.titleKey, throughId: group.lastId }),
        credentials: 'include',
      })
      const data = (await response.json().catch(() => ({}))) as { success?: boolean; error?: string }
      if (!response.ok || !data.success) throw new Error(data.error || `HTTP ${response.status}`)
      if (!mounted.current) return
      setSettled((previous) => new Map(previous).set(key, group.lastId))
      setNote(resolvedNote(group))
      // The line that had the focus is gone: the focus goes back to the heading
      headingRef.current?.focus()
      onResolved?.()
    } catch (error) {
      console.error('[ADMIN] Incidents not settled:', error)
      addToast('error', 'Action impossible', 'Ces incidents ne sont pas marqués comme réglés. Réessayez dans un instant.')
    } finally {
      if (mounted.current) {
        setBusyKeys((previous) => {
          const remaining = new Set(previous)
          remaining.delete(key)
          return remaining
        })
      }
    }
  }

  const complete = incidents?.complete ?? true

  return (
    <section id={INCIDENTS_ANCHOR} className={styles.followUps} aria-labelledby="overview-incidents">
      <h2 id="overview-incidents" ref={headingRef} tabIndex={-1} className={`${styles.label} ${styles.incidentsLabel}`}>
        {INCIDENTS_LABEL}
      </h2>
      <p role="status" className={styles.incidentNote}>{note}</p>
      <ul className={styles.followUpList}>
        {!incidents ? (
          <li className={`${styles.followUp} ${styles.followUpEmpty}`}>{INCIDENTS_UNAVAILABLE}</li>
        ) : groups.length === 0 ? (
          <li className={`${styles.followUp} ${styles.followUpEmpty}`}>{NO_INCIDENTS}</li>
        ) : (
          groups.map((group) => {
            const key = incidentGroupKey(group)
            const sheet = incidentSheetLink(group)
            return (
              <li key={key} className={`${styles.followUp} ${styles.incident}`}>
                <span className={`${styles.pixel} ${styles.pixelSignal} ${styles.incidentPixel}`} aria-hidden="true" />
                <div className={styles.incidentText}>
                  <p className={styles.incidentTitle}>{incidentText(group)}</p>
                  <p className={styles.incidentMeta}>{incidentDetails(group, complete)}</p>
                  {group.lastDetail && <p className={styles.incidentDetail}>{group.lastDetail}</p>}
                </div>
                <div className={styles.incidentActions}>
                  {sheet && (
                    <Link href={sheet.href} className={styles.followUpLink}>
                      {sheet.label}
                    </Link>
                  )}
                  <button
                    type="button"
                    className={styles.textButton}
                    aria-label={resolveButtonName(group)}
                    onClick={() => void resolve(group)}
                    disabled={busyKeys.has(key)}
                  >
                    {RESOLVE_LABEL}
                  </button>
                </div>
              </li>
            )
          })
        )}
      </ul>
    </section>
  )
}
