/**
 * The timer of « Ta demande est arrivée » (COURRIELS-3): inside LEON's own
 * server, one check every five minutes, the rhythm of the synchronisation
 * of conversions (lib/transcoding/transcoding-service.ts). Each check runs
 * lib/email/request-arrived.ts runRequestArrivedCheck().
 *
 * - It runs only where LEON_BACKGROUND_JOBS is « on » (SÉCURITÉ-TESTS): the
 *   Docker image of the NAS sets it. GitHub's end-to-end tests and servers
 *   started on a computer read the same database and never detect, write or
 *   send anything.
 * - Two checks never overlap in one process; the conditional writes of the
 *   store protect against a second process.
 * - While the columns of the migration do not exist, it does nothing and
 *   says so once in the logs; it looks again at each check, so applying the
 *   migration needs no restart.
 */

import { createSupabaseAdmin } from '@/lib/supabase'
import { BACKGROUND_JOBS_ENV, backgroundJobsEnabled } from '@/lib/background-jobs'
import { getActivityTracker } from '@/lib/server-activity'
import { loadProfileNames, metadataDisplayName, type AuthAccount } from './recipients'
import { sendEmail } from './send'
import { runRequestArrivedCheck, type ArrivalDeps, type CheckOutcome, type PersonAnswer } from './request-arrived'
import { RequestSetupMissing, createSupabaseArrivalCatalogue, createSupabaseArrivalStore } from './request-arrived-store'

export const CHECK_MS = 5 * 60_000
/** The first check waits for the server to be up. */
const FIRST_CHECK_DELAY_MS = 60_000

declare global {
  // eslint-disable-next-line no-var
  var __leonRequestArrivedTimer: ReturnType<typeof setInterval> | undefined
}

let running = false
let warnedMissing = false
let lastWaiting: string | null = null

/** « Not found » from Supabase Auth: the account was deleted. */
function isUserNotFound(error: { status?: number; code?: string; name?: string } | null): boolean {
  return Boolean(error && (error.status === 404 || error.code === 'user_not_found'))
}

/** The account that made a request, with the name to greet. */
export async function loadRequestPerson(userId: string): Promise<PersonAnswer> {
  try {
    const { data, error } = await createSupabaseAdmin().auth.admin.getUserById(userId)
    if (isUserNotFound(error as { status?: number; code?: string } | null)) return { status: 'missing' }
    if (error) {
      console.error(`[EMAIL] request-arrived: account ${userId} unreadable: ${error.name ?? 'unknown'}`)
      return { status: 'error' }
    }
    if (!data?.user) return { status: 'missing' }
    const account = data.user as AuthAccount
    const names = await loadProfileNames([userId])
    return { status: 'ok', account, displayName: names.get(userId) ?? metadataDisplayName(account) }
  } catch (error) {
    console.error(`[EMAIL] request-arrived: account ${userId} unreadable: ${error instanceof Error ? error.name : 'unknown'}`)
    return { status: 'error' }
  }
}

function realDeps(): ArrivalDeps {
  return {
    now: () => new Date(),
    store: createSupabaseArrivalStore(),
    catalogue: createSupabaseArrivalCatalogue(),
    loadPerson: loadRequestPerson,
    send: (email) => sendEmail(email),
    markBusy: () => getActivityTracker().record('email'),
  }
}

/**
 * One check. Never throws, never overlaps another check of this process.
 * Returns what happened (null when skipped or failed), for the tests.
 */
export async function checkRequestsOnce(deps: () => ArrivalDeps = realDeps): Promise<CheckOutcome | null> {
  if (running) return null
  running = true
  try {
    const outcome = await runRequestArrivedCheck(deps())
    if (outcome.waiting && lastWaiting !== outcome.waiting) {
      console.warn(`[EMAIL] request-arrived waiting: ${outcome.waiting}`)
    }
    lastWaiting = outcome.waiting
    if (outcome.found + outcome.sent + outcome.refused + outcome.skipped > 0) {
      console.log(
        `[EMAIL] request-arrived check: found=${outcome.found} sent=${outcome.sent} `
        + `refused=${outcome.refused} skipped=${outcome.skipped} later=${outcome.later}`
      )
    }
    return outcome
  } catch (error) {
    if (error instanceof RequestSetupMissing) {
      if (!warnedMissing) {
        warnedMissing = true
        console.warn('[EMAIL] media_requests email columns are missing: migration 20261211_media_requests_notify not applied yet, « Ta demande est arrivée » is off')
      }
    } else {
      console.error(`[EMAIL] request-arrived check failed: ${error instanceof Error ? `${error.name}: ${error.message}` : 'unknown'}`)
    }
    return null
  } finally {
    running = false
  }
}

/** Start the timer once per process, only where background work is on. */
export function startRequestArrivedTimer(): boolean {
  if (!backgroundJobsEnabled()) {
    console.log(`[EMAIL] request-arrived timer off (${BACKGROUND_JOBS_ENV} is not "on")`)
    return false
  }
  if (globalThis.__leonRequestArrivedTimer) return true
  globalThis.__leonRequestArrivedTimer = setInterval(() => { void checkRequestsOnce() }, CHECK_MS)
  globalThis.__leonRequestArrivedTimer.unref?.()
  setTimeout(() => { void checkRequestsOnce() }, FIRST_CHECK_DELAY_MS).unref?.()
  console.log('[EMAIL] request-arrived timer on: film requests checked every 5 minutes')
  return true
}

/** Test helper. */
export function resetRequestArrivedState(): void {
  running = false
  warnedMissing = false
  lastWaiting = null
}
