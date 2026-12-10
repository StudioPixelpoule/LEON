/**
 * DISPONIBLE-1 in the Friday digest: « what is available and not announced
 * yet » counts from the time a title became watchable (available_at), not
 * from the arrival of its file.
 *
 * - a film dropped before the starting point but converted after it is
 *   proposed; latest available first;
 * - new episodes count from their own availability;
 * - before the migration (no availableAt) nothing changes;
 * - the memory of what was announced or removed is untouched;
 * - lib/email/digest-data.ts reads available_at, and reads without it
 *   before the migration.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDatabase, type FakeDatabase } from '../../fixtures/fake-postgrest'

const fake = vi.hoisted(() => ({ db: null as FakeDatabase | null }))

vi.mock('@/lib/supabase', () => {
  const client = { from: (table: string) => fake.db!.from(table) }
  return { supabase: client, createSupabaseAdmin: () => client }
})

import {
  availableSinceOf,
  collectNewArrivals,
  digestPeriodEndingAt,
  type CatalogueEpisode,
  type CatalogueFilm,
  type CatalogueSeries,
  type CatalogueSnapshot,
} from '@/lib/email/digest'
import { DIGEST_EPOCH, computeProposal, filmMark, summarizeMarks } from '@/lib/email/edition'
import { loadCatalogueSnapshot } from '@/lib/email/digest-data'
import { resetAvailabilityColumnState } from '@/lib/availability-store'

/** Friday 11 December 2026, 17:00 in Toronto */
const FRIDAY = new Date('2026-12-11T22:00:00Z')
const NO_MARKS = summarizeMarks([], FRIDAY)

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
  return { id, title: `Série ${id}`, year: 2021, posterUrl: `https://image.tmdb.org/t/p/w500/${id}.jpg`, rating: 7.8, addedAt: '2026-10-01T12:00:00', tmdbId: 5000 + id.charCodeAt(0), ...overrides }
}

function episode(seriesId: string, season: number, number: number, overrides: Partial<CatalogueEpisode> = {}): CatalogueEpisode {
  return { seriesId, season, episode: number, addedAt: '2026-12-08T12:00:00', playable: true, ...overrides }
}

const snapshot = (parts: Partial<CatalogueSnapshot>): CatalogueSnapshot => ({ films: [], series: [], episodes: [], ...parts })

describe('a title dropped early but converted late', () => {
  // Dropped on 2 December, before the starting point (4 December, 17:00);
  // its conversion ended on 9 December
  const early = film('early', { addedAt: '2026-12-02T09:00:00+00:00', availableAt: '2026-12-09T03:00:00+00:00' })

  it('is proposed on the Friday after its conversion', () => {
    expect(computeProposal(snapshot({ films: [early] }), NO_MARKS).map((entry) => entry.key)).toEqual(['film:early'])
  })

  it('is dated by its conversion', () => {
    const [entry] = computeProposal(snapshot({ films: [early] }), NO_MARKS)
    expect(entry.addedAt).toEqual(new Date('2026-12-09T03:00:00Z'))
  })

  it('comes before a film dropped after it but available before it', () => {
    const late = film('late', { addedAt: '2026-12-08T09:00:00+00:00', availableAt: '2026-12-08T15:00:00+00:00' })
    expect(computeProposal(snapshot({ films: [late, early] }), NO_MARKS).map((entry) => entry.key)).toEqual(['film:early', 'film:late'])
  })

  it('was left out before DISPONIBLE-1, and still is without its time (before the migration)', () => {
    const { availableAt: _unknown, ...withoutTime } = early
    expect(computeProposal(snapshot({ films: [withoutTime] }), NO_MARKS)).toEqual([])
  })

  it('is not proposed while it cannot be watched', () => {
    expect(computeProposal(snapshot({ films: [{ ...early, playable: false }] }), NO_MARKS)).toEqual([])
  })

  it('is not proposed again once announced, nor once removed', () => {
    const announced = summarizeMarks([{
      mark: 'announced', kind: 'film', dbKey: 'early', tmdbKey: null,
      editionId: 'past', editionStatus: 'sent', editionSendAt: '2026-12-11T22:00:00.000Z',
    }], new Date('2026-12-18T22:00:00Z'))
    expect(computeProposal(snapshot({ films: [early] }), announced)).toEqual([])
    const removed = summarizeMarks([{
      mark: 'removed', kind: 'film', dbKey: filmMark(early).dbKey, tmdbKey: null,
      editionId: 'this', editionStatus: 'draft', editionSendAt: '2026-12-11T22:00:00.000Z',
    }], FRIDAY)
    expect(computeProposal(snapshot({ films: [early] }), removed)).toEqual([])
  })

  it('is part of the week of its conversion in the weekly description', () => {
    const period = digestPeriodEndingAt(FRIDAY)
    expect(collectNewArrivals(snapshot({ films: [early] }), period).map((entry) => entry.id)).toEqual(['early'])
    const previous = digestPeriodEndingAt(new Date('2026-12-04T22:00:00Z'))
    expect(collectNewArrivals(snapshot({ films: [early] }), previous)).toEqual([])
  })
})

