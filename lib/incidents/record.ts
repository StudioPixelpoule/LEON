/**
 * Note an incident and decide on its email (ALERTES-1): the one entry point
 * for the browser's reports (app/api/incidents) and for the refusals of the
 * playback routes (lib/incidents/route-refusals.ts).
 *
 * Rules:
 *
 * - Only LEON on the NAS notes and emails (LEON_BACKGROUND_JOBS=on, the switch
 *   of the background work and of the digest timer). Elsewhere (GitHub's
 *   tests, a computer) nothing is written and nothing leaves: such a server
 *   does not see the media, so its playback refusals are no real incidents,
 *   and it may be reading the production database.
 * - Repetition: the same member, the same problem, the same title (or path)
 *   make one row per REPEAT_WINDOW_MS at most. A player that retries, or a
 *   member who presses « Réessayer » a few times, is one incident; coming
 *   back ten minutes later is another. The check is in memory, before any
 *   database read: a missing segment asked once a second costs nothing.
 * - Bounds: MEMBER_LIMIT rows per member and ALL_LIMIT rows in all per hour,
 *   whatever the titles: a storm (the media disk gone) cannot fill the table.
 * - One email per title, kind of problem and Toronto day. The first row of
 *   the day marks itself emailed (a unique index refuses a second one, so two
 *   incidents at the same instant never send two emails), then the email
 *   goes to each address of ADMIN_EMAILS. If none could leave, the mark is
 *   undone and the next incident of the day tries again: the email then says
 *   how many times it happened.
 * - Never throws, never delays the member: callers do not wait for it, and
 *   every failure (database, Resend) ends in one log line.
 */

import { backgroundJobsEnabled } from '@/lib/background-jobs'
import { sendEmail, type OutgoingEmail, type SendResult } from '@/lib/email/send'
import { adminAddresses } from './admins'
import { buildIncidentEmail } from './incident-email'
import { cleanDetail, type IncidentKind, type IncidentSource } from './kinds'
import {
  IncidentSetupMissing,
  createSupabaseIncidentStore,
  titleKeyOf,
  type IncidentStore,
  type TitleLookup,
} from './store'

/** One row per member, problem and title within this window. */
export const REPEAT_WINDOW_MS = 5 * 60_000
/** Rows a member may cause in an hour, whatever the titles. */
export const MEMBER_LIMIT = 30
/** Rows in all in an hour. */
export const ALL_LIMIT = 200
const HOUR_MS = 60 * 60_000
const MAX_KEYS = 5000

export interface IncidentInput {
  kind: IncidentKind
  source: IncidentSource
  /** The member concerned; null when none */
  userId: string | null
  /** How the title is named; null when the problem concerns no title */
  title: TitleLookup | null
  detail?: string | null
  /**
   * Server refusals: note only when the path is a title of the catalogue.
   * A path that matches nothing is no incident of LEON's catalogue.
   */
  catalogueOnly?: boolean
}

export type EmailOutcome = 'sent' | 'already' | 'refused' | 'no-recipient'

export type RecordOutcome =
  | { status: 'off' }
  | { status: 'repeat' }
  | { status: 'limited' }
  | { status: 'not-catalogue' }
  | { status: 'unavailable' }
  | { status: 'recorded'; email: EmailOutcome }

export interface RecordDeps {
  enabled: () => boolean
  now: () => Date
  store: IncidentStore
  recipients: () => string[]
  send: (email: OutgoingEmail) => Promise<SendResult>
}

// ─── Memory of the last rows (one LEON process in production) ───────────────

const lastRows = new Map<string, number>()
const hourly = new Map<string, { count: number; resetAt: number }>()
let warnedMissing = false

function forget(now: number): void {
  if (lastRows.size >= MAX_KEYS) {
    lastRows.forEach((at, key) => { if (now - at >= REPEAT_WINDOW_MS) lastRows.delete(key) })
    if (lastRows.size >= MAX_KEYS) lastRows.clear()
  }
  if (hourly.size >= MAX_KEYS) {
    hourly.forEach((bucket, key) => { if (bucket.resetAt <= now) hourly.delete(key) })
    if (hourly.size >= MAX_KEYS) hourly.clear()
  }
}

function underLimit(key: string, limit: number, now: number): boolean {
  const bucket = hourly.get(key)
  if (!bucket || bucket.resetAt <= now) return true
  return bucket.count < limit
}

function count(key: string, now: number): void {
  const bucket = hourly.get(key)
  if (!bucket || bucket.resetAt <= now) hourly.set(key, { count: 1, resetAt: now + HOUR_MS })
  else bucket.count += 1
}

function subjectOf(title: TitleLookup | null): string {
  if (!title) return ''
  if ('mediaId' in title) return `film:${title.mediaId.toLowerCase()}`
  if ('episodeId' in title) return `episode:${title.episodeId.toLowerCase()}`
  return `path:${title.path}`
}

