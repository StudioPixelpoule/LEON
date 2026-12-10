/**
 * A simulated database for the digest tests (COURRIELS-2b): the
 * DigestStore of lib/email/edition-store.ts, in memory, with the same rules
 * as the migration:
 * - one edition per Friday 17:00 (send_at unique);
 * - one mark per edition, type, kind and title;
 * - one delivery line per edition and person (primary key): a second one is
 *   ignored, never added;
 * - the lock is taken only when free or expired;
 * - every call waits one turn of the event loop, so that two starts running
 *   together interleave as they would against the database.
 * `failOn` makes one call throw, to play a stop of LEON in the middle.
 */

import type { DeliveryOutcome, DeliveryRow, DigestStore, EditionUpdate } from '@/lib/email/edition-store'
import {
  EMPTY_ADJUSTMENTS,
  type EditionAdjustments,
  type EditionRecord,
  type EditionStatus,
  type MarkRow,
  type MarkType,
  type TitleMark,
} from '@/lib/email/edition'

interface StoredMark extends TitleMark {
  editionId: string
  mark: MarkType
}

interface StoredLine extends DeliveryRow {
  resendId: string | null
}

export class MemoryDigestStore implements DigestStore {
  editions = new Map<string, EditionRecord & { lockToken: string | null; lockedUntil: number | null }>()
  marks: StoredMark[] = []
  deliveries = new Map<string, Map<string, StoredLine>>()
  /** Name of a method that throws on its n-th call (1 = the next one) */
  failOn: { method: keyof DigestStore; call: number } | null = null
  private calls = new Map<string, number>()
  private nextId = 1

  private async turn(method: keyof DigestStore): Promise<void> {
    await Promise.resolve()
    const count = (this.calls.get(method) ?? 0) + 1
    this.calls.set(method, count)
    if (this.failOn && this.failOn.method === method && this.failOn.call === count) {
      this.failOn = null
      throw new Error(`simulated stop in ${method}`)
    }
  }

  private find(sendAt: Date) {
    return Array.from(this.editions.values()).find((edition) => edition.sendAt === sendAt.toISOString()) ?? null
  }

  private copy(edition: EditionRecord): EditionRecord {
    return JSON.parse(JSON.stringify({
      id: edition.id,
      sendAt: edition.sendAt,
      status: edition.status,
      adjustments: edition.adjustments,
      note: edition.note,
      frozen: edition.frozen,
      recipientCount: edition.recipientCount,
      sentCount: edition.sentCount,
      refusedCount: edition.refusedCount,
      frozenAt: edition.frozenAt,
      completedAt: edition.completedAt,
    }))
  }

  /** Test helper: an edition written directly. */
  seedEdition(sendAt: Date, values: Partial<EditionRecord> = {}): EditionRecord {
    const id = `edition-${this.nextId++}`
    const record = {
      id,
      sendAt: sendAt.toISOString(),
      status: 'draft' as EditionStatus,
      adjustments: EMPTY_ADJUSTMENTS,
      note: '',
      frozen: null,
      recipientCount: null,
      sentCount: 0,
      refusedCount: 0,
      frozenAt: null,
      completedAt: null,
      ...values,
      lockToken: null,
      lockedUntil: null,
    }
    this.editions.set(id, record)
    return this.copy(record)
  }

  /** Test helper: the edition of this Friday, as stored. */
  editionAt(sendAt: Date): EditionRecord | null {
    const edition = this.find(sendAt)
    return edition ? this.copy(edition) : null
  }

  /** Test helper: the delivery lines of an edition. */
  linesOf(editionId: string): StoredLine[] {
    return Array.from(this.deliveries.get(editionId)?.values() ?? [])
  }

  async getEdition(sendAt: Date) {
    await this.turn('getEdition')
    const edition = this.find(sendAt)
    return edition ? this.copy(edition) : null
  }

  async ensureEdition(sendAt: Date) {
    await this.turn('ensureEdition')
    return this.find(sendAt) ? this.copy(this.find(sendAt)!) : this.seedEdition(sendAt)
  }

  async listEditions(before: Date, limit: number) {
    await this.turn('listEditions')
    return Array.from(this.editions.values())
      .filter((edition) => new Date(edition.sendAt).getTime() <= before.getTime())
      .sort((a, b) => b.sendAt.localeCompare(a.sendAt))
      .slice(0, limit)
      .map((edition) => this.copy(edition))
  }

  async listMarks(): Promise<MarkRow[]> {
    await this.turn('listMarks')
    return this.marks.flatMap((mark) => {
      const edition = this.editions.get(mark.editionId)
      return edition ? [{ ...mark, editionStatus: edition.status, editionSendAt: edition.sendAt }] : []
    })
  }

