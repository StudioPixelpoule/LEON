/**
 * The Friday send of the digest (COURRIELS-2b). runDigestTick() is called by
 * the timer about once a minute (lib/email/scheduler.ts); every dependency
 * (clock, database, catalogue, accounts, Resend) is passed in, so that the
 * tests can play any Friday.
 *
 * - At 17:00 (Toronto time) the edition is frozen: its content is computed
 *   one last time, the titles it announces are remembered, one delivery line
 *   per recipient is written, and its status becomes « sending ».
 * - Then one email per person. A line is claimed (pending → sending) before
 *   its email leaves, and finished after (sent, refused with the reason, or
 *   skipped): the database refuses a second line for the same person and
 *   edition, so nobody gets the same digest twice.
 * - After a restart (an update, a failure), a « sending » edition goes on
 *   where it stopped. A line claimed just before the stop is sent again with
 *   the same Resend idempotency key: Resend sends it once within 24 hours.
 *   Older than 23 hours, it is closed as « interrupted » instead.
 * - LEON off at 17:00: the edition leaves when LEON restarts, still on
 *   Friday or on Saturday. From Sunday 0:00 it is missed, and its titles wait
 *   for the next week (their marks only count for an edition that left).
 * - A lock in the database (10 minutes, kept while sending) stops two starts
 *   from sending the same edition together.
 * - While it sends, LEON says it is busy (lib/server-activity.ts): Watchtower
 *   waits before updating it.
 * - Logs name the account id, never an address.
 */

import { randomUUID } from 'crypto'
import type { CatalogueSnapshot } from './digest'
import { buildDigestEmail } from './digest-email'
import type { PreferenceAnswer } from './preferences'
import type { OutgoingEmail, SendResult } from './send'
import type { Recipient } from './recipients'
import type { DigestStore, DeliveryRow } from './edition-store'
import {
  POSTPONE_LOOKBACK,
  announcedItems,
  carriedKeys,
  composeEdition,
  decideTick,
  discoveryMarks,
  freezeEntry,
  summarizeMarks,
  thawEntry,
  type EditionRecord,
  type FrozenEdition,
} from './edition'
import { latestSendAt } from './digest'

/** The lock lasts this long, and is extended before each email. */
export const LOCK_MS = 10 * 60_000
/** A line claimed less than this long ago is sent again after a restart (Resend's idempotency lasts 24 hours). */
export const RETRY_CLAIM_MS = 23 * 3_600_000
/** Resend accepts 2 requests a second on the free plan. */
export const SEND_GAP_MS = 600

export interface DigestSendDeps {
  now: () => Date
  store: DigestStore
  loadCatalogue: () => Promise<CatalogueSnapshot | null>
  loadRecipients: () => Promise<Recipient[] | null>
  /** The person's digest preference, creating their unsubscribe token when they have none */
  preference: (userId: string) => Promise<PreferenceAnswer<{ subscribed: boolean; token: string }>>
  send: (email: OutgoingEmail) => Promise<SendResult>
  /** Tell LEON's activity tracker that an email is leaving */
  markBusy: () => void
  pause?: (ms: number) => Promise<void>
  lockToken?: () => string
}

export type TickOutcome =
  | { kind: 'idle' }
  /** Another start holds the lock */
  | { kind: 'locked' }
  | { kind: 'nothing_new' }
  | { kind: 'missed' }
  /** Something needed is unavailable: the next tick tries again */
  | { kind: 'waiting'; reason: 'catalogue_unavailable' | 'recipients_unavailable' | 'preferences_unavailable' | 'not_configured' | 'lines_open' }
  /** Every line is finished */
  | { kind: 'done'; status: 'sent' | 'missed'; sent: number; refused: number; skipped: number }

const defaultPause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function idempotencyKey(editionId: string, userId: string): string {
  return `digest-${editionId}-${userId}`
}

