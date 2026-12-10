/**
 * « Ta demande est arrivée » (COURRIELS-3): one check, run every five
 * minutes by the background work of LEON on the NAS
 * (lib/email/request-arrived-scheduler.ts). Every dependency (clock,
 * requests, catalogue, accounts, Resend) is passed in, so that the tests can
 * play any case.
 *
 * 1. Detection. Each pending request that names a TMDB title is compared
 *    with the catalogue (lib/email/request-arrived-match.ts): when its title
 *    has become watchable, the request becomes « added », the same status as
 *    Lionel's « Marquer comme ajouté », and the title found is kept.
 * 2. Emails. Each added request whose email is not sent yet gets one, to the
 *    person who asked only:
 *    - an email is reserved in the database (notify_status « sending » and
 *      its time) before it leaves, and finished after: sent, refused (with
 *      Resend's reason) or skipped (with ours). A request never sends twice:
 *      the reservation only takes a request that has none, and a request
 *      reserved before a restart is sent again with the same Resend
 *      idempotency key (Resend sends it once within 24 hours); older than 23
 *      hours, it is closed as « interrupted » instead;
 *    - a request Lionel has just marked « added » waits one minute, the time
 *      of his « Annuler » (one LEON found itself, with its title kept, does
 *      not wait);
 *    - only a confirmed account receives it (not an invitation still
 *      waiting, not a suspended or test account, not a deleted account); it
 *      leaves even if the person unsubscribed from the Friday digest;
 *    - when the title is not found in the catalogue (added by hand, removed
 *      since), the email still leaves, with the request's own title and
 *      poster, and its button leads to Films or Séries;
 *    - a free message (no TMDB title) is never announced: its words are not
 *      a title;
 *    - two requests of the same person for the same title in one check
 *      give one email.
 *    Several people who asked for the same title each get their own email.
 * 3. A temporary failure (no Resend key, Resend busy or unreachable, an
 *    account or the catalogue unreadable) ends the check: the next one tries
 *    again. Requests stay as they were, or reserved for a retry with the
 *    same key.
 *
 * While it sends, LEON says it is busy (lib/server-activity.ts), as for the
 * digest. Logs name the request and the account id, never an address nor a
 * title.
 */

import { isActivatedAccount } from '@/lib/admin-people'
import { isTestAccount } from '@/lib/admin-overview'
import { isSingleAddress } from './config'
import type { AuthAccount } from './recipients'
import { buildRequestArrivedEmail, type ArrivedTitle } from './request-arrived-email'
import { matchRequest, type TitleMatch } from './request-arrived-match'
import type { ArrivalCatalogue, ArrivalRequest, ArrivalStore, NotifyOutcome } from './request-arrived-store'
import type { OutgoingEmail, RefusalReason, SendResult } from './send'

/** Lionel's « Annuler » lasts 8 seconds: a request he marked lately waits this long. */
export const MANUAL_GRACE_MS = 60_000
/** A reservation younger than this is sent again after a restart (Resend's idempotency lasts 24 hours). */
export const RETRY_CLAIM_MS = 23 * 3_600_000
/** Resend accepts 2 requests a second on the free plan. */
export const SEND_GAP_MS = 600

/** Resend refusals worth a new try at the next check, with the same key. */
const TEMPORARY_REFUSALS: ReadonlySet<RefusalReason> = new Set(['rate_limited', 'quota_exceeded', 'unavailable'])

/** Why an email was not sent on purpose (notify_reason). */
export type SkipReason =
  | 'no_account'
  | 'not_confirmed'
  | 'banned'
  | 'test_account'
  | 'no_address'
  | 'free_message'
  | 'duplicate'

export type PersonAnswer =
  | { status: 'ok'; account: AuthAccount; displayName: string | null }
  | { status: 'missing' }
  | { status: 'error' }

