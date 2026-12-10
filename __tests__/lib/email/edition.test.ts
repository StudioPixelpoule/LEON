/**
 * The weekly edition of the Friday digest (COURRIELS-2b), pure functions:
 * the Friday 17:00 and its catch-up window around the changes of time, what
 * is proposed (never announced, playable, since the starting point), the
 * marks (database id and TMDB id), Lionel's choices merged with new titles,
 * « À découvrir » not twice in 8 weeks, and the timer's decision.
 */

import { describe, it, expect } from 'vitest'
import { catchUpDeadline, latestSendAt, nextSendAt, type CatalogueEpisode, type CatalogueFilm, type CatalogueSeries, type CatalogueSnapshot } from '@/lib/email/digest'
import {
  DIGEST_EPOCH,
  EMPTY_ADJUSTMENTS,
  MarkSet,
  announcedItems,
  chooseDiscoveries,
  composeEdition,
  computeProposal,
  decideTick,
  filmMark,
  freezeEntry,
  mergeEntries,
  normalizeAdjustments,
  normalizeNote,
  resolveAddedTitle,
  summarizeMarks,
  thawEntry,
  type EditionStatus,
  type MarkRow,
  type MarkSummary,
} from '@/lib/email/edition'

const iso = (date: Date) => date.toISOString()

/** Friday 11 December 2026, 17:00 in Toronto (UTC-5) */
const FRIDAY = new Date('2026-12-11T22:00:00Z')
const NEXT_FRIDAY = new Date('2026-12-18T22:00:00Z')

function film(id: string, overrides: Partial<CatalogueFilm> = {}): CatalogueFilm {
  return {
    id,
    title: `Film ${id}`,
    year: 2020,
    posterUrl: `https://image.tmdb.org/t/p/w500/${id}.jpg`,
    rating: 7.8,
    addedAt: '2026-12-08T12:00:00+00:00',
    playable: true,
    identified: true,
    tmdbId: 1000 + id.charCodeAt(0),
    ...overrides,
  }
}

function series(id: string, overrides: Partial<CatalogueSeries> = {}): CatalogueSeries {
  return {
    id,
    title: `Série ${id}`,
    year: 2021,
    posterUrl: `https://image.tmdb.org/t/p/w500/${id}.jpg`,
    rating: 7.8,
    addedAt: '2026-10-01T12:00:00',
    tmdbId: 5000 + id.charCodeAt(0),
    ...overrides,
  }
}

function episode(seriesId: string, season: number, number: number, overrides: Partial<CatalogueEpisode> = {}): CatalogueEpisode {
  return { seriesId, season, episode: number, addedAt: '2026-12-08T12:00:00', playable: true, ...overrides }
}

function snapshot(parts: Partial<CatalogueSnapshot>): CatalogueSnapshot {
  return { films: [], series: [], episodes: [], ...parts }
}

const NO_MARKS: MarkSummary = summarizeMarks([], FRIDAY)

function markRow(values: Partial<MarkRow> & Pick<MarkRow, 'kind' | 'dbKey'>, status: EditionStatus = 'sent', sendAt = '2026-12-11T22:00:00.000Z'): MarkRow {
  return { mark: 'announced', tmdbKey: null, editionId: 'past', editionStatus: status, editionSendAt: sendAt, ...values }
}

// ─── The Friday and its window ───────────────────────────────────────────────

