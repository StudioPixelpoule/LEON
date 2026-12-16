'use client'

/**
 * Last-resort error page: shown when the root layout itself fails, in place of
 * the whole document (FRONT-6). It cannot count on anything of the app: no
 * stylesheet, no web font, no shared component, no client-side navigation.
 * Literal values only, the same look as app/error.tsx with the system fonts.
 * The reporting modules it imports are small and pure (lib/incidents).
 */

import * as Sentry from '@sentry/nextjs'
import { useEffect } from 'react'
import { createShownReporter } from '@/lib/incidents/shown'
import { pageErrorReport } from '@/lib/incidents/page'

const GLOBAL_ERROR_MESSAGE = 'LEON n’a pas pu s’afficher. L’erreur a été signalée.'

// Module-wide, as in app/error.tsx: once while the same page fails in a row
const reportShown = createShownReporter()

const pill = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minHeight: '48px',
  padding: '0 28px',
  borderRadius: '9999px',
  fontFamily: 'inherit',
  fontSize: '15px',
  lineHeight: '24px',
  textDecoration: 'none',
  cursor: 'pointer',
} as const

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    // Reporting must never take this page down with it
    try {
      Sentry.captureException(error)
    } catch {
      console.error('[ERROR] Signalement impossible:', error)
    }
    // A page incident too (ALERTES-2); reportIncident never throws, the
    // report itself is built here
    try {
      reportShown(GLOBAL_ERROR_MESSAGE, pageErrorReport(window.location, error), window.location.pathname)
    } catch {
      console.error('[ERROR] Incident non signalé:', error)
    }
  }, [error])

  return (
    <html lang="fr">
      <body
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100vh',
          margin: 0,
          padding: '48px 16px',
          boxSizing: 'border-box',
          backgroundColor: '#08090a',
          color: '#8a8f98',
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
          textAlign: 'center',
        }}
      >
        <h1
          style={{
            margin: '0 0 24px',
            color: '#f7f8f8',
            fontFamily: "'Arial Black', 'Helvetica Neue', Arial, sans-serif",
            fontSize: 'min(96px, 18vw)',
            fontWeight: 900,
            lineHeight: 1,
            whiteSpace: 'nowrap',
          }}
        >
          OUPS
        </h1>
        <p style={{ maxWidth: '480px', margin: '0 0 32px', fontSize: '17px', lineHeight: '26px' }}>
          {GLOBAL_ERROR_MESSAGE}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '12px' }}>
          <button
            type="button"
            onClick={() => reset()}
            style={{ ...pill, border: 'none', background: '#f7f8f8', color: '#08090a', fontWeight: 510 }}
          >
            Réessayer
          </button>
          {/* A plain link: a full page load starts the app afresh */}
          <a
            href="/films"
            style={{ ...pill, border: '0.5px solid rgba(255, 255, 255, 0.26)', color: '#f7f8f8' }}
          >
            Retour aux films
          </a>
        </div>
      </body>
    </html>
  )
}
