/**
 * Where the editions of the Friday digest are kept (COURRIELS-2b): an
 * interface, so that the sending and the admin screen can be tested with a
 * simulated database, and its Supabase implementation (tables of migration
 * supabase/migrations/20261210_email_digest_editions.sql).
 *
 * - Read and written with the service-role key, on the server only.
 * - While the tables do not exist (migration not applied yet), every call
 *   throws DigestSetupMissing: the timer then does nothing and the admin
 *   screen says the setup is not finished.
 * - Nothing here stores or logs an address: deliveries name the account id.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseAdmin } from '@/lib/supabase'
import { isMissingTable } from './preferences'
import {
  EMPTY_ADJUSTMENTS,
  ENTRY_KEY_PATTERN,
  ADDED_KEY_PATTERN,
  MAX_EDITION_NOTE_LENGTH,
  type EditionAdjustments,
  type EditionRecord,
  type EditionStatus,
  type FrozenEdition,
  type MarkRow,
  type MarkType,
  type TitleMark,
} from './edition'
import type { TitleRef } from './digest'

export class DigestSetupMissing extends Error {
  constructor() {
    super('Digest tables are missing: migration 20261210_email_digest_editions not applied yet')
    this.name = 'DigestSetupMissing'
  }
}

export class DigestStoreError extends Error {
  constructor(action: string, code: string) {
    super(`Digest store: ${action} failed (${code})`)
    this.name = 'DigestStoreError'
  }
}

export type DeliveryStatus = 'pending' | 'sending' | 'sent' | 'refused' | 'skipped'

export interface DeliveryRow {
  userId: string
  status: DeliveryStatus
  /** Why it was refused or skipped (short code, never an address) */
  reason: string | null
  /** When it was claimed for sending, ISO */
  claimedAt: string | null
}

export interface DeliveryOutcome {
  status: 'sent' | 'refused' | 'skipped'
  reason: string | null
  resendId: string | null
}

export interface EditionUpdate {
  frozen?: FrozenEdition | null
  frozenAt?: string | null
  recipientCount?: number | null
  sentCount?: number
  refusedCount?: number
  completedAt?: string | null
}

export interface DigestStore {
  /** The edition of this Friday 17:00, or null when it has no row */
  getEdition(sendAt: Date): Promise<EditionRecord | null>
  /** The edition of this Friday 17:00, created (draft) when missing */
  ensureEdition(sendAt: Date): Promise<EditionRecord>
  /** Editions at or before this instant, latest first */
  listEditions(before: Date, limit: number): Promise<EditionRecord[]>
  /** Every mark, with the status and date of its edition */
  listMarks(): Promise<MarkRow[]>
  /** Lionel's choices and word */
  saveChoices(editionId: string, adjustments: EditionAdjustments, note: string): Promise<void>
  /** Change the status only from one of `from`: false when the edition was not in one of them */
  setStatus(editionId: string, from: readonly EditionStatus[], to: EditionStatus, update?: EditionUpdate): Promise<boolean>
  /** Add marks to an edition; existing ones are kept */
  addMarks(editionId: string, mark: MarkType, items: readonly TitleMark[]): Promise<void>
  /** Remove every mark of this type from an edition */
  deleteMarks(editionId: string, mark: MarkType): Promise<void>
  /** Take the sending lock until `until`, when nobody holds it at `now`: true when taken */
  acquireLock(editionId: string, token: string, now: Date, until: Date): Promise<boolean>
  /** Keep the lock (only its holder can) */
  extendLock(editionId: string, token: string, until: Date): Promise<void>
  releaseLock(editionId: string, token: string): Promise<void>
  listDeliveries(editionId: string): Promise<DeliveryRow[]>
  /** One pending line per person; a person who already has a line keeps it */
  addDeliveries(editionId: string, userIds: readonly string[]): Promise<void>
  /** Forget the lines never claimed (a freeze started again) */
  deletePendingDeliveries(editionId: string): Promise<void>
  /** pending → sending, only if still pending: true when this call claimed it */
  claimDelivery(editionId: string, userId: string, now: Date): Promise<boolean>
  finishDelivery(editionId: string, userId: string, outcome: DeliveryOutcome, now: Date): Promise<void>
}

// ─── Reading what the database holds ─────────────────────────────────────────

function stringList(value: unknown, pattern: RegExp): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && pattern.test(item)) : []
}

function titleRefs(value: unknown): TitleRef[] | null {
  if (!Array.isArray(value)) return null
  return value.flatMap((item): TitleRef[] => {
    if (!item || typeof item !== 'object') return []
    const { kind, id } = item as { kind?: unknown; id?: unknown }
    return (kind === 'film' || kind === 'series') && typeof id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(id) ? [{ kind, id }] : []
  })
}

