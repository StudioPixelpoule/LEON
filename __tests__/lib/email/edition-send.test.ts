/**
 * The Friday send of the digest (COURRIELS-2b), with a simulated clock, a
 * simulated database (memory-digest-store.ts) and a simulated Resend: no
 * email leaves, nothing is read from LEON's database.
 *
 * The simulated Resend behaves like the real one with an idempotency key:
 * the same key within 24 hours delivers once.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { CatalogueSnapshot, CatalogueFilm } from '@/lib/email/digest'
import type { OutgoingEmail, SendResult } from '@/lib/email/send'
import type { Recipient } from '@/lib/email/recipients'
import { computeProposal, summarizeMarks } from '@/lib/email/edition'
import { runDigestTick, type DigestSendDeps } from '@/lib/email/edition-send'
import type { EditionRecord } from '@/lib/email/edition'
import { MemoryDigestStore } from './memory-digest-store'

const FRIDAY = new Date('2026-12-11T22:00:00Z')
const NEXT_FRIDAY = new Date('2026-12-18T22:00:00Z')

const PEOPLE: Recipient[] = [
  { userId: 'u1', email: 'une@example.test', displayName: null },
  { userId: 'u2', email: 'deux@example.test', displayName: null },
  { userId: 'u3', email: 'trois@example.test', displayName: null },
]

function film(id: string, overrides: Partial<CatalogueFilm> = {}): CatalogueFilm {
  return {
    id,
    title: `Film ${id}`,
    year: 2020,
    posterUrl: `https://image.tmdb.org/t/p/w500/${id}.jpg`,
    rating: 8,
    addedAt: '2026-12-08T12:00:00+00:00',
    playable: true,
    identified: true,
    tmdbId: 1000 + id.charCodeAt(0),
    ...overrides,
  }
}

/** A catalogue with older well-rated films for « À découvrir » */
function catalogueWith(...films: CatalogueFilm[]): CatalogueSnapshot {
  const classics = ['p', 'q', 'r', 's'].map((id) => film(id, { addedAt: '2025-01-01T10:00:00+00:00' }))
  return { films: [...films, ...classics], series: [], episodes: [] }
}

class FakeResend {
  calls: OutgoingEmail[] = []
  /** Delivered emails, one per idempotency key */
  delivered = new Map<string, OutgoingEmail>()
  answer: (email: OutgoingEmail) => SendResult = () => ({ status: 'sent', id: `re_${this.calls.length}` })

  send = async (email: OutgoingEmail): Promise<SendResult> => {
    this.calls.push(email)
    const result = this.answer(email)
    if (result.status === 'sent') {
      const key = email.idempotencyKey ?? `${this.calls.length}`
      if (!this.delivered.has(key)) this.delivered.set(key, email)
    }
    return result
  }

  /** How many digests each address received */
  perAddress(): Record<string, number> {
    const counts: Record<string, number> = {}
    for (const email of Array.from(this.delivered.values())) counts[email.to] = (counts[email.to] ?? 0) + 1
    return counts
  }
}

let clock: Date
let store: MemoryDigestStore
let resend: FakeResend
let catalogue: CatalogueSnapshot
let unsubscribed: Set<string>
let busyEvents: number
let logs: string[]

function deps(overrides: Partial<DigestSendDeps> = {}): DigestSendDeps {
  return {
    now: () => clock,
    store,
    loadCatalogue: async () => catalogue,
    loadRecipients: async () => PEOPLE,
    preference: async (userId) => ({ status: 'ok', value: { subscribed: !unsubscribed.has(userId), token: userId.padEnd(64, 'a') } }),
    send: resend.send,
    markBusy: () => { busyEvents += 1 },
    pause: async () => {},
    ...overrides,
  }
}

beforeEach(() => {
  clock = new Date('2026-12-11T21:59:00Z')
  store = new MemoryDigestStore()
  resend = new FakeResend()
  catalogue = catalogueWith(film('a'), film('b'))
  unsubscribed = new Set()
  busyEvents = 0
  logs = []
  const record = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
  vi.spyOn(console, 'log').mockImplementation(record)
  vi.spyOn(console, 'warn').mockImplementation(record)
  vi.spyOn(console, 'error').mockImplementation(record)
})