describe('new episodes', () => {
  it('count from their own availability', () => {
    const catalogue = snapshot({
      series: [series('s')],
      episodes: [
        // Dropped in November, converted this week
        episode('s', 2, 1, { addedAt: '2026-11-20T10:00:00', availableAt: '2026-12-10T01:00:00+00:00' }),
        // Converted in November, before the starting point: already there, not new
        episode('s', 2, 2, { addedAt: '2026-11-20T10:00:00', availableAt: '2026-11-21T10:00:00+00:00' }),
      ],
    })
    const [entry] = computeProposal(catalogue, NO_MARKS)
    expect(entry).toMatchObject({ kind: 'episodes', id: 's', episodeCount: 1, seasons: [2] })
    expect(entry.addedAt).toEqual(new Date('2026-12-10T01:00:00Z'))
  })
})

describe('since when', () => {
  it('is the availability time, else the arrival', () => {
    expect(availableSinceOf({ addedAt: '2026-12-02T09:00:00+00:00', availableAt: '2026-12-09T03:00:00+00:00' })).toEqual(new Date('2026-12-09T03:00:00Z'))
    expect(availableSinceOf({ addedAt: '2026-12-02T09:00:00', availableAt: null })).toEqual(new Date('2026-12-02T09:00:00Z'))
    expect(availableSinceOf({ addedAt: null })).toBeNull()
    expect(DIGEST_EPOCH.toISOString()).toBe('2026-12-04T22:00:00.000Z')
  })
})

describe('reading the catalogue', () => {
  beforeEach(() => {
    resetAvailabilityColumnState()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    fake.db = createFakeDatabase({
      media: [
        { id: 'm1', title: 'Dune', year: 2021, poster_url: null, rating: 8, created_at: '2026-12-02T09:00:00+00:00', available_at: '2026-12-09T03:00:00+00:00', is_transcoded: true, tmdb_id: 1, backdrop_url: null, overview: null, formatted_runtime: null, genres: null },
        { id: 'm2', title: 'Heat', year: 1995, poster_url: null, rating: 8, created_at: '2026-12-08T09:00:00+00:00', available_at: null, is_transcoded: null, tmdb_id: 2, backdrop_url: null, overview: null, formatted_runtime: null, genres: null },
      ],
      series: [{ id: 's1', title: 'Severance', first_air_date: '2022-02-18', poster_url: null, rating: 8, created_at: '2025-03-01T10:00:00', tmdb_id: 3, backdrop_url: null, overview: null, genres: null }],
      episodes: [{ id: 'e1', series_id: 's1', season_number: 2, episode_number: 1, created_at: '2026-11-20T10:00:00', available_at: '2026-12-10T01:00:00+00:00', is_transcoded: true }],
    })
  })

  it('reads when films and episodes became watchable, and who is watchable by the one rule', async () => {
    const catalogue = await loadCatalogueSnapshot()
    expect(catalogue?.films).toEqual([
      expect.objectContaining({ id: 'm1', availableAt: '2026-12-09T03:00:00+00:00', playable: true }),
      expect.objectContaining({ id: 'm2', availableAt: null, playable: false }),
    ])
    expect(catalogue?.episodes).toEqual([expect.objectContaining({ seriesId: 's1', availableAt: '2026-12-10T01:00:00+00:00', playable: true })])
  })

  it('reads the catalogue without the column before the migration', async () => {
    fake.db!.missingColumns.add('available_at')
    const catalogue = await loadCatalogueSnapshot()
    expect(catalogue).not.toBeNull()
    expect(catalogue?.films[0]).not.toHaveProperty('availableAt')
    expect(catalogue?.films.map((entry) => entry.id)).toEqual(['m1', 'm2'])
    expect(catalogue?.episodes).toHaveLength(1)
  })
})