describe('Friday 17:00, Toronto time', () => {
  it('is due at 17:00:00, not at 16:59', () => {
    expect(iso(latestSendAt(new Date('2026-12-11T21:59:00Z')))).toBe('2026-12-04T22:00:00.000Z')
    expect(iso(latestSendAt(new Date('2026-12-11T22:00:00Z')))).toBe('2026-12-11T22:00:00.000Z')
    expect(iso(nextSendAt(new Date('2026-12-11T21:59:00Z')))).toBe('2026-12-11T22:00:00.000Z')
    expect(iso(nextSendAt(new Date('2026-12-11T22:00:00Z')))).toBe('2026-12-18T22:00:00.000Z')
  })

  it('closes its catch-up window on Sunday at 0:00', () => {
    expect(iso(catchUpDeadline(FRIDAY))).toBe('2026-12-13T05:00:00.000Z')
  })

  it('stays at 17:00 across the change to summer time (14 March 2027)', () => {
    const before = latestSendAt(new Date('2027-03-13T12:00:00Z'))
    expect(iso(before)).toBe('2027-03-12T22:00:00.000Z')
    // The window ends on Sunday 0:00, still standard time: the change happens at 2:00
    expect(iso(catchUpDeadline(before))).toBe('2027-03-14T05:00:00.000Z')
    expect(iso(nextSendAt(before))).toBe('2027-03-19T21:00:00.000Z')
  })

  it('stays at 17:00 across the change to winter time (7 November 2027)', () => {
    const before = latestSendAt(new Date('2027-11-06T12:00:00Z'))
    expect(iso(before)).toBe('2027-11-05T21:00:00.000Z')
    expect(iso(catchUpDeadline(before))).toBe('2027-11-07T04:00:00.000Z')
    expect(iso(nextSendAt(before))).toBe('2027-11-12T22:00:00.000Z')
  })
})

describe('decideTick', () => {
  it('does nothing on Friday at 16:59, freezes at 17:00', () => {
    expect(decideTick(new Date('2026-12-11T21:59:00Z'), null)).toEqual({ kind: 'idle' })
    expect(decideTick(new Date('2026-12-11T22:00:00Z'), null)).toEqual({ kind: 'freeze', sendAt: FRIDAY })
  })

  it('never sends the edition of the starting Friday', () => {
    expect(decideTick(new Date('2026-12-04T22:30:00Z'), null)).toEqual({ kind: 'idle' })
  })

  it('catches up after a restart at 17:20, on Saturday, not on Sunday', () => {
    expect(decideTick(new Date('2026-12-11T22:20:00Z'), null).kind).toBe('freeze')
    expect(decideTick(new Date('2026-12-13T04:59:00Z'), { status: 'draft' }).kind).toBe('freeze')
    expect(decideTick(new Date('2026-12-13T05:00:00Z'), { status: 'draft' })).toEqual({ kind: 'miss', sendAt: FRIDAY })
  })

  it('resumes a sending until Saturday’s end, then closes it', () => {
    expect(decideTick(new Date('2026-12-12T15:00:00Z'), { status: 'sending' }).kind).toBe('resume')
    expect(decideTick(new Date('2026-12-13T06:00:00Z'), { status: 'sending' }).kind).toBe('close')
  })

  it('leaves sent, empty, suspended and missed editions alone', () => {
    for (const status of ['sent', 'nothing_new', 'suspended', 'missed'] as const) {
      expect(decideTick(new Date('2026-12-11T22:05:00Z'), { status })).toEqual({ kind: 'idle' })
    }
  })

  it('catches up on the summer-time Saturday until local midnight', () => {
    const friday = { status: 'draft' as const }
    expect(decideTick(new Date('2027-03-14T04:59:00Z'), friday).kind).toBe('freeze')
    expect(decideTick(new Date('2027-03-14T05:00:00Z'), friday).kind).toBe('miss')
  })
})

// ─── The proposal ────────────────────────────────────────────────────────────