describe('the Friday send', () => {
  it('does nothing at 16:59 and sends one email per person at 17:00', async () => {
    expect(await runDigestTick(deps())).toEqual({ kind: 'idle' })
    expect(resend.calls).toHaveLength(0)

    clock = new Date('2026-12-11T22:00:00Z')
    expect(await runDigestTick(deps())).toEqual({ kind: 'done', status: 'sent', sent: 3, refused: 0, skipped: 0 })
    expect(resend.perAddress()).toEqual({ 'une@example.test': 1, 'deux@example.test': 1, 'trois@example.test': 1 })

    const edition = store.editionAt(FRIDAY)!
    expect(edition).toMatchObject({ status: 'sent', recipientCount: 3, sentCount: 3, refusedCount: 0 })
    expect(edition.frozen?.entries.map((entry) => entry.id)).toEqual(['a', 'b'])
    expect(store.linesOf(edition.id).map((line) => line.status)).toEqual(['sent', 'sent', 'sent'])
    expect(busyEvents).toBeGreaterThanOrEqual(3)
  })

  it('names the account, never the address, in the logs; one email per person with its own token', async () => {
    clock = new Date('2026-12-11T22:00:30Z')
    await runDigestTick(deps())
    expect(logs.join('\n')).not.toMatch(/@example\.test/)
    expect(resend.calls.map((email) => email.accountId)).toEqual(['u1', 'u2', 'u3'])
    expect(resend.calls[0].headers?.['List-Unsubscribe']).toContain('u1')
    expect(new Set(resend.calls.map((email) => email.idempotencyKey)).size).toBe(3)
  })

  it('sends nothing a second time once sent', async () => {
    clock = new Date('2026-12-11T22:00:00Z')
    await runDigestTick(deps())
    clock = new Date('2026-12-11T22:01:00Z')
    expect(await runDigestTick(deps())).toEqual({ kind: 'idle' })
    expect(resend.calls).toHaveLength(3)
  })

  it('skips who unsubscribed and journals a refusal with its reason', async () => {
    unsubscribed.add('u2')
    resend.answer = (email) => (email.accountId === 'u3' ? { status: 'refused', reason: 'invalid' } : { status: 'sent', id: 're_1' })
    clock = new Date('2026-12-11T22:00:00Z')
    expect(await runDigestTick(deps())).toEqual({ kind: 'done', status: 'sent', sent: 1, refused: 1, skipped: 1 })

    const edition = store.editionAt(FRIDAY)!
    expect(store.linesOf(edition.id)).toEqual([
      expect.objectContaining({ userId: 'u1', status: 'sent', reason: null }),
      expect.objectContaining({ userId: 'u2', status: 'skipped', reason: 'unsubscribed' }),
      expect.objectContaining({ userId: 'u3', status: 'refused', reason: 'invalid' }),
    ])
    expect(edition).toMatchObject({ sentCount: 1, refusedCount: 1 })
  })

  it('sends nothing when nothing is new', async () => {
    catalogue = catalogueWith()
    clock = new Date('2026-12-11T22:00:00Z')
    expect(await runDigestTick(deps())).toEqual({ kind: 'nothing_new' })
    expect(resend.calls).toHaveLength(0)
    expect(store.editionAt(FRIDAY)?.status).toBe('nothing_new')
  })

  it('sends nothing for a suspended week, and announces its titles the week after', async () => {
    store.seedEdition(FRIDAY, { status: 'suspended' })
    clock = new Date('2026-12-11T22:00:00Z')
    expect(await runDigestTick(deps())).toEqual({ kind: 'idle' })
    expect(resend.calls).toHaveLength(0)

    clock = new Date('2026-12-18T22:00:00Z')
    await runDigestTick(deps())
    expect(store.editionAt(NEXT_FRIDAY)?.frozen?.entries.map((entry) => entry.id)).toEqual(['a', 'b'])
  })

  it('sends Lionel’s order and word', async () => {
    store.seedEdition(FRIDAY, {
      adjustments: { order: ['film:a', 'film:b'], added: [], discoveries: null, featured: null, postponed: [] },
      note: 'Belle soirée !',
    })
    clock = new Date('2026-12-11T22:00:00Z')
    await runDigestTick(deps())
    const email = resend.calls[0]
    expect(email.text.indexOf('Film a')).toBeLessThan(email.text.indexOf('Film b'))
    expect(email.text).toContain('Belle soirée !')
  })

  it('freezes the film of the week and greets each person by their own first name (COURRIELS-2c)', async () => {
    catalogue = catalogueWith(film('a', { backdropUrl: 'https://image.tmdb.org/t/p/original/a-wide.jpg' }), film('b'))
    const named: Recipient[] = [
      { userId: 'u1', email: 'une@example.test', displayName: 'Marie' },
      { userId: 'u2', email: 'deux@example.test', displayName: 'deux@example.test' },
    ]
    clock = new Date('2026-12-11T22:00:00Z')
    await runDigestTick(deps({ loadRecipients: async () => named }))

    expect(store.editionAt(FRIDAY)?.frozen?.featured).toBe('film:a')
    expect(resend.calls.map((email) => email.subject)).toEqual([
      'Cette semaine sur LEON : 2 nouveautés, dont Film a',
      'Cette semaine sur LEON : 2 nouveautés, dont Film a',
    ])
    expect(resend.calls.find((email) => email.to === 'une@example.test')?.text).toContain('\nSalut Marie,\n')
    expect(resend.calls.find((email) => email.to === 'deux@example.test')?.text).toContain('\nSalut,\n')
    expect(resend.calls[0].html).toContain('Vendredi 11 décembre')
  })
})