export interface ArrivalDeps {
  now: () => Date
  store: ArrivalStore
  catalogue: ArrivalCatalogue
  /** The account that made the request, and its display name */
  loadPerson: (userId: string) => Promise<PersonAnswer>
  send: (email: OutgoingEmail) => Promise<SendResult>
  /** Tell LEON's activity tracker that an email is leaving */
  markBusy: () => void
  pause?: (ms: number) => Promise<void>
}

export type WaitReason = 'not_configured' | 'person_unavailable' | 'catalogue_unavailable' | 'resend_busy'

export interface CheckOutcome {
  /** Requests that became « added » in this check */
  found: number
  sent: number
  refused: number
  skipped: number
  /** Requests left for a later check (Lionel's minute, or a temporary failure) */
  later: number
  /** Set when the check stopped early, to try again next time */
  waiting: WaitReason | null
}

const defaultPause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export function idempotencyKey(requestId: string): string {
  return `request-arrived-${requestId}`
}

/** Why this account must not receive the email; null when it may. */
export function recipientProblem(account: AuthAccount, now: Date): SkipReason | null {
  const email = (account.email ?? '').trim()
  if (!email || !isSingleAddress(email)) return 'no_address'
  if (isTestAccount(email)) return 'test_account'
  if (!isActivatedAccount(account)) return 'not_confirmed'
  if (account.banned_until) {
    const until = new Date(account.banned_until)
    if (!Number.isNaN(until.getTime()) && until.getTime() > now.getTime()) return 'banned'
  }
  return null
}

/** A request whose words are a free message, not a title of TMDB. */
export function isFreeMessage(request: Pick<ArrivalRequest, 'tmdbId'>): boolean {
  return request.tmdbId === null
}

/**
 * True while Lionel can still take back his « Marquer comme ajouté ». A
 * request LEON found itself keeps its title (markFound): it never waits.
 */
export function withinManualGrace(request: Pick<ArrivalRequest, 'updatedAt' | 'matchedKind'>, now: Date): boolean {
  if (request.matchedKind) return false
  const changed = request.updatedAt ? Date.parse(request.updatedAt) : Number.NaN
  return Number.isFinite(changed) && now.getTime() - changed < MANUAL_GRACE_MS
}

function titleKey(request: ArrivalRequest, match: TitleMatch | null): string {
  return match ? `${request.userId}|${match.kind}:${match.id}` : `${request.userId}|tmdb:${request.mediaType ?? '-'}:${request.tmdbId ?? request.id}`
}

/** Step 1: pending requests whose title has become watchable become « added ». */
async function detect(deps: ArrivalDeps, outcome: CheckOutcome): Promise<void> {
  const pending = await deps.store.listPending()
  const ids = pending.map((request) => request.tmdbId).filter((id): id is number => id !== null)
  if (ids.length === 0) return

  const candidates = await deps.catalogue.candidates(ids)
  if (!candidates) {
    outcome.waiting = 'catalogue_unavailable'
    return
  }
  for (const request of pending) {
    const match = matchRequest(request, candidates)
    if (!match) continue
    if (await deps.store.markFound(request.id, match, deps.now())) {
      outcome.found++
      console.log(`[EMAIL] request ${request.id} found in the catalogue (${match.kind} ${match.id}): marked added`)
    }
  }
}

/** The title to show: the one kept, else looked for now (added by hand). */
async function titleFor(deps: ArrivalDeps, request: ArrivalRequest): Promise<{ match: TitleMatch | null; title: ArrivedTitle | null } | 'error'> {
  let match: TitleMatch | null = request.matchedKind && request.matchedId
    ? { kind: request.matchedKind, id: request.matchedId }
    : null

  if (!match && request.tmdbId !== null) {
    const candidates = await deps.catalogue.candidates([request.tmdbId])
    if (!candidates) return 'error'
    match = matchRequest(request, candidates)
    if (match) await deps.store.setMatch(request.id, match)
  }
  if (!match) return { match: null, title: null }

  const title = await deps.catalogue.title(match)
  if (title === 'error') return 'error'
  return { match, title }
}

