/**
 * « Ta demande est arrivée » (COURRIELS-3): the check, on an in-memory copy
 * of the requests, a fake catalogue, fake accounts and a fake Resend that
 * keeps the idempotency keys (as Resend does for 24 hours). No database,
 * no network: nothing is read, written or sent for real.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  MANUAL_GRACE_MS,
  RETRY_CLAIM_MS,
  idempotencyKey,
  recipientProblem,
  runRequestArrivedCheck,
  type ArrivalDeps,
  type PersonAnswer,
} from '@/lib/email/request-arrived'
import type { ArrivedTitle } from '@/lib/email/request-arrived-email'
import type { Candidates, TitleMatch } from '@/lib/email/request-arrived-match'
import type { ArrivalCatalogue, ArrivalRequest, ArrivalStore, NotifyOutcome } from '@/lib/email/request-arrived-store'
import type { OutgoingEmail, SendResult } from '@/lib/email/send'
import type { AuthAccount } from '@/lib/email/recipients'

const NOW = new Date('2026-12-11T15:00:00Z')
const LONG_AGO = '2026-12-01T10:00:00Z'

// ─── In-memory requests ──────────────────────────────────────────────────────

interface StoredRequest extends ArrivalRequest {
  notifyReason: string | null
  notifiedAt: string | null
  resendId: string | null
}

class MemoryStore implements ArrivalStore {
  rows = new Map<string, StoredRequest>()
  /** Set to make the next claim fail as if another process took the request */
  stolen = new Set<string>()

  add(request: Partial<StoredRequest> & { id: string }): StoredRequest {
    const row: StoredRequest = {
      userId: 'user-marie',
      tmdbId: 438631,
      mediaType: 'movie',
      title: 'Dune',
      year: 2021,
      posterUrl: 'https://image.tmdb.org/t/p/w500/request-poster.jpg',
      comment: null,
      status: 'pending',
      updatedAt: LONG_AGO,
      matchedKind: null,
      matchedId: null,
      notifyStatus: null,
      notifyClaimedAt: null,
      notifyReason: null,
      notifiedAt: null,
      resendId: null,
      ...request,
    }
    this.rows.set(row.id, row)
    return row
  }

  get(id: string): StoredRequest {
    return this.rows.get(id)!
  }

  async listPending() {
    return [...this.rows.values()].filter((row) => row.status === 'pending' && row.tmdbId !== null).map((row) => ({ ...row }))
  }

  async listToNotify() {
    return [...this.rows.values()]
      .filter((row) => row.status === 'added' && (row.notifyStatus === null || row.notifyStatus === 'sending'))
      .map((row) => ({ ...row }))
  }

  async markFound(id: string, match: TitleMatch, now: Date) {
    const row = this.get(id)
    if (row.status !== 'pending') return false
    Object.assign(row, { status: 'added', updatedAt: now.toISOString(), matchedKind: match.kind, matchedId: match.id })
    return true
  }

  async setMatch(id: string, match: TitleMatch) {
    Object.assign(this.get(id), { matchedKind: match.kind, matchedId: match.id })
  }

  async claim(id: string, now: Date) {
    const row = this.get(id)
    if (this.stolen.has(id) || row.status !== 'added' || row.notifyStatus !== null) return false
    Object.assign(row, { notifyStatus: 'sending', notifyClaimedAt: now.toISOString() })
    return true
  }

  async release(id: string) {
    const row = this.get(id)
    if (row.notifyStatus === 'sending') Object.assign(row, { notifyStatus: null, notifyClaimedAt: null })
  }

  async finish(id: string, outcome: NotifyOutcome, now: Date) {
    Object.assign(this.get(id), {
      notifyStatus: outcome.status,
      notifyReason: outcome.reason,
      resendId: outcome.resendId,
      notifiedAt: outcome.status === 'sent' ? now.toISOString() : null,
    })
  }
}

// ─── Fake catalogue ──────────────────────────────────────────────────────────

const DUNE: ArrivedTitle = {
  kind: 'film',
  id: 'film-dune',
  title: 'Dune',
  year: 2021,
  posterUrl: 'https://image.tmdb.org/t/p/w500/dune.jpg',
  backdropUrl: 'https://image.tmdb.org/t/p/original/dune-wide.jpg',
  overview: 'Paul Atreides, un jeune homme brillant, doit se rendre sur la planète la plus dangereuse de l’univers.',
  rating: 7.8,
  runtime: '2h 35min',
  seasons: null,
}