describe('a title postponed to next week (COURRIELS-2c)', () => {
  const postpone = (keys: string[], values: Partial<EditionRecord> = {}) => store.seedEdition(FRIDAY, {
    ...values,
    adjustments: { order: null, added: [], discoveries: null, featured: null, postponed: keys, ...values.adjustments },
  })

  it('leaves this week unmarked, then comes back first the next week', async () => {
    postpone(['film:a'])
    clock = new Date('2026-12-11T22:00:00Z')
    await runDigestTick(deps())
    expect(store.editionAt(FRIDAY)?.frozen?.entries.map((entry) => entry.id)).toEqual(['b'])
    expect(resend.calls[0].text).not.toContain('fiche=a\n')
    // Only b is remembered as announced: a stays « to announce »
    expect(store.marks.filter((mark) => mark.mark === 'announced').map((mark) => mark.dbKey)).toEqual(['b'])

    // A newer title arrives during the week: the postponed one still comes first
    catalogue = catalogueWith(film('a'), film('b'), film('c', { addedAt: '2026-12-15T12:00:00+00:00' }))
    resend.calls = []
    clock = new Date('2026-12-18T22:00:00Z')
    await runDigestTick(deps())
    expect(store.editionAt(NEXT_FRIDAY)?.frozen?.entries.map((entry) => entry.id)).toEqual(['a', 'c'])
    expect(resend.calls[0].text.indexOf('Film a')).toBeLessThan(resend.calls[0].text.indexOf('Film c'))
  })

  it('cannot be the film of the week: LEON makes its own choice again', async () => {
    catalogue = catalogueWith(
      film('a', { rating: 9, backdropUrl: 'https://image.tmdb.org/t/p/original/a-wide.jpg' }),
      film('b', { rating: 6, backdropUrl: 'https://image.tmdb.org/t/p/original/b-wide.jpg' }),
    )
    postpone(['film:a'], { adjustments: { order: null, added: [], discoveries: null, featured: 'film:a', postponed: ['film:a'] } })
    clock = new Date('2026-12-11T22:00:00Z')
    await runDigestTick(deps())
    expect(store.editionAt(FRIDAY)?.frozen?.featured).toBe('film:b')
    expect(resend.calls[0].subject).toBe('Cette semaine sur LEON : Film b')
  })

  it('makes a week with every title postponed a week with nothing new, and nothing leaves', async () => {
    postpone(['film:a', 'film:b'])
    clock = new Date('2026-12-11T22:00:00Z')
    expect(await runDigestTick(deps())).toEqual({ kind: 'nothing_new' })
    expect(resend.calls).toHaveLength(0)
    expect(store.marks).toHaveLength(0)

    clock = new Date('2026-12-18T22:00:00Z')
    await runDigestTick(deps())
    expect(store.editionAt(NEXT_FRIDAY)?.frozen?.entries.map((entry) => entry.id)).toEqual(['a', 'b'])
  })

  it('keeps the postponements of a suspended week: they come first the week after', async () => {
    postpone(['film:a'], { status: 'suspended' })
    clock = new Date('2026-12-11T22:00:00Z')
    expect(await runDigestTick(deps())).toEqual({ kind: 'idle' })
    expect(resend.calls).toHaveLength(0)

    catalogue = catalogueWith(film('a'), film('b'), film('c', { addedAt: '2026-12-15T12:00:00+00:00' }))
    clock = new Date('2026-12-18T22:00:00Z')
    await runDigestTick(deps())
    // a first (postponed), then the others latest first
    expect(store.editionAt(NEXT_FRIDAY)?.frozen?.entries.map((entry) => entry.id)).toEqual(['a', 'c', 'b'])
  })
})