describe('computeProposal', () => {
  it('only counts titles added since Friday 4 December 2026, 17:00', () => {
    const catalogue = snapshot({
      films: [
        film('a', { addedAt: '2026-12-04T21:59:00+00:00' }),
        film('b', { addedAt: '2026-12-04T22:00:00+00:00' }),
      ],
    })
    expect(computeProposal(catalogue, NO_MARKS).map((entry) => entry.key)).toEqual(['film:b'])
    expect(DIGEST_EPOCH.toISOString()).toBe('2026-12-04T22:00:00.000Z')
  })

  it('announces a film converted after the Friday on the next one', () => {
    // Added on Tuesday 8, still converting on Friday 11: not in that edition
    const converting = snapshot({ films: [film('a', { playable: false })] })
    expect(computeProposal(converting, NO_MARKS)).toEqual([])

    // Converted on Monday 14: proposed for Friday 18, although added before the 11th
    const converted = snapshot({ films: [film('a')] })
    const marks = summarizeMarks([], NEXT_FRIDAY)
    expect(computeProposal(converted, marks).map((entry) => entry.key)).toEqual(['film:a'])
  })

  it('never proposes a title twice: announced marks count once their edition left', () => {
    const catalogue = snapshot({ films: [film('a')] })
    const sent = summarizeMarks([markRow({ kind: 'film', dbKey: 'a' })], NEXT_FRIDAY)
    expect(computeProposal(catalogue, sent)).toEqual([])

    // A suspended or missed week did not announce anything: the title waits
    for (const status of ['suspended', 'missed', 'draft'] as const) {
      const waiting = summarizeMarks([markRow({ kind: 'film', dbKey: 'a' }, status)], NEXT_FRIDAY)
      expect(computeProposal(catalogue, waiting).map((entry) => entry.key)).toEqual(['film:a'])
    }
  })

  it('recognises a title recreated in the database by its TMDB id', () => {
    const recreated = snapshot({ films: [film('new-id', { tmdbId: 603 })] })
    const marks = summarizeMarks([markRow({ kind: 'film', dbKey: 'old-id', tmdbKey: '603' })], NEXT_FRIDAY)
    expect(computeProposal(recreated, marks)).toEqual([])

    const series2 = series('s2', { addedAt: '2026-12-08T10:00:00', tmdbId: 77 })
    const recreatedSeries = snapshot({ series: [series2], episodes: [episode('s2', 1, 1)] })
    const seriesMarks = summarizeMarks([
      markRow({ kind: 'series', dbKey: 'old-series', tmdbKey: '77' }),
      markRow({ kind: 'episode', dbKey: 'old-series:1:1', tmdbKey: '77:1:1' }),
    ], NEXT_FRIDAY)
    expect(computeProposal(recreatedSeries, seriesMarks)).toEqual([])
  })

  it('never proposes again a title Lionel removed, whatever its edition became', () => {
    const catalogue = snapshot({ films: [film('a'), film('b')] })
    const marks = summarizeMarks([markRow({ mark: 'removed', kind: 'film', dbKey: 'a' }, 'suspended')], NEXT_FRIDAY)
    expect(computeProposal(catalogue, marks).map((entry) => entry.key)).toEqual(['film:b'])
  })

  it('announces a new series with its playable episodes, then later episodes as new episodes', () => {
    const s = series('s', { addedAt: '2026-12-07T10:00:00' })
    const first = snapshot({
      series: [s],
      episodes: [episode('s', 1, 1), episode('s', 1, 2), episode('s', 1, 3, { playable: false })],
    })
    const [entry] = computeProposal(first, NO_MARKS)
    expect(entry.kind).toBe('series')
    expect(entry.items.map((item) => item.dbKey)).toEqual(['s', 's:1:1', 's:1:2'])

    // Announced on the 11th; the third episode is converted afterwards
    const rows = announcedItems([entry]).map((item) => markRow(item))
    const later = snapshot({ series: [s], episodes: [episode('s', 1, 1), episode('s', 1, 2), episode('s', 1, 3)] })
    const [next] = computeProposal(later, summarizeMarks(rows, NEXT_FRIDAY))
    expect(next).toMatchObject({ kind: 'episodes', key: 'episodes:s', seasons: [1], episodeCount: 1 })
  })

  it('groups the new episodes of an older series, without the old ones', () => {
    const catalogue = snapshot({
      series: [series('old')],
      episodes: [
        episode('old', 1, 1, { addedAt: '2026-10-01T12:00:00' }),
        episode('old', 2, 1),
        episode('old', 2, 2),
      ],
    })
    expect(computeProposal(catalogue, NO_MARKS)).toEqual([
      expect.objectContaining({ key: 'episodes:old', seasons: [2], episodeCount: 2 }),
    ])
  })
})

// ─── Lionel's choices ────────────────────────────────────────────────────────

