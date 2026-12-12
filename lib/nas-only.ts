/**
 * The actions only LEON on the NAS may run (ADMIN-NAS-SEUL).
 *
 * Only LEON on the NAS has the media folders and runs the conversions. Any
 * other server (GitHub's end-to-end tests, `next dev` or `next start` on a
 * computer) has neither, but answers the same admin routes: an action that
 * starts heavy work, or reads, writes or erases files of the NAS, would run
 * on the wrong machine. Those routes refuse it there, after the access check
 * and before any work: 503 { success: false, error: NAS_ONLY_MESSAGE,
 * code: NAS_ONLY_CODE } (lib/api-nas-only.ts).
 *
 * « The NAS » is recognised by the same switch as the background work
 * (lib/background-jobs.ts): LEON_BACKGROUND_JOBS=on, set only by the Docker
 * image. Readings stay allowed everywhere (lists, dashboard, conversion
 * state), except a preview that reads the files of the NAS, which would see
 * nothing elsewhere.
 *
 * This module has no server dependency: the admin screens read their
 * refusals with `nasOnlyMessage`.
 */

import { backgroundJobsEnabled } from '@/lib/background-jobs'

/** Said by every refusal, shown as is by the admin screens */
export const NAS_ONLY_MESSAGE = 'Cette action ne fonctionne que sur le LEON du NAS.'

/** `code` of the refusal, so that a screen tells it from any other error */
export const NAS_ONLY_CODE = 'nas-only'

/** Status of the refusal: the service is not offered by this server */
export const NAS_ONLY_STATUS = 503

/** The environment read: process.env by default, a plain object in the tests. */
type Environment = Readonly<Record<string, string | undefined>>

/** True only on LEON of the NAS (LEON_BACKGROUND_JOBS exactly « on »). */
export function nasActionsAllowed(env: Environment = process.env): boolean {
  return backgroundJobsEnabled(env)
}

/** Thrown by a screen's request helper when the answer is this refusal */
export class NasOnlyError extends Error {
  constructor(message: string = NAS_ONLY_MESSAGE) {
    super(message)
    this.name = 'NasOnlyError'
  }
}

/**
 * The message to show when an answer is this refusal, null for any other
 * answer. Takes the JSON body as read, whatever its shape.
 */
export function nasOnlyMessage(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null
  const { code, error } = body as { code?: unknown; error?: unknown }
  if (code !== NAS_ONLY_CODE) return null
  return typeof error === 'string' && error.trim() ? error : NAS_ONLY_MESSAGE
}