const SEVERANCE: ArrivedTitle = {
  kind: 'series',
  id: 'series-severance',
  title: 'Severance',
  year: 2022,
  posterUrl: 'https://image.tmdb.org/t/p/w500/severance.jpg',
  backdropUrl: 'https://image.tmdb.org/t/p/original/severance-wide.jpg',
  overview: 'Mark dirige une équipe dont les souvenirs ont été séparés chirurgicalement.',
  rating: 8.4,
  runtime: null,
  seasons: 2,
}

class FakeCatalogue implements ArrivalCatalogue {
  candidatesAnswer: Candidates | null = {
    films: [
      { id: 'film-dune', tmdbId: 438631, title: 'Dune', originalTitle: 'Dune', year: 2021, playable: true },
      { id: 'film-heat', tmdbId: 949, title: 'Heat', originalTitle: 'Heat', year: 1995, playable: false },
    ],
    series: [
      { id: 'series-severance', tmdbId: 95396, title: 'Severance', originalTitle: 'Severance', year: 2022, playableEpisodes: 9 },
      { id: 'series-paolo', tmdbId: 1234, title: 'Paolo', originalTitle: 'Paolo', year: 2024, playableEpisodes: 0 },
    ],
  }
  titles = new Map<string, ArrivedTitle>([['film:film-dune', DUNE], ['series:series-severance', SEVERANCE]])
  titleFails = false
  candidateCalls: number[][] = []

  async candidates(tmdbIds: readonly number[]) {
    this.candidateCalls.push([...tmdbIds])
    if (!this.candidatesAnswer) return null
    return {
      films: this.candidatesAnswer.films.filter((film) => film.tmdbId !== null && tmdbIds.includes(film.tmdbId)),
      series: this.candidatesAnswer.series.filter((item) => item.tmdbId !== null && tmdbIds.includes(item.tmdbId)),
    }
  }

  async title(match: TitleMatch) {
    if (this.titleFails) return 'error' as const
    return this.titles.get(`${match.kind}:${match.id}`) ?? null
  }
}

// ─── Fake accounts and Resend ────────────────────────────────────────────────

function account(id: string, extra: Partial<AuthAccount> = {}): AuthAccount {
  return {
    id,
    email: `${id}@example.test`,
    email_confirmed_at: '2026-01-01T00:00:00Z',
    last_sign_in_at: '2026-12-01T00:00:00Z',
    invited_at: null,
    banned_until: null,
    ...extra,
  }
}

class FakeResend {
  calls: OutgoingEmail[] = []
  /** Distinct emails Resend really sent: one per idempotency key */
  delivered = new Set<string>()
  answers: SendResult[] = []

  send = async (email: OutgoingEmail): Promise<SendResult> => {
    this.calls.push(email)
    const answer = this.answers.shift() ?? { status: 'sent', id: `resend-${this.calls.length}` }
    if (answer.status === 'sent') this.delivered.add(email.idempotencyKey ?? `no-key-${this.calls.length}`)
    return answer
  }
}

let store: MemoryStore
let catalogue: FakeCatalogue
let resend: FakeResend
let people: Map<string, PersonAnswer>
let clock: Date

function deps(extra: Partial<ArrivalDeps> = {}): ArrivalDeps {
  return {
    now: () => clock,
    store,
    catalogue,
    loadPerson: async (userId) => people.get(userId) ?? { status: 'missing' },
    send: resend.send,
    markBusy: () => {},
    pause: async () => {},
    ...extra,
  }
}