/** Lionel's choices as stored (jsonb written by LEON only, read defensively). */
export function parseAdjustments(value: unknown): EditionAdjustments {
  if (!value || typeof value !== 'object') return EMPTY_ADJUSTMENTS
  const raw = value as { order?: unknown; added?: unknown; discoveries?: unknown; featured?: unknown; postponed?: unknown }
  return {
    order: Array.isArray(raw.order) ? stringList(raw.order, ENTRY_KEY_PATTERN) : null,
    added: stringList(raw.added, ADDED_KEY_PATTERN),
    discoveries: titleRefs(raw.discoveries),
    // « Le film de la semaine » (COURRIELS-2c): absent from adjustments saved before
    featured: typeof raw.featured === 'string' && ENTRY_KEY_PATTERN.test(raw.featured) ? raw.featured : null,
    // Titles held back for next week (COURRIELS-2c): absent from adjustments saved before
    postponed: stringList(raw.postponed, ENTRY_KEY_PATTERN),
  }
}

function parseFrozen(value: unknown): FrozenEdition | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<FrozenEdition>
  return {
    entries: Array.isArray(raw.entries) ? raw.entries : [],
    discoveries: Array.isArray(raw.discoveries) ? raw.discoveries : [],
    note: typeof raw.note === 'string' ? raw.note.slice(0, MAX_EDITION_NOTE_LENGTH * 4) : '',
    // Missing (frozen before COURRIELS-2c) stays missing: the email then makes LEON's choice
    ...(raw.featured === null || (typeof raw.featured === 'string' && ENTRY_KEY_PATTERN.test(raw.featured))
      ? { featured: raw.featured }
      : {}),
  }
}

interface EditionRow {
  id: string
  send_at: string
  status: EditionStatus
  adjustments: unknown
  note: string | null
  frozen: unknown
  recipient_count: number | null
  sent_count: number | null
  refused_count: number | null
  frozen_at: string | null
  completed_at: string | null
}

const EDITION_COLUMNS = 'id, send_at, status, adjustments, note, frozen, recipient_count, sent_count, refused_count, frozen_at, completed_at'

function toEdition(row: EditionRow): EditionRecord {
  return {
    id: row.id,
    sendAt: new Date(row.send_at).toISOString(),
    status: row.status,
    adjustments: parseAdjustments(row.adjustments),
    note: row.note ?? '',
    frozen: parseFrozen(row.frozen),
    recipientCount: row.recipient_count,
    sentCount: row.sent_count ?? 0,
    refusedCount: row.refused_count ?? 0,
    frozenAt: row.frozen_at,
    completedAt: row.completed_at,
  }
}

function adjustmentsJson(adjustments: EditionAdjustments): Record<string, unknown> {
  return {
    order: adjustments.order,
    added: adjustments.added,
    discoveries: adjustments.discoveries,
    featured: adjustments.featured,
    postponed: adjustments.postponed,
  }
}

interface DatabaseError {
  code?: string
  message?: string
}

function fail(action: string, error: DatabaseError | null | undefined): never {
  if (isMissingTable(error)) throw new DigestSetupMissing()
  throw new DigestStoreError(action, error?.code ?? 'unknown')
}

// ─── Supabase ────────────────────────────────────────────────────────────────

const EDITIONS = 'email_digest_editions'
const TITLES = 'email_digest_titles'
const DELIVERIES = 'email_digest_deliveries'

