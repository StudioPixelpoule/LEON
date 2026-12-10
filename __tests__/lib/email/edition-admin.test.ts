/**
 * What the Courriel screen asks of the digest (COURRIELS-2b): the screen
 * itself, « Enregistrer », « Revenir à la proposition de LEON », suspend and
 * resume, the preview. Simulated database and clock, nothing sent.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { CatalogueFilm, CatalogueSnapshot } from '@/lib/email/digest'
import { upcomingSentence, type DigestDraft } from '@/lib/admin-email'
import {
  buildDraftEmail,
  getDigestScreen,
  parseDraft,
  removedTitleCount,
  resetDigestDraft,
  saveDigestDraft,
  setDigestSuspended,
  type DigestAdminDeps,
} from '@/lib/email/edition-admin'
import { MemoryDigestStore } from './memory-digest-store'

/** Wednesday 9 December 2026: the edition being prepared is Friday 11, 17:00 */
const WEDNESDAY = new Date('2026-12-09T15:00:00Z')
const FRIDAY = '2026-12-11T22:00:00.000Z'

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

const CATALOGUE: CatalogueSnapshot = {
  films: [
    film('a', { addedAt: '2026-12-07T12:00:00+00:00' }),
    film('b', { addedAt: '2026-12-08T12:00:00+00:00' }),
    ...['p', 'q', 'r', 's'].map((id) => film(id, { addedAt: '2025-01-01T10:00:00+00:00' })),
  ],
  series: [],
  episodes: [],
}

let store: MemoryDigestStore
let deps: DigestAdminDeps

function draft(values: Partial<DigestDraft> = {}): DigestDraft {
  return { sendAt: FRIDAY, order: ['film:b', 'film:a'], removed: [], added: [], discoveries: [], note: '', featured: null, postponed: [], ...values }
}