/** One step of the Friday timer: freeze, send, resume or close the edition that is due. */
export async function runDigestTick(deps: DigestSendDeps): Promise<TickOutcome> {
  const { store } = deps
  const sendAt = latestSendAt(deps.now())
  const edition = await store.getEdition(sendAt)
  const action = decideTick(deps.now(), edition)

  if (action.kind === 'idle') return { kind: 'idle' }

  if (action.kind === 'miss') {
    // No row: nothing was prepared nor sent, and nothing needs remembering
    if (edition && await store.setStatus(edition.id, ['draft'], 'missed', { completedAt: deps.now().toISOString() })) {
      console.warn(`[EMAIL] digest of ${sendAt.toISOString()} missed: LEON was off until its window closed`)
    }
    return { kind: 'missed' }
  }

  const row = edition ?? await store.ensureEdition(sendAt)
  const token = deps.lockToken?.() ?? randomUUID()
  const now = deps.now()
  if (!await store.acquireLock(row.id, token, now, new Date(now.getTime() + LOCK_MS))) return { kind: 'locked' }

  try {
    // Read again under the lock: another start may have moved it on
    const current = await store.getEdition(sendAt)
    if (!current) return { kind: 'idle' }
    const step = decideTick(deps.now(), current)
    if (step.kind === 'freeze') return await freeze(deps, current, token)
    if (step.kind === 'resume') return await deliver(deps, current, token, null)
    if (step.kind === 'close') return await close(deps, current)
    if (step.kind === 'miss') {
      await store.setStatus(current.id, ['draft'], 'missed', { completedAt: deps.now().toISOString() })
      return { kind: 'missed' }
    }
    return { kind: 'idle' }
  } finally {
    await store.releaseLock(row.id, token)
  }
}

/** The edition is due: compute it one last time, remember what it announces, then send it. */
async function freeze(deps: DigestSendDeps, edition: EditionRecord, token: string): Promise<TickOutcome> {
  const { store } = deps
  const sendAt = new Date(edition.sendAt)
  deps.markBusy()

  const catalogue = await deps.loadCatalogue()
  if (!catalogue) return { kind: 'waiting', reason: 'catalogue_unavailable' }
  const marks = summarizeMarks(await store.listMarks(), sendAt)
  // Titles postponed by the weeks before come first; this week's postponed ones are left out, unmarked
  const carried = carriedKeys(await store.listEditions(new Date(sendAt.getTime() - 1), POSTPONE_LOOKBACK), sendAt)
  const composed = composeEdition(catalogue, marks, edition.adjustments, sendAt, new Set(), carried)

  if (composed.entries.length === 0) {
    await store.setStatus(edition.id, ['draft'], 'nothing_new', {
      frozen: { entries: [], discoveries: [], note: edition.note, featured: null },
      frozenAt: deps.now().toISOString(),
      recipientCount: 0,
      completedAt: deps.now().toISOString(),
    })
    console.log(`[EMAIL] digest of ${edition.sendAt}: nothing new, nothing sent`)
    return { kind: 'nothing_new' }
  }

  const recipients = await deps.loadRecipients()
  if (!recipients) return { kind: 'waiting', reason: 'recipients_unavailable' }

  // A freeze interrupted before « sending » starts again from scratch
  await store.deleteMarks(edition.id, 'announced')
  await store.deleteMarks(edition.id, 'discovery')
  await store.addMarks(edition.id, 'announced', announcedItems(composed.entries))
  await store.addMarks(edition.id, 'discovery', discoveryMarks(catalogue, composed.discoveries))
  await store.deletePendingDeliveries(edition.id)
  await store.addDeliveries(edition.id, recipients.map((recipient) => recipient.userId))

  const frozen: FrozenEdition = {
    entries: composed.entries.map(freezeEntry),
    discoveries: composed.discoveries,
    note: edition.note,
    featured: composed.featured,
  }
  const moved = await store.setStatus(edition.id, ['draft'], 'sending', {
    frozen,
    frozenAt: deps.now().toISOString(),
    recipientCount: recipients.length,
  })
  if (!moved) return { kind: 'idle' }

  console.log(
    `[EMAIL] digest of ${edition.sendAt} frozen: titles=${frozen.entries.length} `
    + `discoveries=${frozen.discoveries.length} recipients=${recipients.length}`
  )
  return deliver(deps, { ...edition, status: 'sending', frozen }, token, recipients)
}

function counts(lines: readonly DeliveryRow[]) {
  return {
    sent: lines.filter((line) => line.status === 'sent').length,
    refused: lines.filter((line) => line.status === 'refused').length,
    skipped: lines.filter((line) => line.status === 'skipped').length,
    open: lines.filter((line) => line.status === 'pending' || line.status === 'sending').length,
  }
}