async function finish(deps: ArrivalDeps, request: ArrivalRequest, result: NotifyOutcome, outcome: CheckOutcome): Promise<void> {
  await deps.store.finish(request.id, result, deps.now())
  if (result.status === 'sent') outcome.sent++
  else if (result.status === 'refused') outcome.refused++
  else outcome.skipped++
  if (result.status !== 'sent') {
    console.log(`[EMAIL] request-arrived for request ${request.id}: ${result.status} (${result.reason ?? 'none'})`)
  }
}

function skip(reason: SkipReason): NotifyOutcome {
  return { status: 'skipped', reason, resendId: null }
}

/** One check: detect, then send what is due. Throws RequestSetupMissing before the migration. */
export async function runRequestArrivedCheck(deps: ArrivalDeps): Promise<CheckOutcome> {
  const outcome: CheckOutcome = { found: 0, sent: 0, refused: 0, skipped: 0, later: 0, waiting: null }
  const pause = deps.pause ?? defaultPause

  await detect(deps, outcome)
  const announced = new Set<string>()
  let sentSome = false

  for (const request of await deps.store.listToNotify()) {
    const now = deps.now()

    if (request.notifyStatus === 'sending') {
      const claimedAt = request.notifyClaimedAt ? Date.parse(request.notifyClaimedAt) : 0
      if (!Number.isFinite(claimedAt) || now.getTime() - claimedAt >= RETRY_CLAIM_MS) {
        await finish(deps, request, { status: 'refused', reason: 'interrupted', resendId: null }, outcome)
        continue
      }
      // Reserved before a stop: sent again below, with the same idempotency key
    } else {
      if (withinManualGrace(request, now)) {
        outcome.later++
        continue
      }
      if (!await deps.store.claim(request.id, now)) continue
    }

    if (isFreeMessage(request)) {
      await finish(deps, request, skip('free_message'), outcome)
      continue
    }

    const person = await deps.loadPerson(request.userId)
    if (person.status === 'error') {
      // Nothing left: the reservation is given back for the next check
      await deps.store.release(request.id)
      outcome.later++
      outcome.waiting = 'person_unavailable'
      break
    }
    if (person.status === 'missing') {
      await finish(deps, request, skip('no_account'), outcome)
      continue
    }
    const problem = recipientProblem(person.account, now)
    if (problem) {
      await finish(deps, request, skip(problem), outcome)
      continue
    }

    const shown = await titleFor(deps, request)
    if (shown === 'error') {
      await deps.store.release(request.id)
      outcome.later++
      outcome.waiting = 'catalogue_unavailable'
      break
    }
    const key = titleKey(request, shown.match)
    if (announced.has(key)) {
      await finish(deps, request, skip('duplicate'), outcome)
      continue
    }

    deps.markBusy()
    if (sentSome) await pause(SEND_GAP_MS)
    const email = buildRequestArrivedEmail({
      title: shown.title,
      request: {
        title: request.title,
        year: request.year,
        mediaType: request.mediaType,
        posterUrl: request.posterUrl,
        matchedKind: shown.match?.kind ?? null,
      },
      displayName: person.displayName,
    })
    const result = await deps.send({
      to: (person.account.email ?? '').trim(),
      subject: email.subject,
      html: email.html,
      text: email.text,
      kind: 'request-arrived',
      accountId: request.userId,
      idempotencyKey: idempotencyKey(request.id),
    })
    sentSome = true

    if (result.status === 'not_configured') {
      await deps.store.release(request.id)
      outcome.later++
      outcome.waiting = 'not_configured'
      break
    }
    if (result.status === 'refused' && TEMPORARY_REFUSALS.has(result.reason)) {
      // Stays reserved: the next check sends it again with the same key, until 23 hours
      outcome.later++
      outcome.waiting = 'resend_busy'
      break
    }

    announced.add(key)
    await finish(
      deps,
      request,
      result.status === 'sent'
        ? { status: 'sent', reason: null, resendId: result.id }
        : { status: 'refused', reason: result.reason, resendId: null },
      outcome,
    )
  }

  return outcome
}