  async saveChoices(editionId: string, adjustments: EditionAdjustments, note: string) {
    await this.turn('saveChoices')
    const edition = this.editions.get(editionId)
    if (!edition) throw new Error('unknown edition')
    edition.adjustments = JSON.parse(JSON.stringify(adjustments))
    if (Array.from(note).length > 500) throw new Error('note over 500 characters (check constraint)')
    edition.note = note
  }

  async setStatus(editionId: string, from: readonly EditionStatus[], to: EditionStatus, update: EditionUpdate = {}) {
    await this.turn('setStatus')
    const edition = this.editions.get(editionId)
    if (!edition || !from.includes(edition.status)) return false
    edition.status = to
    if (update.frozen !== undefined) edition.frozen = JSON.parse(JSON.stringify(update.frozen))
    if (update.frozenAt !== undefined) edition.frozenAt = update.frozenAt
    if (update.recipientCount !== undefined) edition.recipientCount = update.recipientCount
    if (update.sentCount !== undefined) edition.sentCount = update.sentCount
    if (update.refusedCount !== undefined) edition.refusedCount = update.refusedCount
    if (update.completedAt !== undefined) edition.completedAt = update.completedAt
    return true
  }

  async addMarks(editionId: string, mark: MarkType, items: readonly TitleMark[]) {
    await this.turn('addMarks')
    for (const item of items) {
      const exists = this.marks.some((stored) => stored.editionId === editionId && stored.mark === mark
        && stored.kind === item.kind && stored.dbKey === item.dbKey)
      if (!exists) this.marks.push({ editionId, mark, kind: item.kind, dbKey: item.dbKey, tmdbKey: item.tmdbKey })
    }
  }

  async deleteMarks(editionId: string, mark: MarkType) {
    await this.turn('deleteMarks')
    this.marks = this.marks.filter((stored) => !(stored.editionId === editionId && stored.mark === mark))
  }

  async acquireLock(editionId: string, token: string, now: Date, until: Date) {
    await this.turn('acquireLock')
    const edition = this.editions.get(editionId)
    if (!edition) return false
    if (edition.lockedUntil !== null && edition.lockedUntil >= now.getTime()) return false
    edition.lockToken = token
    edition.lockedUntil = until.getTime()
    return true
  }

  async extendLock(editionId: string, token: string, until: Date) {
    await this.turn('extendLock')
    const edition = this.editions.get(editionId)
    if (edition && edition.lockToken === token) edition.lockedUntil = until.getTime()
  }

  async releaseLock(editionId: string, token: string) {
    await this.turn('releaseLock')
    const edition = this.editions.get(editionId)
    if (edition && edition.lockToken === token) {
      edition.lockToken = null
      edition.lockedUntil = null
    }
  }

  async listDeliveries(editionId: string) {
    await this.turn('listDeliveries')
    return this.linesOf(editionId)
      .sort((a, b) => a.userId.localeCompare(b.userId))
      .map(({ userId, status, reason, claimedAt }) => ({ userId, status, reason, claimedAt }))
  }

  async addDeliveries(editionId: string, userIds: readonly string[]) {
    await this.turn('addDeliveries')
    const lines = this.deliveries.get(editionId) ?? new Map<string, StoredLine>()
    for (const userId of userIds) {
      // Primary key (edition_id, user_id): a second line is never added
      if (!lines.has(userId)) lines.set(userId, { userId, status: 'pending', reason: null, claimedAt: null, resendId: null })
    }
    this.deliveries.set(editionId, lines)
  }

  async deletePendingDeliveries(editionId: string) {
    await this.turn('deletePendingDeliveries')
    const lines = this.deliveries.get(editionId)
    if (!lines) return
    for (const [userId, line] of Array.from(lines)) if (line.status === 'pending') lines.delete(userId)
  }

  async claimDelivery(editionId: string, userId: string, now: Date) {
    await this.turn('claimDelivery')
    const line = this.deliveries.get(editionId)?.get(userId)
    if (!line || line.status !== 'pending') return false
    line.status = 'sending'
    line.claimedAt = now.toISOString()
    return true
  }

  async finishDelivery(editionId: string, userId: string, outcome: DeliveryOutcome) {
    await this.turn('finishDelivery')
    const line = this.deliveries.get(editionId)?.get(userId)
    if (!line || (line.status !== 'pending' && line.status !== 'sending')) return
    line.status = outcome.status
    line.reason = outcome.reason
    line.resendId = outcome.resendId
  }
}