beforeEach(() => {
  store = new MemoryDigestStore()
  deps = { store, loadCatalogue: async () => CATALOGUE, countRecipients: async () => 5 }
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

async function screen() {
  const answer = await getDigestScreen(WEDNESDAY, deps)
  if (!answer.ok) throw new Error(answer.failure)
  return answer.value
}

describe('the screen', () => {
  it('shows LEON’s proposal for next Friday without writing anything', async () => {
    const view = await screen()
    expect(view.edition).toMatchObject({ sendAt: FRIDAY, status: 'draft', adjusted: false, recipients: 5, removedCount: 0 })
    expect(view.edition.entries.map((entry) => entry.key)).toEqual(['film:b', 'film:a'])
    expect(view.edition.discoveries).toHaveLength(3)
    expect(view.edition.entries[0].posterUrl).toContain('/w92/')
    expect(view.recent).toBeNull()
    expect(store.editions.size).toBe(0)
  })

  it('shows the week just sent until Saturday’s end, with the history', async () => {
    store.seedEdition(new Date('2026-12-04T22:00:00Z'), { status: 'nothing_new' })
    store.seedEdition(new Date(FRIDAY), {
      status: 'sent',
      sentCount: 5,
      refusedCount: 1,
      completedAt: '2026-12-11T22:01:00.000Z',
      frozen: { entries: [], discoveries: [], note: '' },
    })
    const answer = await getDigestScreen(new Date('2026-12-12T15:00:00Z'), deps)
    if (!answer.ok) throw new Error('unexpected')
    expect(answer.value.recent).toMatchObject({ status: 'sent', sent: 5, refused: 1 })
    expect(answer.value.edition.sendAt).toBe('2026-12-18T22:00:00.000Z')
    expect(answer.value.history.map((item) => item.status)).toEqual(['sent', 'nothing_new'])

    const sunday = await getDigestScreen(new Date('2026-12-13T15:00:00Z'), deps)
    expect(sunday.ok && sunday.value.recent).toBeNull()
  })

  it('answers unavailable when the catalogue cannot be read', async () => {
    deps.loadCatalogue = async () => null
    expect(await getDigestScreen(WEDNESDAY, deps)).toEqual({ ok: false, failure: 'unavailable' })
  })
})

describe('Enregistrer', () => {
  it('keeps a new order and a word, and marks a removed title for good', async () => {
    const saved = await saveDigestDraft(WEDNESDAY, draft({ order: ['film:a'], removed: ['film:b'], note: 'Bonne semaine' }), deps)
    expect(saved).toEqual({ ok: true, value: null })

    const view = await screen()
    expect(view.edition.entries.map((entry) => entry.key)).toEqual(['film:a'])
    expect(view.edition).toMatchObject({ note: 'Bonne semaine', adjusted: true, removedCount: 1 })
    expect(store.marks).toEqual([expect.objectContaining({ mark: 'removed', kind: 'film', dbKey: 'b' })])
  })

  it('keeps no order when it equals LEON’s (the edition stays recomputed)', async () => {
    await saveDigestDraft(WEDNESDAY, draft(), deps)
    expect(store.editionAt(new Date(FRIDAY))?.adjustments.order).toBeNull()
  })

  it('adds a title of the catalogue in the chosen place', async () => {
    await saveDigestDraft(WEDNESDAY, draft({ order: ['film:b', 'film:p', 'film:a'], added: ['film:p'] }), deps)
    const view = await screen()
    expect(view.edition.entries.map((entry) => [entry.key, entry.pick])).toEqual([
      ['film:b', false], ['film:p', true], ['film:a', false],
    ])
  })

  it('keeps the film of the week Lionel chose, and the preview shows it (COURRIELS-2c)', async () => {
    const wide = { ...CATALOGUE, films: CATALOGUE.films.map((item) => ({ ...item, backdropUrl: `https://image.tmdb.org/t/p/original/${item.id}-wide.jpg` })) }
    deps.loadCatalogue = async () => wide
    // Films a and b are rated the same: LEON takes the first, b
    expect((await screen()).edition.entries.map((entry) => [entry.key, entry.wide])).toEqual([['film:b', true], ['film:a', true]])

    await saveDigestDraft(WEDNESDAY, draft({ featured: 'film:a' }), deps)
    expect(store.editionAt(new Date(FRIDAY))?.adjustments.featured).toBe('film:a')
    const view = await screen()
    expect(view.edition).toMatchObject({ featured: 'film:a', adjusted: true })

    const answer = await buildDraftEmail(WEDNESDAY, draft({ featured: view.edition.featured }), 'f'.repeat(64), deps, 'Lionel')
    if (!answer.ok || answer.value.empty) throw new Error('unexpected')
    expect(answer.value.email.subject).toBe('Cette semaine sur LEON : 2 nouveautés, dont Film a')
    expect(answer.value.email.html).toContain('Salut Lionel,')
  })

  it('postpones a title, then cancels the postponement (COURRIELS-2c)', async () => {
    await saveDigestDraft(WEDNESDAY, draft({ order: ['film:b'], postponed: ['film:a'] }), deps)
    expect(store.editionAt(new Date(FRIDAY))?.adjustments.postponed).toEqual(['film:a'])
    let view = await screen()
    expect(view.edition.entries.map((entry) => entry.key)).toEqual(['film:b'])
    expect(view.edition.postponed.map((entry) => entry.key)).toEqual(['film:a'])
    expect(view.edition.adjusted).toBe(true)
    // Not removed: nothing is marked
    expect(store.marks).toEqual([])

    // The preview no longer shows it, and « À découvrir » does not draw it either
    const answer = await buildDraftEmail(WEDNESDAY, draft({ order: ['film:b'], postponed: ['film:a'] }), 'f'.repeat(64), deps)
    if (!answer.ok || answer.value.empty) throw new Error('unexpected')
    expect(answer.value.email.text).not.toContain('fiche=a')

    // « Annuler le report »: back in this week's digest, nothing kept
    await saveDigestDraft(WEDNESDAY, draft({ order: ['film:b', 'film:a'], postponed: [] }), deps)
    view = await screen()
    expect(view.edition.postponed).toEqual([])
    expect(view.edition.entries.map((entry) => entry.key)).toEqual(['film:b', 'film:a'])
    expect(store.editionAt(new Date(FRIDAY))?.adjustments).toMatchObject({ order: null, postponed: [] })
  })

  it('takes the postponements back with « Revenir à la proposition de LEON »', async () => {
    await saveDigestDraft(WEDNESDAY, draft({ order: ['film:b'], postponed: ['film:a'] }), deps)
    await resetDigestDraft(WEDNESDAY, FRIDAY, deps)
    const view = await screen()
    expect(view.edition.postponed).toEqual([])
    expect(view.edition.entries.map((entry) => entry.key)).toEqual(['film:b', 'film:a'])
  })

  it('says « nothing new » when every title is postponed', async () => {
    await saveDigestDraft(WEDNESDAY, draft({ order: [], postponed: ['film:a', 'film:b'] }), deps)
    const view = await screen()
    expect(view.edition.entries).toEqual([])
    expect(upcomingSentence(view.edition)).toBe('Rien de nouveau cette semaine : pas d’envoi.')
    const answer = await buildDraftEmail(WEDNESDAY, draft({ order: [], postponed: ['film:a', 'film:b'] }), 'f'.repeat(64), deps)
    expect(answer).toEqual({ ok: true, value: { empty: true } })
  })

  it('shows first, and says so, a title postponed the week before', async () => {
    store.seedEdition(new Date('2026-12-04T22:00:00Z'), {
      status: 'nothing_new',
      adjustments: { order: null, added: [], discoveries: null, featured: null, postponed: ['film:a'] },
    })
    const view = await screen()
    expect(view.edition.entries.map((entry) => [entry.key, entry.carried === true])).toEqual([['film:a', true], ['film:b', false]])
  })

  it('refuses a malformed choice of the film of the week', () => {
    expect(parseDraft({ ...draft(), featured: 'film:a' })?.featured).toBe('film:a')
    expect(parseDraft({ ...draft(), featured: undefined })?.featured).toBeNull()
    expect(parseDraft({ ...draft(), featured: '<script>' })).toBeNull()
    expect(parseDraft({ ...draft(), featured: 3 })).toBeNull()
  })

  it('refuses a week that is no longer the one being prepared, or already leaving', async () => {
    expect(await saveDigestDraft(WEDNESDAY, draft({ sendAt: '2026-12-04T22:00:00.000Z' }), deps))
      .toEqual({ ok: false, failure: 'stale' })
    store.seedEdition(new Date(FRIDAY), { status: 'sending' })
    expect(await saveDigestDraft(WEDNESDAY, draft(), deps)).toEqual({ ok: false, failure: 'frozen' })
  })
})

describe('Revenir à la proposition de LEON', () => {
  it('forgets the choices, the word and the removals of this week', async () => {
    await saveDigestDraft(WEDNESDAY, draft({ order: ['film:a'], removed: ['film:b'], note: 'Mot' }), deps)
    expect(await resetDigestDraft(WEDNESDAY, FRIDAY, deps)).toEqual({ ok: true, value: null })

    const view = await screen()
    expect(view.edition.entries.map((entry) => entry.key)).toEqual(['film:b', 'film:a'])
    expect(view.edition).toMatchObject({ note: '', adjusted: false, removedCount: 0 })
  })
})

describe('Suspendre cette semaine / Reprendre', () => {
  it('suspends and resumes the edition being prepared', async () => {
    await setDigestSuspended(WEDNESDAY, FRIDAY, true, deps)
    expect((await screen()).edition.status).toBe('suspended')
    await setDigestSuspended(WEDNESDAY, FRIDAY, false, deps)
    expect((await screen()).edition.status).toBe('draft')
  })
})

describe('the preview', () => {
  it('shows the draft as it stands, saved or not, without writing', async () => {
    const answer = await buildDraftEmail(WEDNESDAY, draft({ order: ['film:a'], removed: ['film:b'], note: 'Un mot' }), 'f'.repeat(64), deps)
    if (!answer.ok || answer.value.empty) throw new Error('unexpected')
    expect(answer.value.email.subject).toBe('Cette semaine sur LEON : Film a')
    expect(answer.value.email.text).toContain('Un mot')
    expect(answer.value.email.text).not.toContain('Film b')
    expect(store.marks).toEqual([])
  })

  it('says when nothing would leave', async () => {
    const answer = await buildDraftEmail(WEDNESDAY, draft({ order: [], removed: ['film:a', 'film:b'] }), 'f'.repeat(64), deps)
    expect(answer).toEqual({ ok: true, value: { empty: true } })
  })
})

describe('parseDraft', () => {
  it('accepts a well-formed draft and refuses the rest', () => {
    expect(parseDraft(draft({ note: ' Salut ' }))?.note).toBe('Salut')
    expect(parseDraft({ ...draft(), note: 'x'.repeat(501) })).toBeNull()
    expect(parseDraft({ ...draft(), order: ['film:<script>'] })).toBeNull()
    expect(parseDraft({ ...draft(), added: ['episodes:x'] })).toBeNull()
    expect(parseDraft({ ...draft(), discoveries: [{ kind: 'episode', id: 'x' }] })).toBeNull()
    expect(parseDraft({ ...draft(), sendAt: 'demain' })).toBeNull()
    expect(parseDraft(null)).toBeNull()
  })
})

describe('removedTitleCount', () => {
  it('counts a series and its episodes as one title', () => {
    const base = { mark: 'removed' as const, tmdbKey: null, editionId: 'e', editionStatus: 'draft' as const, editionSendAt: FRIDAY }
    expect(removedTitleCount([
      { ...base, kind: 'film', dbKey: 'a' },
      { ...base, kind: 'series', dbKey: 's' },
      { ...base, kind: 'episode', dbKey: 's:1:1' },
      { ...base, kind: 'episode', dbKey: 's:1:2' },
      { ...base, kind: 'film', dbKey: 'z', editionId: 'other' },
    ], 'e')).toBe(2)
  })
})
