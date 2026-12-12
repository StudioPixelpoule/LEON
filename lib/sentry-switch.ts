/**
 * The one switch of LEON's error reporting to Sentry.
 *
 * Only LEON in production sends its errors to Sentry: the Docker image sets
 * NEXT_PUBLIC_LEON_SENTRY=on in its build stage (Dockerfile). Every other
 * build (GitHub's end-to-end tests, `next dev`, `next build` on a computer)
 * sends nothing, even with a DSN in its .env and even when an error occurs.
 *
 * Why a public variable read at build: the browser code is frozen by
 * `next build`, so the browser can only know where it runs if the build tells
 * it. next.config.js writes the switch (« on », or « off » for any other
 * value) into the browser, server and middleware code at build time, so this
 * one setting decides for the three of them, they can never disagree, and
 * setting the variable when starting a server built elsewhere changes nothing.
 * It writes the DSN the same way, and only into a build with the switch « on »:
 * the code of any other build holds no DSN, even when its .env has one.
 *
 * Errors only (DECISIONS.md, 2026-12-12): no performance measures, no session
 * replay.
 *
 * Callers must pass `process.env.NEXT_PUBLIC_LEON_SENTRY` and
 * `process.env.NEXT_PUBLIC_SENTRY_DSN` written out in full: Next.js only
 * replaces references written that way, never `process.env[name]`.
 *
 * The scrubbing of tokens before sending (lib/sentry-scrub.ts) is unchanged.
 */

export const SENTRY_SWITCH_ENV = 'NEXT_PUBLIC_LEON_SENTRY'

/** Written once when the server starts. The end-to-end workflow looks for the inactive one. */
export const SENTRY_ACTIVE_MESSAGE =
  `[BOOT] Sentry error reporting active (${SENTRY_SWITCH_ENV}=on, DSN set): this server sends its errors to Sentry`
export const SENTRY_NO_DSN_MESSAGE =
  `[BOOT] Sentry error reporting switched on (${SENTRY_SWITCH_ENV}=on) but NEXT_PUBLIC_SENTRY_DSN is empty: nothing is sent`
export const SENTRY_INACTIVE_MESSAGE =
  `[BOOT] Sentry error reporting inactive (${SENTRY_SWITCH_ENV} was not "on" at build): nothing is sent`

/** What Sentry.init receives. */
export interface SentrySending {
  /** True only with the switch « on » and a DSN */
  enabled: boolean
  /** The DSN only where reporting is on: without it, the SDK cannot send anything */
  dsn: string | undefined
}

/** True only where the switch is exactly « on ». Off by default. */
export function sentrySwitchOn(switchValue: string | undefined): boolean {
  return switchValue === 'on'
}

/** Whether to send, and to which DSN: nothing at all unless the switch is « on ». */
export function sentrySending(switchValue: string | undefined, dsn: string | undefined): SentrySending {
  const enabled = sentrySwitchOn(switchValue) && typeof dsn === 'string' && dsn.trim() !== ''
  return { enabled, dsn: enabled ? dsn : undefined }
}

/** The start-up line saying whether this server sends its errors to Sentry. */
export function sentryBootMessage(switchValue: string | undefined, dsn: string | undefined): string {
  if (!sentrySwitchOn(switchValue)) return SENTRY_INACTIVE_MESSAGE
  return sentrySending(switchValue, dsn).enabled ? SENTRY_ACTIVE_MESSAGE : SENTRY_NO_DSN_MESSAGE
}