describe('LEON stopped at 17:00', () => {
  it('sends when it restarts at 17:20', async () => {
    clock = new Date('2026-12-11T22:20:00Z')
    expect(await runDigestTick(deps())).toMatchObject({ kind: 'done', status: 'sent', sent: 3 })
  })

  it('sends when it restarts on Saturday', async () => {
    clock = new Date('2026-12-12T18:00:00Z')
    expect(await runDigestTick(deps())).toMatchObject({ kind: 'done', status: 'sent', sent: 3 })
  })

  it('sends nothing on Sunday: missed, and its titles wait for the next week', async () => {
    // The screen was opened during the week: the edition has a row
    store.seedEdition(FRIDAY)
    clock = new Date('2026-12-13T15:00:00Z')
    expect(await runDigestTick(deps())).toEqual({ kind: 'missed' })
    expect(resend.calls).toHaveLength(0)
    expect(store.editionAt(FRIDAY)?.status).toBe('missed')

    clock = new Date('2026-12-18T22:00:00Z')
    expect(await runDigestTick(deps())).toMatchObject({ kind: 'done', sent: 3 })
    expect(store.editionAt(NEXT_FRIDAY)?.frozen?.entries.map((entry) => entry.id)).toEqual(['a', 'b'])
  })

  it('does nothing on Sunday when the edition never had a row', async () => {
    clock = new Date('2026-12-13T15:00:00Z')
    expect(await runDigestTick(deps())).toEqual({ kind: 'missed' })
    expect(store.editions.size).toBe(0)
  })
})