describe('mergeEntries', () => {
  const catalogue = snapshot({
    films: [
      film('a', { addedAt: '2026-12-08T10:00:00+00:00' }),
      film('b', { addedAt: '2026-12-09T10:00:00+00:00' }),
      film('old', { addedAt: '2025-01-01T10:00:00+00:00' }),
    ],
  })
  const proposal = computeProposal(catalogue, NO_MARKS)
  const resolve = (key: string) => resolveAddedTitle(catalogue, key, NO_MARKS)

  it('is the proposal while nothing was chosen', () => {
    expect(mergeEntries(proposal, EMPTY_ADJUSTMENTS, resolve).map((entry) => entry.key)).toEqual(['film:b', 'film:a'])
  })

  it('keeps Lionel’s order and titles, and adds titles that became available after them', () => {
    const adjustments = { order: ['film:a', 'film:old', 'film:b'], added: ['film:old'], discoveries: null, featured: null, postponed: [] }
    const withNew = computeProposal(snapshot({
      films: [...catalogue.films, film('c', { addedAt: '2026-12-10T10:00:00+00:00' })],
    }), NO_MARKS)
    const merged = mergeEntries(withNew, adjustments, resolve)
    expect(merged.map((entry) => entry.key)).toEqual(['film:a', 'film:old', 'film:b', 'film:c'])
    expect(merged[1].pick).toBe(true)
  })

  it('drops a chosen title that left the catalogue, never shows one twice', () => {
    const adjustments = { order: ['film:gone', 'film:b', 'film:b'], added: ['film:gone'], discoveries: null, featured: null, postponed: [] }
    expect(mergeEntries(proposal, adjustments, resolve).map((entry) => entry.key)).toEqual(['film:b', 'film:a'])
  })

  it('shows an added series that also has new episodes once, in Lionel’s place', () => {
    const shows = snapshot({
      films: [film('a')],
      series: [series('s')],
      episodes: [episode('s', 3, 1)],
    })
    const shown = computeProposal(shows, NO_MARKS)
    const merged = mergeEntries(shown, { order: ['series:s', 'film:a'], added: ['series:s'], discoveries: null, featured: null, postponed: [] },
      (key) => resolveAddedTitle(shows, key, NO_MARKS))
    expect(merged.map((entry) => entry.key)).toEqual(['episodes:s', 'film:a'])
  })

  it('keeps nothing when the order equals the proposal (the edition stays recomputed)', () => {
    const wanted = { order: ['film:b', 'film:a'], added: [], discoveries: null, featured: null, postponed: [] }
    expect(normalizeAdjustments(catalogue, NO_MARKS, wanted, FRIDAY).order).toBeNull()
    const moved = { order: ['film:a', 'film:b'], added: [], discoveries: null, featured: null, postponed: [] }
    expect(normalizeAdjustments(catalogue, NO_MARKS, moved, FRIDAY).order).toEqual(['film:a', 'film:b'])
  })
})

// ─── À découvrir ─────────────────────────────────────────────────────────────

describe('chooseDiscoveries', () => {
  const catalogue = snapshot({
    films: [
      film('new'),
      ...['p', 'q', 'r', 's', 't'].map((id) => film(id, { addedAt: '2025-01-01T10:00:00+00:00', rating: 8 })),
    ],
  })
  const entries = computeProposal(catalogue, NO_MARKS)

  it('draws three titles, never a new one, the same for the same week', () => {
    const first = chooseDiscoveries(catalogue, entries, null, new MarkSet(), 'digest:x').discoveries
    expect(first).toHaveLength(3)
    expect(first.map((item) => item.id)).not.toContain('new')
    expect(chooseDiscoveries(catalogue, entries, null, new MarkSet(), 'digest:x').discoveries).toEqual(first)
  })

  it('leaves out titles suggested in the last 8 weeks, not older ones', () => {
    const rows = ['p', 'q'].map((id) => markRow({ mark: 'discovery', kind: 'film', dbKey: id }, 'sent', '2026-11-06T22:00:00.000Z'))
    const recent = summarizeMarks(rows, FRIDAY).recentDiscoveries
    const ids = chooseDiscoveries(catalogue, entries, null, recent, 'digest:x').discoveries.map((item) => item.id)
    expect(ids.sort()).toEqual(['r', 's', 't'])

    const longAgo = summarizeMarks(rows, new Date('2027-01-08T22:00:00Z')).recentDiscoveries
    expect(longAgo.has(filmMark(film('p')))).toBe(false)
  })

  it('keeps Lionel’s choice and fills a gone title from the draw', () => {
    const chosen = [{ kind: 'film' as const, id: 't' }, { kind: 'film' as const, id: 'gone' }, { kind: 'film' as const, id: 'new' }]
    const result = chooseDiscoveries(catalogue, entries, chosen, new MarkSet(), 'digest:x').discoveries
    expect(result[0].id).toBe('t')
    expect(result).toHaveLength(3)
    expect(result.map((item) => item.id)).not.toContain('new')
  })
})

