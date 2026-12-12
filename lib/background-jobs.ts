/**
 * The one switch of LEON's background work (SÉCURITÉ-TESTS).
 *
 * Background work is everything LEON starts by itself, without anybody
 * asking: the watch of the media folders (and the imports, clean-ups,
 * consistency checks and TMDB enrichments it runs), the conversion service
 * (clean-up at start-up, synchronisation of is_transcoded and filling of
 * available_at every 5 minutes, automatic resume of the queue), the
 * Friday digest timer and the check of film requests (COURRIELS-3).
 *
 * It starts only where LEON_BACKGROUND_JOBS is « on »: the Docker image sets
 * it, so only LEON on the NAS works in the background. Any other server
 * (GitHub's end-to-end tests, `next dev` or `next start` on a computer) reads
 * the same production database and only answers requests.
 *
 * Only what starts by itself is switched here. An action an administrator asks
 * for through a route (catch-up, conversion, clean-up, upload, removal) is
 * refused outside the NAS by lib/nas-only.ts, which reads this same switch.
 */

export const BACKGROUND_JOBS_ENV = 'LEON_BACKGROUND_JOBS'

/** The environment read: process.env by default, a plain object in the tests. */
type Environment = Readonly<Record<string, string | undefined>>

/** Written once at start-up. The end-to-end workflow looks for the inactive one. */
export const BACKGROUND_JOBS_ACTIVE_MESSAGE =
  `[BOOT] Background jobs active (${BACKGROUND_JOBS_ENV}=on): folder watch, conversions, fillings, clean-ups, enrichments and timers`
export const BACKGROUND_JOBS_INACTIVE_MESSAGE =
  `[BOOT] Background jobs inactive (${BACKGROUND_JOBS_ENV} is not "on"): this server only answers requests`

/** True only where the switch is exactly « on ». Off by default. */
export function backgroundJobsEnabled(env: Environment = process.env): boolean {
  return env[BACKGROUND_JOBS_ENV] === 'on'
}

/** Says once, at start-up, whether background work runs here, and returns it. */
export function announceBackgroundJobs(env: Environment = process.env): boolean {
  const enabled = backgroundJobsEnabled(env)
  console.log(enabled ? BACKGROUND_JOBS_ACTIVE_MESSAGE : BACKGROUND_JOBS_INACTIVE_MESSAGE)
  return enabled
}