describe('a stop in the middle of the sending', () => {
  it('goes on where it stopped: nobody gets the digest twice', async () => {
    // LEON stops after the second email left, before its line was written
    store.failOn = { method: 'finishDelivery', call: 2 }
    clock = new Date('2026-12-11T22:00:00Z')
    await expect(runDigestTick(deps())).rejects.toThrow('simulated stop')
    const edition = store.editionAt(FRIDAY)!
    expect(edition.status).toBe('sending')
    expect(store.linesOf(edition.id).map((line) => line.status)).toEqual(['sent', 'sending', 'pending'])

    // Restart a few minutes later
    clock = new Date('2026-12-11T22:07:00Z')
    expect(await runDigestTick(deps())).toMatchObject({ kind: 'done', status: 'sent', sent: 3 })
    // The interrupted email was asked again with the same key: Resend delivered it once
    expect(resend.calls.filter((email) => email.accountId === 'u2')).toHaveLength(2)
    expect(resend.perAddress()).toEqual({ 'une@example.test': 1, 'deux@example.test': 1, 'trois@example.test': 1 })
  })

  it('resumes a sending stopped during the freeze, before any email', async () => {
    store.failOn = { method: 'setStatus', call: 1 }
    clock = new Date('2026-12-11T22:00:00Z')
    await expect(runDigestTick(deps())).rejects.toThrow('simulated stop')
    expect(store.editionAt(FRIDAY)?.status).toBe('draft')

    clock = new Date('2026-12-11T22:02:00Z')
    expect(await runDigestTick(deps())).toMatchObject({ kind: 'done', sent: 3 })
    expect(resend.perAddress()).toEqual({ 'une@example.test': 1, 'deux@example.test': 1, 'trois@example.test': 1 })
    // Announced once, not twice
    const announced = store.marks.filter((mark) => mark.mark === 'announced')
    expect(announced.map((mark) => mark.dbKey).sort()).toEqual(['a', 'b'])
  })

  it('closes a sending still open on Sunday with what left', async () => {
    store.failOn = { method: 'finishDelivery', call: 2 }
    clock = new Date('2026-12-11T22:00:00Z')
    await expect(runDigestTick(deps())).rejects.toThrow()

    clock = new Date('2026-12-13T06:00:00Z')
    expect(await runDigestTick(deps())).toMatchObject({ kind: 'done', status: 'sent', sent: 1, refused: 2 })
    const lines = store.linesOf(store.editionAt(FRIDAY)!.id)
    expect(lines.map((line) => line.reason)).toEqual([null, 'interrupted', 'window_closed'])
  })

  it('waits for Resend when no key is set, without losing anyone', async () => {
    let configured = false
    resend.answer = () => (configured ? { status: 'sent', id: 're_x' } : { status: 'not_configured' })
    clock = new Date('2026-12-11T22:00:00Z')
    expect(await runDigestTick(deps())).toEqual({ kind: 'waiting', reason: 'not_configured' })

    configured = true
    clock = new Date('2026-12-11T22:30:00Z')
    expect(await runDigestTick(deps())).toMatchObject({ kind: 'done', sent: 3 })
    expect(resend.perAddress()).toEqual({ 'une@example.test': 1, 'deux@example.test': 1, 'trois@example.test': 1 })
  })
})

describe('two starts at the same time', () => {
  it('only one sends, thanks to the lock in the database', async () => {
    clock = new Date('2026-12-11T22:00:00Z')
    store.seedEdition(FRIDAY)
    const [first, second] = await Promise.all([runDigestTick(deps()), runDigestTick(deps())])
    expect([first.kind, second.kind].sort()).toEqual(['done', 'locked'])
    expect(resend.calls).toHaveLength(3)
  })

  it('a lock left by a stopped LEON expires after 10 minutes', async () => {
    clock = new Date('2026-12-11T22:00:00Z')
    const edition = store.seedEdition(FRIDAY)
    await store.acquireLock(edition.id, 'stopped', clock, new Date(clock.getTime() + 10 * 60_000))

    clock = new Date('2026-12-11T22:05:00Z')
    expect(await runDigestTick(deps())).toEqual({ kind: 'locked' })
    clock = new Date('2026-12-11T22:11:00Z')
    expect(await runDigestTick(deps())).toMatchObject({ kind: 'done', sent: 3 })
  })
})

describe('what was announced', () => {
  it('is never announced again, even recreated in the database', async () => {
    clock = new Date('2026-12-11T22:00:00Z')
    await runDigestTick(deps())

    // Film a recreated under a new id, same TMDB id; film c converted on Monday
    catalogue = catalogueWith(film('a2', { tmdbId: film('a').tmdbId }), film('b'), film('c', { addedAt: '2026-12-09T12:00:00+00:00' }))
    const marks = summarizeMarks(await store.listMarks(), NEXT_FRIDAY)
    expect(computeProposal(catalogue, marks).map((entry) => entry.id)).toEqual(['c'])
  })

  it('a title Lionel removed never leaves', async () => {
    const edition = store.seedEdition(FRIDAY)
    await store.addMarks(edition.id, 'removed', [{ kind: 'film', dbKey: 'b', tmdbKey: String(film('b').tmdbId) }])
    clock = new Date('2026-12-11T22:00:00Z')
    await runDigestTick(deps())
    expect(store.editionAt(FRIDAY)?.frozen?.entries.map((entry) => entry.id)).toEqual(['a'])

    clock = new Date('2026-12-18T22:00:00Z')
    expect(await runDigestTick(deps())).toEqual({ kind: 'nothing_new' })
  })
})
