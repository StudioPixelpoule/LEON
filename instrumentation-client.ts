// Configuration Sentry côté client
import * as Sentry from "@sentry/nextjs"
import { scrubSentryPayload } from "./lib/sentry-scrub"
import { sentrySending } from "./lib/sentry-switch"

// Only the production image sends (NEXT_PUBLIC_LEON_SENTRY=on at build, see
// lib/sentry-switch.ts): elsewhere Sentry is off and gets no DSN at all.
// Written out in full so that Next.js fills both in at build (next.config.js):
// the DSN is there only in a build with the switch « on ».
const SENTRY = sentrySending(process.env.NEXT_PUBLIC_LEON_SENTRY, process.env.NEXT_PUBLIC_SENTRY_DSN)

Sentry.init({
  dsn: SENTRY.dsn,

  // Errors only (DECISIONS.md, 2026-12-12): no tracesSampleRate, so no
  // performance measures are sent; no session replay (no replay integration,
  // no replay rates).

  // Environnement
  environment: process.env.NODE_ENV,
  
  // Filtrer les erreurs non pertinentes
  ignoreErrors: [
    // Erreurs réseau courantes
    "Network request failed",
    "Failed to fetch",
    "Load failed",
    "NetworkError",
    // Erreurs de navigation
    "ResizeObserver loop",
    "AbortError",
    // Erreurs HLS non critiques
    "manifestLoadTimeOut",
  ],
  
  // Production image only: never `next dev`, GitHub's test build or a computer
  enabled: SENTRY.enabled,
  
  // The one-time token of the email links (token_hash) never leaves LEON:
  // it is removed from URLs, breadcrumbs, transactions and spans
  beforeSend: (event) => scrubSentryPayload(event),
  beforeSendTransaction: (event) => scrubSentryPayload(event),
  beforeBreadcrumb: (breadcrumb) => scrubSentryPayload(breadcrumb),
})