/** Test helper: forget the repetitions, the hourly counts and the warnings. */
export function resetIncidentMemory(): void {
  lastRows.clear()
  hourly.clear()
  warnedMissing = false
}

function realDeps(): RecordDeps {
  return {
    enabled: () => backgroundJobsEnabled(),
    now: () => new Date(),
    store: createSupabaseIncidentStore(),
    recipients: () => adminAddresses(),
    send: (email) => sendEmail(email),
  }
}

async function emailFor(
  id: number,
  day: string,
  occurredAt: Date,
  input: IncidentInput,
  store: IncidentStore,
  title: Awaited<ReturnType<IncidentStore['findTitle']>>,
  detail: string | null,
  deps: RecordDeps,
): Promise<EmailOutcome> {
  const titleKey = titleKeyOf(title)
  if (await store.emailedToday(day, input.kind, titleKey)) return 'already'

  const recipients = deps.recipients()
  if (recipients.length === 0) return 'no-recipient'

  if ((await store.claimEmail(id)) === 'taken') return 'already'

  let sent = false
  try {
    const [countToday, personName] = await Promise.all([
      store.countToday(day, input.kind, titleKey),
      input.userId ? store.personName(input.userId).catch(() => null) : Promise.resolve(null),
    ])
    const email = buildIncidentEmail({
      kind: input.kind,
      source: input.source,
      title,
      personName,
      hasPerson: input.userId !== null,
      occurredAt,
      countToday,
      detail,
    })
    for (const to of recipients) {
      const result = await deps.send({
        to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        kind: 'incident',
        accountId: input.userId,
        idempotencyKey: `incident-${id}-${recipients.indexOf(to)}`,
      })
      if (result.status === 'sent') sent = true
    }
  } finally {
    // Nothing left: the next incident of the day tries again
    if (!sent) await store.releaseEmail(id).catch(() => undefined)
  }
  return sent ? 'sent' : 'refused'
}

/**
 * Note one incident and send its email when it is the first of the day for
 * its title and problem. Never throws.
 */
export async function recordIncident(input: IncidentInput, deps: RecordDeps = realDeps()): Promise<RecordOutcome> {
  try {
    if (!deps.enabled()) return { status: 'off' }

    const at = deps.now()
    const now = at.getTime()
    forget(now)

    const memberKey = input.userId ?? 'nobody'
    const repeatKey = `${memberKey}|${input.kind}|${subjectOf(input.title)}`
    const last = lastRows.get(repeatKey)
    if (last !== undefined && now - last < REPEAT_WINDOW_MS) return { status: 'repeat' }
    if (!underLimit(`member:${memberKey}`, MEMBER_LIMIT, now) || !underLimit('all', ALL_LIMIT, now)) {
      return { status: 'limited' }
    }
    // Counted before the database is read: a flood of lookups is bounded too
    lastRows.set(repeatKey, now)
    count(`member:${memberKey}`, now)
    count('all', now)

    const store = deps.store
    const title = input.title ? await store.findTitle(input.title) : null
    if (input.catalogueOnly && !title) return { status: 'not-catalogue' }

    const detail = cleanDetail(input.detail ?? null)
    const recorded = await store.insert({ kind: input.kind, source: input.source, userId: input.userId, title, detail })
    console.log(
      `[INCIDENT] noted: id=${recorded.id} kind=${input.kind} source=${input.source} `
      + `title=${titleKeyOf(title) || 'none'} user=${input.userId ?? 'none'}`
    )

    const occurredAt = Number.isNaN(Date.parse(recorded.occurredAt)) ? at : new Date(recorded.occurredAt)
    let email: EmailOutcome
    try {
      email = await emailFor(recorded.id, recorded.day, occurredAt, input, store, title, detail, deps)
    } catch (error) {
      // The incident is noted: only its email failed
      console.error(`[INCIDENT] email failed: id=${recorded.id}: ${error instanceof Error ? error.message : 'unknown error'}`)
      email = 'refused'
    }
    if (email === 'sent') console.log(`[INCIDENT] email sent: id=${recorded.id}`)
    if (email === 'refused') console.warn(`[INCIDENT] email not sent: id=${recorded.id}, next incident of the day tries again`)
    if (email === 'no-recipient') console.warn('[INCIDENT] ADMIN_EMAILS holds no valid address: no email')
    return { status: 'recorded', email }
  } catch (error) {
    if (error instanceof IncidentSetupMissing) {
      if (!warnedMissing) {
        warnedMissing = true
        console.warn('[INCIDENT] incidents table missing: migration 20261216_incidents not applied yet, nothing is noted')
      }
    } else {
      console.error(`[INCIDENT] not noted: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
    return { status: 'unavailable' }
  }
}

/** Fire and forget: for routes that must answer without waiting. */
export function noteIncident(input: IncidentInput, deps?: RecordDeps): void {
  void recordIncident(input, deps)
}
