// Configuration Sentry côté serveur
import * as Sentry from "@sentry/nextjs"
import { scrubSentryPayload } from "./lib/sentry-scrub"

// DSN Sentry depuis variable d'environnement
const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN

Sentry.init({
  dsn: SENTRY_DSN,
  
  // Performance Monitoring
  tracesSampleRate: 0.1, // 10% des transactions
  
  // Environnement
  environment: process.env.NODE_ENV,
  
  // Filtrer les erreurs non pertinentes
  ignoreErrors: [
    "ECONNRESET",
    "EPIPE",
    "ENOTFOUND",
    "socket hang up",
  ],
  
  // The one-time token of the email links (token_hash) never leaves LEON:
  // it is removed from URLs, breadcrumbs, transactions and spans
  beforeSend: (event) => scrubSentryPayload(event),
  beforeSendTransaction: (event) => scrubSentryPayload(event),
  beforeBreadcrumb: (breadcrumb) => scrubSentryPayload(breadcrumb),

  // Ne pas envoyer en développement local
  enabled: process.env.NODE_ENV === "production",
})