beforeEach(() => {
  store = new MemoryStore()
  catalogue = new FakeCatalogue()
  resend = new FakeResend()
  clock = NOW
  people = new Map<string, PersonAnswer>([
    ['user-marie', { status: 'ok', account: account('user-marie'), displayName: 'Marie' }],
    ['user-paul', { status: 'ok', account: account('user-paul'), displayName: 'Paul Martin' }],
  ])
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

// ─── Detection ───────────────────────────────────────────────────────────────

describe('detection of a request that became watchable', () => {
  it('a film: same TMDB id, watchable → added, title kept, one email to the person', async () => {
    store.add({ id: 'r-dune' })
    const outcome = await runRequestArrivedCheck(deps())

    expect(outcome).toMatchObject({ found: 1, sent: 1, refused: 0, skipped: 0, waiting: null })
    expect(store.get('r-dune')).toMatchObject({
      status: 'added', updatedAt: NOW.toISOString(), matchedKind: 'film', matchedId: 'film-dune',
      notifyStatus: 'sent', notifiedAt: NOW.toISOString(), resendId: 'resend-1',
    })
    expect(resend.calls).toHaveLength(1)
    const email = resend.calls[0]
    expect(email).toMatchObject({ to: 'user-marie@example.test', kind: 'request-arrived', accountId: 'user-marie', idempotencyKey: idempotencyKey('r-dune') })
    expect(email.subject).toBe('Ta demande est arrivée : Dune')
    expect(email.html).toContain('https://leon.direct/films?fiche=film-dune')
    expect(email.text).toContain('Salut Marie,')
    // Not one of a list: no unsubscribe headers
    expect(email.headers ?? {}).toEqual({})
  })

  it('a film whose conversion is not finished stays pending', async () => {
    store.add({ id: 'r-heat', tmdbId: 949, title: 'Heat' })
    const outcome = await runRequestArrivedCheck(deps())
    expect(outcome.found).toBe(0)
    expect(store.get('r-heat').status).toBe('pending')
    expect(resend.calls).toHaveLength(0)
  })

  it('a series: same TMDB id with a watchable episode → added', async () => {
    store.add({ id: 'r-sev', tmdbId: 95396, mediaType: 'tv', title: 'Severance', year: 2022 })
    await runRequestArrivedCheck(deps())
    expect(store.get('r-sev')).toMatchObject({ status: 'added', matchedKind: 'series', matchedId: 'series-severance', notifyStatus: 'sent' })
    expect(resend.calls[0].html).toContain('https://leon.direct/series?fiche=series-severance')
    expect(resend.calls[0].text).toContain('la série que tu as demandée est arrivée')
  })

  it('a series without any watchable episode stays pending', async () => {
    store.add({ id: 'r-paolo', tmdbId: 1234, mediaType: 'tv', title: 'Paolo' })
    await runRequestArrivedCheck(deps())
    expect(store.get('r-paolo').status).toBe('pending')
    expect(resend.calls).toHaveLength(0)
  })

  it('an empty type tries both: a series found by its TMDB id', async () => {
    store.add({ id: 'r-any', tmdbId: 95396, mediaType: null, title: 'Severance', year: null })
    await runRequestArrivedCheck(deps())
    expect(store.get('r-any')).toMatchObject({ status: 'added', matchedKind: 'series' })
  })

  it('an empty type tries both: a film found by its TMDB id', async () => {
    store.add({ id: 'r-any', tmdbId: 438631, mediaType: null })
    await runRequestArrivedCheck(deps())
    expect(store.get('r-any')).toMatchObject({ status: 'added', matchedKind: 'film' })
  })

  it('a type of film never takes a series with the same number, nor the reverse', async () => {
    catalogue.candidatesAnswer = {
      films: [{ id: 'film-x', tmdbId: 500, title: 'X', originalTitle: null, year: 2020, playable: true }],
      series: [{ id: 'series-y', tmdbId: 501, title: 'Y', originalTitle: null, year: 2020, playableEpisodes: 3 }],
    }
    store.add({ id: 'r-film', tmdbId: 501, mediaType: 'movie', title: 'Y' })
    store.add({ id: 'r-tv', tmdbId: 500, mediaType: 'tv', title: 'X' })
    await runRequestArrivedCheck(deps())
    expect(store.get('r-film').status).toBe('pending')
    expect(store.get('r-tv').status).toBe('pending')
  })

  it('a free message is never detected', async () => {
    store.add({ id: 'r-free', tmdbId: null, mediaType: null, title: 'Les films de Miyazaki', comment: 'Les films de Miyazaki' })
    await runRequestArrivedCheck(deps())
    expect(store.get('r-free').status).toBe('pending')
    expect(catalogue.candidateCalls).toEqual([])
  })

  it('an unreadable catalogue changes nothing and is said', async () => {
    catalogue.candidatesAnswer = null
    store.add({ id: 'r-dune' })
    const outcome = await runRequestArrivedCheck(deps())
    expect(outcome.waiting).toBe('catalogue_unavailable')
    expect(store.get('r-dune').status).toBe('pending')
    expect(resend.calls).toHaveLength(0)
  })
})

// ─── Several people ──────────────────────────────────────────────────────────

describe('several requests', () => {
  it('two people asked for the same title: each gets their own email', async () => {
    store.add({ id: 'r-marie' })
    store.add({ id: 'r-paul', userId: 'user-paul' })
    const outcome = await runRequestArrivedCheck(deps())

    expect(outcome).toMatchObject({ found: 2, sent: 2 })
    expect(resend.calls.map((email) => [email.to, email.idempotencyKey])).toEqual([
      ['user-marie@example.test', 'request-arrived-r-marie'],
      ['user-paul@example.test', 'request-arrived-r-paul'],
    ])
    expect(resend.calls[1].text).toContain('Salut Paul,')
  })

  it('the same person asked twice for the same title: one email', async () => {
    store.add({ id: 'r-1' })
    store.add({ id: 'r-2' })
    const outcome = await runRequestArrivedCheck(deps())
    expect(outcome).toMatchObject({ sent: 1, skipped: 1 })
    expect(store.get('r-2')).toMatchObject({ notifyStatus: 'skipped', notifyReason: 'duplicate' })
  })

  it('leaves a short gap between two emails (Resend: 2 a second)', async () => {
    const pauses: number[] = []
    store.add({ id: 'r-marie' })
    store.add({ id: 'r-paul', userId: 'user-paul' })
    await runRequestArrivedCheck(deps({ pause: async (ms) => { pauses.push(ms) } }))
    expect(pauses).toEqual([600])
  })
})

// ─── Added by Lionel ─────────────────────────────────────────────────────────

describe('a request Lionel marks « added » himself', () => {
  it('title found in the catalogue: the same email, with its sheet, once', async () => {
    store.add({ id: 'r-manual', status: 'added', updatedAt: LONG_AGO })
    await runRequestArrivedCheck(deps())
    expect(store.get('r-manual')).toMatchObject({ notifyStatus: 'sent', matchedKind: 'film', matchedId: 'film-dune' })
    expect(resend.calls[0].html).toContain('https://leon.direct/films?fiche=film-dune')

    // A second check, and a second marking after « Remettre en attente », send nothing more
    await runRequestArrivedCheck(deps())
    store.get('r-manual').status = 'pending'
    store.get('r-manual').status = 'added'
    await runRequestArrivedCheck(deps())
    expect(resend.calls).toHaveLength(1)
  })

  it('title not found: the email leaves anyway, with the request\'s title and poster, button to Films', async () => {
    store.add({ id: 'r-manual', status: 'added', tmdbId: 777, title: 'Un film introuvable', year: 1999 })
    await runRequestArrivedCheck(deps())

    expect(store.get('r-manual')).toMatchObject({ notifyStatus: 'sent', matchedKind: null })
    const email = resend.calls[0]
    expect(email.subject).toBe('Ta demande est arrivée : Un film introuvable')
    expect(email.html).toContain('href="https://leon.direct/films"')
    expect(email.html).not.toContain('fiche=')
    expect(email.html).toContain('https://image.tmdb.org/t/p/w342/request-poster.jpg')
  })

  it('a series not found: the button leads to Séries', async () => {
    store.add({ id: 'r-manual', status: 'added', tmdbId: 778, mediaType: 'tv', title: 'Une série introuvable' })
    await runRequestArrivedCheck(deps())
    expect(resend.calls[0].html).toContain('href="https://leon.direct/series"')
  })

  it('a title kept earlier and removed since: sent without its sheet', async () => {
    store.add({ id: 'r-gone', status: 'added', matchedKind: 'film', matchedId: 'film-gone' })
    await runRequestArrivedCheck(deps())
    expect(store.get('r-gone').notifyStatus).toBe('sent')
    expect(resend.calls[0].html).toContain('href="https://leon.direct/films"')
  })

  it('waits one minute after the marking, the time of « Annuler »', async () => {
    store.add({ id: 'r-manual', status: 'added', updatedAt: new Date(NOW.getTime() - 5_000).toISOString() })
    const first = await runRequestArrivedCheck(deps())
    expect(first.later).toBe(1)
    expect(store.get('r-manual').notifyStatus).toBeNull()
    expect(resend.calls).toHaveLength(0)

    clock = new Date(NOW.getTime() + MANUAL_GRACE_MS)
    await runRequestArrivedCheck(deps())
    expect(store.get('r-manual').notifyStatus).toBe('sent')
  })

  it('« Annuler » in time: put back pending, nothing leaves', async () => {
    store.add({ id: 'r-manual', status: 'added', updatedAt: new Date(NOW.getTime() - 5_000).toISOString() })
    await runRequestArrivedCheck(deps())
    store.get('r-manual').status = 'pending'
    store.get('r-manual').tmdbId = 949 // not watchable: stays pending
    clock = new Date(NOW.getTime() + 10 * MANUAL_GRACE_MS)
    await runRequestArrivedCheck(deps())
    expect(resend.calls).toHaveLength(0)
  })

  it('a free message marked added never gets an email', async () => {
    store.add({ id: 'r-free', status: 'added', tmdbId: null, mediaType: null, title: 'Plus de westerns svp', comment: 'Plus de westerns svp' })
    await runRequestArrivedCheck(deps())
    expect(store.get('r-free')).toMatchObject({ notifyStatus: 'skipped', notifyReason: 'free_message' })
    expect(resend.calls).toHaveLength(0)
  })
})

// ─── Never twice ─────────────────────────────────────────────────────────────

describe('never two emails for one request', () => {
  it('a restart in the middle of the sending sends again with the same key: Resend delivers it once', async () => {
    store.add({ id: 'r-dune' })
    // The process stops right after Resend took the email, before it is written as sent
    const crash = new Error('stopped')
    await expect(runRequestArrivedCheck(deps({
      send: async (email) => {
        await resend.send(email)
        throw crash
      },
    }))).rejects.toBe(crash)
    expect(store.get('r-dune')).toMatchObject({ status: 'added', notifyStatus: 'sending', notifyClaimedAt: NOW.toISOString() })

    // After the restart
    clock = new Date(NOW.getTime() + 10 * 60_000)
    await runRequestArrivedCheck(deps())

    expect(resend.calls.map((email) => email.idempotencyKey)).toEqual(['request-arrived-r-dune', 'request-arrived-r-dune'])
    expect(resend.delivered.size).toBe(1)
    expect(store.get('r-dune').notifyStatus).toBe('sent')

    await runRequestArrivedCheck(deps())
    expect(resend.calls).toHaveLength(2)
  })

  it('a reservation older than 23 hours is closed, never sent again', async () => {
    store.add({ id: 'r-old', status: 'added', notifyStatus: 'sending', notifyClaimedAt: new Date(NOW.getTime() - RETRY_CLAIM_MS).toISOString() })
    const outcome = await runRequestArrivedCheck(deps())
    expect(outcome.refused).toBe(1)
    expect(store.get('r-old')).toMatchObject({ notifyStatus: 'refused', notifyReason: 'interrupted' })
    expect(resend.calls).toHaveLength(0)
  })

  it('a request reserved by another process is left to it', async () => {
    store.add({ id: 'r-dune', status: 'added' })
    store.stolen.add('r-dune')
    await runRequestArrivedCheck(deps())
    expect(resend.calls).toHaveLength(0)
  })

  it('requests added before the launch (marked by the migration) never get an email', async () => {
    store.add({ id: 'r-old-1', status: 'added', notifyStatus: 'skipped', notifyReason: 'before_launch' })
    store.add({ id: 'r-old-2', status: 'added', tmdbId: 95396, mediaType: 'tv', notifyStatus: 'skipped', notifyReason: 'before_launch' })
    // Even put back pending and found again
    store.get('r-old-2').status = 'pending'
    const outcome = await runRequestArrivedCheck(deps())
    expect(outcome.found).toBe(1)
    expect(resend.calls).toHaveLength(0)
    expect(store.get('r-old-1').notifyReason).toBe('before_launch')
    expect(store.get('r-old-2')).toMatchObject({ status: 'added', notifyStatus: 'skipped', notifyReason: 'before_launch' })
  })
})

// ─── Who receives it ─────────────────────────────────────────────────────────

describe('only the confirmed account that asked', () => {
  it('a deleted account: skipped, reason no_account', async () => {
    store.add({ id: 'r-dune', userId: 'user-gone' })
    await runRequestArrivedCheck(deps())
    expect(store.get('r-dune')).toMatchObject({ notifyStatus: 'skipped', notifyReason: 'no_account' })
    expect(resend.calls).toHaveLength(0)
  })

  it('an account never confirmed (invitation waiting): skipped, reason not_confirmed', async () => {
    people.set('user-new', { status: 'ok', account: account('user-new', { email_confirmed_at: null, last_sign_in_at: null, invited_at: '2026-12-01T00:00:00Z' }), displayName: null })
    store.add({ id: 'r-dune', userId: 'user-new' })
    await runRequestArrivedCheck(deps())
    expect(store.get('r-dune')).toMatchObject({ notifyStatus: 'skipped', notifyReason: 'not_confirmed' })
    expect(resend.calls).toHaveLength(0)
  })

  it('an unreadable account: nothing is decided, the next check tries again', async () => {
    people.set('user-marie', { status: 'error' })
    store.add({ id: 'r-dune' })
    const outcome = await runRequestArrivedCheck(deps())
    expect(outcome.waiting).toBe('person_unavailable')
    expect(store.get('r-dune')).toMatchObject({ status: 'added', notifyStatus: null, notifyClaimedAt: null })
  })

  it('recipientProblem: test, suspended and address-less accounts', () => {
    expect(recipientProblem(account('a'), NOW)).toBeNull()
    expect(recipientProblem(account('e2e-user', { email: 'e2e-user@example.test' }), NOW)).toBe('test_account')
    expect(recipientProblem(account('a', { banned_until: '2027-01-01T00:00:00Z' }), NOW)).toBe('banned')
    expect(recipientProblem(account('a', { email: '' }), NOW)).toBe('no_address')
    // Signed in once without a confirmed address still counts as activated (same rule as Personnes)
    expect(recipientProblem(account('a', { email_confirmed_at: null }), NOW)).toBeNull()
  })

  it('leaves even if the person unsubscribed from the digest: the preference is never read', async () => {
    store.add({ id: 'r-dune' })
    // No preference dependency exists: the check only knows the account
    expect(Object.keys(deps())).not.toContain('preference')
    await runRequestArrivedCheck(deps())
    expect(resend.calls[0].html).not.toContain('désabonner')
    expect(resend.calls[0].text).toContain('Tu reçois ce courriel parce que tu as demandé ce titre sur LEON.')
  })
})

// ─── Resend ──────────────────────────────────────────────────────────────────

describe('Resend\'s answers', () => {
  it('a refusal (unauthorized, invalid) is written with its reason and never retried', async () => {
    resend.answers = [{ status: 'refused', reason: 'invalid' }]
    store.add({ id: 'r-dune' })
    const outcome = await runRequestArrivedCheck(deps())
    expect(outcome.refused).toBe(1)
    expect(store.get('r-dune')).toMatchObject({ notifyStatus: 'refused', notifyReason: 'invalid', notifiedAt: null })

    await runRequestArrivedCheck(deps())
    expect(resend.calls).toHaveLength(1)
  })

  it('Resend busy or unreachable: stays reserved, sent at the next check with the same key', async () => {
    resend.answers = [{ status: 'refused', reason: 'unavailable' }]
    store.add({ id: 'r-dune' })
    store.add({ id: 'r-paul', userId: 'user-paul' })
    const first = await runRequestArrivedCheck(deps())
    expect(first).toMatchObject({ waiting: 'resend_busy', sent: 0 })
    expect(store.get('r-dune').notifyStatus).toBe('sending')
    expect(store.get('r-paul').notifyStatus).toBeNull()

    await runRequestArrivedCheck(deps())
    expect(store.get('r-dune').notifyStatus).toBe('sent')
    expect(store.get('r-paul').notifyStatus).toBe('sent')
    expect(resend.calls.map((email) => email.idempotencyKey)).toEqual([
      'request-arrived-r-dune', 'request-arrived-r-dune', 'request-arrived-r-paul',
    ])
  })

  it('no Resend key: the reservation is given back, nothing is lost', async () => {
    resend.answers = [{ status: 'not_configured' }]
    store.add({ id: 'r-dune' })
    const outcome = await runRequestArrivedCheck(deps())
    expect(outcome.waiting).toBe('not_configured')
    expect(store.get('r-dune')).toMatchObject({ status: 'added', notifyStatus: null })

    await runRequestArrivedCheck(deps())
    expect(store.get('r-dune').notifyStatus).toBe('sent')
  })

  it('a catalogue unreadable when the email is built: given back for the next check', async () => {
    catalogue.titleFails = true
    store.add({ id: 'r-manual', status: 'added', matchedKind: 'film', matchedId: 'film-dune' })
    const outcome = await runRequestArrivedCheck(deps())
    expect(outcome.waiting).toBe('catalogue_unavailable')
    expect(store.get('r-manual').notifyStatus).toBeNull()
    expect(resend.calls).toHaveLength(0)
  })
})

describe('logs', () => {
  it('never carry an address nor a title', async () => {
    const lines: string[] = []
    for (const method of ['log', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(' ')) })
    }
    people.set('user-paul', { status: 'missing' })
    store.add({ id: 'r-dune' })
    store.add({ id: 'r-paul', userId: 'user-paul' })
    await runRequestArrivedCheck(deps())
    const all = lines.join('\n')
    expect(all).not.toMatch(/@/)
    expect(all).not.toContain('Dune')
  })
})
