/**
 * The Friday timer of the digest (COURRIELS-2b): inside LEON's own server,
 * a light check once a minute (one read of one row most of the time), no
 * new dependency. Each check runs lib/email/edition-send.ts runDigestTick().
 *
 * - It runs only where LEON_BACKGROUND_JOBS and EMAIL_DIGEST_SCHEDULER are
 *   both « on »: the Docker image sets them, so only LEON on the NAS sends
 *   the digest. A server started on a computer, or for the end-to-end tests,
 *   never does (they read the same database).
 * - Two checks never overlap in one process; the lock in the database
 *   protects against a second process.
 * - While the tables of the digest do not exist (migration not applied), it
 *   does nothing and says so once in the logs.
 */

import { BACKGROUND_JOBS_ENV, backgroundJobsEnabled } from '@/lib/background-jobs'
import { getActivityTracker } from '@/lib/server-activity'
import { loadCatalogueSnapshot } from './digest-data'
import { ensureEmailPreferences } from './preferences'
import { loadDigestRecipients } from './recipients'
import { sendEmail } from './send'
import { createSupabaseDigestStore, DigestSetupMissing } from './edition-store'
import { runDigestTick, type DigestSendDeps, type TickOutcome } from './edition-send'

export const SCHEDULER_ENV = 'EMAIL_DIGEST_SCHEDULER'
const TICK_MS = 60_000
/** The first check waits for the server to be up. */
const FIRST_TICK_DELAY_MS = 20_000

declare global {
  // eslint-disable-next-line no-var
  var __leonDigestTimer: ReturnType<typeof setInterval> | undefined
}

let running = false
let warnedMissing = false
let lastWaiting: string | null = null

function realDeps(): DigestSendDeps {
  return {
    now: () => new Date(),
    store: createSupabaseDigestStore(),
    loadCatalogue: loadCatalogueSnapshot,
    loadRecipients: () => loadDigestRecipients(),
    preference: ensureEmailPreferences,
    send: (email) => sendEmail(email),
    markBusy: () => getActivityTracker().record('email'),
  }
}

/**
 * One check. Never throws, never overlaps another check of this process.
 * Returns what happened (null when skipped or failed), for the tests.
 */
export async function checkDigestOnce(deps: DigestSendDeps = realDeps()): Promise<TickOutcome | null> {
  if (running) return null
  running = true
  try {
    const outcome = await runDigestTick(deps)
    // A wait is written once, not every minute
    if (outcome.kind === 'waiting') {
      if (lastWaiting !== outcome.reason) console.warn(`[EMAIL] digest waiting: ${outcome.reason}`)
      lastWaiting = outcome.reason
    } else {
      lastWaiting = null
    }
    return outcome
  } catch (error) {
    if (error instanceof DigestSetupMissing) {
      if (!warnedMissing) {
        warnedMissing = true
        console.warn('[EMAIL] digest tables are missing: migration 20261210_email_digest_editions not applied yet, the Friday digest is off')
      }
    } else {
      console.error(`[EMAIL] digest check failed: ${error instanceof Error ? `${error.name}: ${error.message}` : 'unknown'}`)
    }
    return null
  } finally {
    running = false
  }
}

/**
 * Start the timer once per process, where it is switched on: it needs both
 * the switch of all background work (SÉCURITÉ-TESTS) and its own.
 */
export function startDigestScheduler(): void {
  if (!backgroundJobsEnabled() || process.env[SCHEDULER_ENV] !== 'on') {
    console.log(`[EMAIL] digest timer off (${BACKGROUND_JOBS_ENV} and ${SCHEDULER_ENV} must both be "on")`)
    return
  }
  if (globalThis.__leonDigestTimer) return
  globalThis.__leonDigestTimer = setInterval(() => { void checkDigestOnce() }, TICK_MS)
  globalThis.__leonDigestTimer.unref?.()
  setTimeout(() => { void checkDigestOnce() }, FIRST_TICK_DELAY_MS).unref?.()
  console.log('[EMAIL] digest timer on: checked once a minute, sent on Fridays at 17:00 (Toronto)')
}

/** Test helper. */
export function resetDigestSchedulerState(): void {
  running = false
  warnedMissing = false
  lastWaiting = null
}
