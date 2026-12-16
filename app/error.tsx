/**
 * Page error: shown in place of a page that failed while rendering, inside
 * the root layout (FRONT-6). The error itself goes to Sentry, never on screen,
 * and is reported as a page incident (ALERTES-2), once while the same page
 * fails again in a row (« Réessayer »).
 */

'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import * as Sentry from '@sentry/nextjs'
import StatusPage from '@/components/StatusPage/StatusPage'
import styles from '@/components/StatusPage/StatusPage.module.css'
import { createShownReporter } from '@/lib/incidents/shown'
import { pageErrorReport } from '@/lib/incidents/page'

const PAGE_ERROR_MESSAGE = 'Cette page n’a pas pu s’afficher. L’erreur a été signalée.'

// Module-wide: the page is mounted again at each failure
const reportShown = createShownReporter()

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    Sentry.captureException(error)
    console.error('[ERROR] Erreur de page:', error)
    reportShown(PAGE_ERROR_MESSAGE, pageErrorReport(window.location, error), window.location.pathname)
  }, [error])

  return (
    // « OUPS » measures 3.74em in Archivo Expanded (Chrome); 3.9 leaves room
    // for the fallback font shown while Archivo loads
    <StatusPage
      word="Oups"
      wordWidthEm={3.9}
      sentence={PAGE_ERROR_MESSAGE}
    >
      <button type="button" onClick={reset} className={styles.pillLight}>
        Réessayer
      </button>
      <Link href="/films" className={styles.pillOutline}>
        Retour aux films
      </Link>
    </StatusPage>
  )
}
