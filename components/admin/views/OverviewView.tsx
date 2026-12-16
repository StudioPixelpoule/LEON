'use client'

/**
 * Admin dashboard (ADMIN-2): a title-sentence, four columns separated by thin
 * rules (catalogue, space on the NAS, playbacks now, conversion), the
 * "À suivre" list and the error messages seen by members not settled yet
 * (ALERTES-3, OverviewIncidents). Every figure comes from GET
 * /api/admin/overview (read by useAdminOverview in the admin page); this view
 * requests nothing itself, except « Réglé » on an incident.
 */

import type { ReactNode } from 'react'
import Link from 'next/link'
import type { AdminOverview } from '@/lib/admin-overview'
import {
  NOTHING_TO_REPORT,
  catalogColumn,
  followUpLine,
  formatPercent,
  headline,
  summary,
  transcodeColumn,
  volumeColumn,
  watchingColumn,
  type ColumnText,
} from '@/lib/admin-overview-text'
import { OverviewIncidents } from './OverviewIncidents'
import styles from './OverviewView.module.css'

interface OverviewViewProps {
  overview: AdminOverview | null
  failed: boolean
  /** Asks for a new reading of the figures (after « Réglé » on an incident) */
  onIncidentsChange?: () => void
}

const UNAVAILABLE: ColumnText = { value: '—', details: ['Indisponible pour le moment'] }

interface ColumnProps {
  id: string
  label: string
  text: ColumnText
  children?: ReactNode
}

function Column({ id, label, text, children }: ColumnProps) {
  return (
    <section className={styles.column} aria-labelledby={id}>
      <h2 id={id} className={styles.label}>{label}</h2>
      <p className={styles.value}>{text.value}</p>
      {text.details.map((detail) => (
        <p key={detail} className={styles.detail}>{detail}</p>
      ))}
      {children}
    </section>
  )
}

export function OverviewView({ overview, failed, onIncidentsChange }: OverviewViewProps) {
  if (!overview) {
    return (
      <div className={styles.overview}>
        <h1 className={styles.visuallyHidden}>Tableau de bord</h1>
        <p className={styles.placeholder} role="status">
          {failed ? 'Les chiffres sont indisponibles pour le moment.' : 'Chargement des chiffres…'}
        </p>
      </div>
    )
  }

  const { catalog, volume, watching, transcode } = overview
  const intro = summary(watching, transcode)
  const lines = overview.followUps.map(followUpLine)
  const volumeAlert = overview.followUps.some((followUp) => followUp.kind === 'volume-full')

  return (
    <div className={styles.overview}>
      <h1 className={styles.visuallyHidden}>Tableau de bord</h1>

      <p className={styles.headline}>
        <span className={styles.headlineStrong}>{headline(overview.attentionCount)}</span>
        {intro && <> <span className={styles.headlineSoft}>{intro}</span></>}
      </p>

      {failed && (
        <p className={styles.stale} role="status">
          Dernière mise à jour impossible, les chiffres affichés peuvent dater.
        </p>
      )}

      <div className={styles.columns}>
        <Column id="overview-catalog" label="Catalogue" text={catalog ? catalogColumn(catalog) : UNAVAILABLE} />
        <Column id="overview-volume" label="Place sur le NAS" text={volume ? volumeColumn(volume) : UNAVAILABLE}>
          {volume && (
            <div
              className={styles.meter}
              role="img"
              aria-label={`Volume utilisé à ${formatPercent(volume.usedRatio)}`}
            >
              <span
                className={volumeAlert ? `${styles.meterFill} ${styles.meterAlert}` : styles.meterFill}
                style={{ width: `${Math.min(100, Math.round(volume.usedRatio * 100))}%` }}
              />
            </div>
          )}
        </Column>
        <Column id="overview-watching" label="En ce moment" text={watching ? watchingColumn(watching) : UNAVAILABLE} />
        <Column id="overview-transcode" label="Conversion" text={transcode ? transcodeColumn(transcode) : UNAVAILABLE} />
      </div>

      <section className={styles.followUps} aria-labelledby="overview-follow-ups">
        <h2 id="overview-follow-ups" className={styles.label}>À suivre</h2>
        <ul className={styles.followUpList}>
          {lines.length === 0 ? (
            <li className={`${styles.followUp} ${styles.followUpEmpty}`}>{NOTHING_TO_REPORT}</li>
          ) : (
            lines.map((line) => (
              <li key={line.key} className={styles.followUp}>
                <span
                  className={line.tone === 'signal' ? `${styles.pixel} ${styles.pixelSignal}` : styles.pixel}
                  aria-hidden="true"
                />
                <span className={styles.followUpText}>{line.text}</span>
                {line.action && (
                  <Link href={line.action.href} className={styles.followUpLink}>
                    {line.action.label}
                  </Link>
                )}
              </li>
            ))
          )}
        </ul>
      </section>

      <OverviewIncidents incidents={overview.incidents ?? null} onResolved={onIncidentsChange} />
    </div>
  )
}