/** The store on LEON's database, with the service-role key. */
export function createSupabaseDigestStore(client: SupabaseClient = createSupabaseAdmin()): DigestStore {
  const db = client

  async function getEdition(sendAt: Date): Promise<EditionRecord | null> {
    const { data, error } = await db.from(EDITIONS).select(EDITION_COLUMNS).eq('send_at', sendAt.toISOString()).maybeSingle()
    if (error) fail('read edition', error)
    return data ? toEdition(data as EditionRow) : null
  }

  return {
    getEdition,

    async ensureEdition(sendAt) {
      const { error } = await db
        .from(EDITIONS)
        .upsert({ send_at: sendAt.toISOString() }, { onConflict: 'send_at', ignoreDuplicates: true })
      if (error) fail('create edition', error)
      const edition = await getEdition(sendAt)
      if (!edition) throw new DigestStoreError('create edition', 'not found after insert')
      return edition
    },

    async listEditions(before, limit) {
      const { data, error } = await db
        .from(EDITIONS)
        .select(EDITION_COLUMNS)
        .lte('send_at', before.toISOString())
        .order('send_at', { ascending: false })
        .limit(limit)
      if (error) fail('list editions', error)
      return ((data ?? []) as EditionRow[]).map(toEdition)
    },

    async listMarks() {
      const rows: MarkRow[] = []
      const pageSize = 1000
      for (let page = 0; page < 100; page++) {
        const from = page * pageSize
        const { data, error } = await db
          .from(TITLES)
          .select(`mark, kind, db_key, tmdb_key, edition_id, ${EDITIONS} ( status, send_at )`)
          .order('id')
          .range(from, from + pageSize - 1)
        if (error) fail('list marks', error)
        const batch = (data ?? []) as unknown as Array<{
          mark: MarkType
          kind: TitleMark['kind']
          db_key: string
          tmdb_key: string | null
          edition_id: string
          email_digest_editions: { status: EditionStatus; send_at: string } | null
        }>
        for (const row of batch) {
          if (!row.email_digest_editions) continue
          rows.push({
            mark: row.mark,
            kind: row.kind,
            dbKey: row.db_key,
            tmdbKey: row.tmdb_key,
            editionId: row.edition_id,
            editionStatus: row.email_digest_editions.status,
            editionSendAt: row.email_digest_editions.send_at,
          })
        }
        if (batch.length < pageSize) return rows
      }
      throw new DigestStoreError('list marks', 'too many rows')
    },

    async saveChoices(editionId, adjustments, note) {
      const { error } = await db
        .from(EDITIONS)
        .update({ adjustments: adjustmentsJson(adjustments), note })
        .eq('id', editionId)
      if (error) fail('save choices', error)
    },

    async setStatus(editionId, from, to, update = {}) {
      const values: Record<string, unknown> = { status: to }
      if (update.frozen !== undefined) values.frozen = update.frozen
      if (update.frozenAt !== undefined) values.frozen_at = update.frozenAt
      if (update.recipientCount !== undefined) values.recipient_count = update.recipientCount
      if (update.sentCount !== undefined) values.sent_count = update.sentCount
      if (update.refusedCount !== undefined) values.refused_count = update.refusedCount
      if (update.completedAt !== undefined) values.completed_at = update.completedAt
      const { data, error } = await db
        .from(EDITIONS)
        .update(values)
        .eq('id', editionId)
        .in('status', [...from])
        .select('id')
      if (error) fail('set status', error)
      return (data ?? []).length > 0
    },

    async addMarks(editionId, mark, items) {
      if (items.length === 0) return
      const rows = items.map((item) => ({
        edition_id: editionId,
        mark,
        kind: item.kind,
        db_key: item.dbKey,
        tmdb_key: item.tmdbKey,
      }))
      for (let start = 0; start < rows.length; start += 500) {
        const { error } = await db
          .from(TITLES)
          .upsert(rows.slice(start, start + 500), { onConflict: 'edition_id,mark,kind,db_key', ignoreDuplicates: true })
        if (error) fail('add marks', error)
      }
    },

    async deleteMarks(editionId, mark) {
      const { error } = await db.from(TITLES).delete().eq('edition_id', editionId).eq('mark', mark)
      if (error) fail('delete marks', error)
    },

    async acquireLock(editionId, token, now, until) {
      const { data, error } = await db
        .from(EDITIONS)
        .update({ lock_token: token, locked_until: until.toISOString() })
        .eq('id', editionId)
        .or(`locked_until.is.null,locked_until.lt."${now.toISOString()}"`)
        .select('id')
      if (error) fail('take lock', error)
      return (data ?? []).length > 0
    },

    async extendLock(editionId, token, until) {
      const { error } = await db
        .from(EDITIONS)
        .update({ locked_until: until.toISOString() })
        .eq('id', editionId)
        .eq('lock_token', token)
      if (error) fail('extend lock', error)
    },

    async releaseLock(editionId, token) {
      const { error } = await db
        .from(EDITIONS)
        .update({ lock_token: null, locked_until: null })
        .eq('id', editionId)
        .eq('lock_token', token)
      if (error) fail('release lock', error)
    },

    async listDeliveries(editionId) {
      const { data, error } = await db
        .from(DELIVERIES)
        .select('user_id, status, reason, claimed_at')
        .eq('edition_id', editionId)
        .order('user_id')
      if (error) fail('list deliveries', error)
      return ((data ?? []) as Array<{ user_id: string; status: DeliveryStatus; reason: string | null; claimed_at: string | null }>)
        .map((row) => ({ userId: row.user_id, status: row.status, reason: row.reason, claimedAt: row.claimed_at }))
    },

    async addDeliveries(editionId, userIds) {
      if (userIds.length === 0) return
      const { error } = await db
        .from(DELIVERIES)
        .upsert(userIds.map((userId) => ({ edition_id: editionId, user_id: userId })), {
          onConflict: 'edition_id,user_id',
          ignoreDuplicates: true,
        })
      if (error) fail('add deliveries', error)
    },

    async deletePendingDeliveries(editionId) {
      const { error } = await db.from(DELIVERIES).delete().eq('edition_id', editionId).eq('status', 'pending')
      if (error) fail('delete pending deliveries', error)
    },

    async claimDelivery(editionId, userId, now) {
      const { data, error } = await db
        .from(DELIVERIES)
        .update({ status: 'sending', claimed_at: now.toISOString() })
        .eq('edition_id', editionId)
        .eq('user_id', userId)
        .eq('status', 'pending')
        .select('user_id')
      if (error) fail('claim delivery', error)
      return (data ?? []).length > 0
    },

    async finishDelivery(editionId, userId, outcome, now) {
      const { error } = await db
        .from(DELIVERIES)
        .update({
          status: outcome.status,
          reason: outcome.reason,
          resend_id: outcome.resendId,
          finished_at: now.toISOString(),
        })
        .eq('edition_id', editionId)
        .eq('user_id', userId)
        .in('status', ['pending', 'sending'])
      if (error) fail('finish delivery', error)
    },
  }
}