describe('composeEdition', () => {
  it('leaves out titles removed on the screen and not saved yet (the preview)', () => {
    const catalogue = snapshot({ films: [film('a'), film('b')] })
    const composed = composeEdition(catalogue, NO_MARKS, EMPTY_ADJUSTMENTS, FRIDAY, new Set(['film:a']))
    expect(composed.entries.map((entry) => entry.key)).toEqual(['film:b'])
    expect(composed.discoveries.map((item) => item.id)).not.toContain('a')
  })

  it('never suggests under « À découvrir » a title Lionel removed', () => {
    const catalogue = snapshot({ films: [film('a', { addedAt: '2025-01-01T10:00:00+00:00' })] })
    const marks = summarizeMarks([markRow({ mark: 'removed', kind: 'film', dbKey: 'a' }, 'draft')], FRIDAY)
    expect(composeEdition(catalogue, NO_MARKS, EMPTY_ADJUSTMENTS, FRIDAY).discoveries.map((item) => item.id)).toEqual(['a'])
    expect(composeEdition(catalogue, marks, EMPTY_ADJUSTMENTS, FRIDAY).discoveries).toEqual([])
  })
})

describe('Le film de la semaine (COURRIELS-2c)', () => {
  const wide = (id: string) => `https://image.tmdb.org/t/p/original/${id}-wide.jpg`
  const catalogue = snapshot({
    films: [
      film('a', { rating: 8.5 }),
      film('b', { rating: 7.2, backdropUrl: wide('b') }),
      film('c', { rating: 6.1, backdropUrl: wide('c'), addedAt: '2026-12-07T12:00:00+00:00' }),
    ],
  })

  it('is LEON’s by default: the best rated new title with a wide picture', () => {
    expect(composeEdition(catalogue, NO_MARKS, EMPTY_ADJUSTMENTS, FRIDAY).featured).toBe('film:b')
  })

  it('is Lionel’s when he chose one, and the edition then differs from LEON’s proposal', () => {
    const composed = composeEdition(catalogue, NO_MARKS, { ...EMPTY_ADJUSTMENTS, featured: 'film:c' }, FRIDAY)
    expect(composed.featured).toBe('film:c')
    expect(composed.matchesProposal).toBe(false)
  })

  it('is nobody when no new title has a wide picture', () => {
    const plain = snapshot({ films: [film('a'), film('b')] })
    expect(composeEdition(plain, NO_MARKS, { ...EMPTY_ADJUSTMENTS, featured: 'film:a' }, FRIDAY).featured).toBeNull()
  })

  it('keeps Lionel’s choice only when it differs from LEON’s and can be shown', () => {
    const keep = (featured: string) => normalizeAdjustments(catalogue, NO_MARKS, { ...EMPTY_ADJUSTMENTS, featured }, FRIDAY).featured
    expect(keep('film:c')).toBe('film:c')
    // LEON's own choice: nothing to keep, the edition stays recomputed
    expect(keep('film:b')).toBeNull()
    // No wide picture, or not among the new titles
    expect(keep('film:a')).toBeNull()
    expect(keep('film:zzz')).toBeNull()
  })

  it('freezes the details the email shows, and thaws them back', () => {
    const entry = computeProposal(catalogue, NO_MARKS).find((item) => item.key === 'film:b')!
    const thawed = thawEntry(freezeEntry(entry))
    expect(thawed).toMatchObject({ backdropUrl: wide('b'), rating: 7.2 })
  })
})

describe('normalizeNote', () => {
  it('keeps plain text with its line breaks, refuses more than 500 characters', () => {
    expect(normalizeNote('  Bonne semaine !\r\nÀ vendredi.\u0007 ')).toBe('Bonne semaine !\nÀ vendredi.')
    expect(normalizeNote(undefined)).toBe('')
    expect(normalizeNote('é'.repeat(500))).toHaveLength(500)
    expect(normalizeNote('x'.repeat(501))).toBeNull()
    expect(normalizeNote(42)).toBeNull()
  })
})