/** One email per line still open, then the edition is marked sent. */
async function deliver(
  deps: DigestSendDeps,
  edition: EditionRecord,
  token: string,
  knownRecipients: Recipient[] | null
): Promise<TickOutcome> {
  const { store } = deps
  const pause = deps.pause ?? defaultPause
  const frozen = edition.frozen
  if (!frozen) return { kind: 'idle' }

  const recipients = knownRecipients ?? await deps.loadRecipients()
  if (!recipients) return { kind: 'waiting', reason: 'recipients_unavailable' }
  const people = new Map(recipients.map((recipient) => [recipient.userId, recipient]))
  const newArrivals = frozen.entries.map(thawEntry)

  let sentSome = false
  for (const line of await store.listDeliveries(edition.id)) {
    const now = deps.now()
    if (line.status === 'sending') {
      const claimedAt = line.claimedAt ? new Date(line.claimedAt).getTime() : 0
      if (now.getTime() - claimedAt >= RETRY_CLAIM_MS) {
        await store.finishDelivery(edition.id, line.userId, { status: 'refused', reason: 'interrupted', resendId: null }, now)
        continue
      }
      // Claimed before a stop: sent again with the same idempotency key
    } else if (line.status !== 'pending' || !await store.claimDelivery(edition.id, line.userId, now)) {
      continue
    }

    deps.markBusy()
    await store.extendLock(edition.id, token, new Date(now.getTime() + LOCK_MS))

    const person = people.get(line.userId)
    if (!person) {
      await store.finishDelivery(edition.id, line.userId, { status: 'skipped', reason: 'no_account', resendId: null }, deps.now())
      continue
    }

    const preference = await deps.preference(line.userId)
    // The line stays claimed: the next tick sends it
    if (preference.status !== 'ok') return { kind: 'waiting', reason: 'preferences_unavailable' }
    if (!preference.value.subscribed) {
      await store.finishDelivery(edition.id, line.userId, { status: 'skipped', reason: 'unsubscribed', resendId: null }, deps.now())
      continue
    }

    if (sentSome) await pause(SEND_GAP_MS)
    const email = buildDigestEmail({
      newArrivals,
      discoveries: frozen.discoveries,
      note: frozen.note,
      featured: frozen.featured,
      sendAt: new Date(edition.sendAt),
      displayName: person.displayName,
      unsubscribeToken: preference.value.token,
    })
    const result = await deps.send({
      to: person.email,
      subject: email.subject,
      html: email.html,
      text: email.text,
      headers: email.headers,
      kind: 'digest',
      accountId: line.userId,
      idempotencyKey: idempotencyKey(edition.id, line.userId),
    })
    sentSome = true

    if (result.status === 'not_configured') return { kind: 'waiting', reason: 'not_configured' }
    const outcome = result.status === 'sent'
      ? { status: 'sent' as const, reason: null, resendId: result.id }
      : { status: 'refused' as const, reason: result.reason, resendId: null }
    await store.finishDelivery(edition.id, line.userId, outcome, deps.now())
  }

  const lines = counts(await store.listDeliveries(edition.id))
  if (lines.open > 0) return { kind: 'waiting', reason: 'lines_open' }

  await store.setStatus(edition.id, ['sending'], 'sent', {
    sentCount: lines.sent,
    refusedCount: lines.refused,
    completedAt: deps.now().toISOString(),
  })
  console.log(`[EMAIL] digest of ${edition.sendAt} sent: sent=${lines.sent} refused=${lines.refused} skipped=${lines.skipped}`)
  return { kind: 'done', status: 'sent', sent: lines.sent, refused: lines.refused, skipped: lines.skipped }
}

/** The window is over while the edition was leaving: close the open lines, keep what left. */
async function close(deps: DigestSendDeps, edition: EditionRecord): Promise<TickOutcome> {
  const { store } = deps
  for (const line of await store.listDeliveries(edition.id)) {
    if (line.status === 'pending') {
      await store.finishDelivery(edition.id, line.userId, { status: 'refused', reason: 'window_closed', resendId: null }, deps.now())
    } else if (line.status === 'sending') {
      await store.finishDelivery(edition.id, line.userId, { status: 'refused', reason: 'interrupted', resendId: null }, deps.now())
    }
  }
  const lines = counts(await store.listDeliveries(edition.id))
  // Nobody got it: its titles wait for the next week
  const status = lines.sent > 0 ? 'sent' : 'missed'
  await store.setStatus(edition.id, ['sending'], status, {
    sentCount: lines.sent,
    refusedCount: lines.refused,
    completedAt: deps.now().toISOString(),
  })
  console.warn(`[EMAIL] digest of ${edition.sendAt} closed after its window: ${status}, sent=${lines.sent} refused=${lines.refused}`)
  return { kind: 'done', status, sent: lines.sent, refused: lines.refused, skipped: lines.skipped }
}
