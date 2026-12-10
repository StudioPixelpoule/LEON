/**
 * Content of the Friday digest (COURRIELS-2a): the week, Toronto time and
 * its changes of time; what is new; the grouping of episodes; the
 * « À découvrir » draw; the decision to send.
 */

import { describe, it, expect } from 'vitest'
import {
  collectNewArrivals,
  currentDigestPeriod,
  digestPeriodEndingAt,
  discoverySeed,
  newEpisodesLine,
  newEpisodesSentence,
  parseCatalogueDate,
  pickDiscoveries,
  shouldSendDigest,
  type CatalogueEpisode,
  type CatalogueFilm,
  type CatalogueSeries,
  type CatalogueSnapshot,
  type DigestPeriod,
} from '@/lib/email/digest'

const HOUR = 3_600_000

function iso(date: Date): string {
  return date.toISOString()
}

// Week of 4 to 11 December 2026: Toronto is on standard time (UTC-5)
const WEEK: DigestPeriod = digestPeriodEndingAt(new Date('2026-12-11T22:00:05Z'))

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
    // Series and episodes store a timestamp without offset (UTC)
    addedAt: '2026-10-01T12:00:00',
    ...overrides,
  }
}

function episode(seriesId: string, season: number, number: number, overrides: Partial<CatalogueEpisode> = {}): CatalogueEpisode {
  return { seriesId, season, episode: number, addedAt: '2026-12-08T12:00:00', playable: true, ...overrides }
}

function snapshot(parts: Partial<CatalogueSnapshot>): CatalogueSnapshot {
  return { films: [], series: [], episodes: [], ...parts }
}

describe('digest period (Friday 17:00, Toronto time)', () => {
  it('runs from the Friday before at 17:00 to this Friday at 17:00 in winter', () => {
    expect(iso(WEEK.start)).toBe('2026-12-04T22:00:00.000Z')
    expect(iso(WEEK.end)).toBe('2026-12-11T22:00:00.000Z')
  })

  it('is on 17:00 summer time in summer', () => {
    const period = digestPeriodEndingAt(new Date('2026-07-10T21:00:30Z'))
    expect(iso(period.start)).toBe('2026-07-03T21:00:00.000Z')
    expect(iso(period.end)).toBe('2026-07-10T21:00:00.000Z')
  })

  it('lasts 169 hours across the return to standard time (1 November 2026)', () => {
    const period = digestPeriodEndingAt(new Date('2026-11-06T22:00:30Z'))
    expect(iso(period.start)).toBe('2026-10-30T21:00:00.000Z')
    expect(iso(period.end)).toBe('2026-11-06T22:00:00.000Z')
    expect(period.end.getTime() - period.start.getTime()).toBe(169 * HOUR)
  })

  it('lasts 167 hours across the change to summer time (8 March 2026)', () => {
    const period = digestPeriodEndingAt(new Date('2026-03-13T21:00:30Z'))
    expect(iso(period.start)).toBe('2026-03-06T22:00:00.000Z')
    expect(iso(period.end)).toBe('2026-03-13T21:00:00.000Z')
    expect(period.end.getTime() - period.start.getTime()).toBe(167 * HOUR)
  })

  it('ends at the previous Friday when sent on a Friday before 17:00', () => {
    const period = digestPeriodEndingAt(new Date('2026-12-11T21:59:59Z'))
    expect(iso(period.end)).toBe('2026-12-04T22:00:00.000Z')
  })

  it('ends at this very instant when sent at 17:00 sharp', () => {
    expect(iso(digestPeriodEndingAt(new Date('2026-12-11T22:00:00Z')).end)).toBe('2026-12-11T22:00:00.000Z')
  })

  it('goes by the date in Toronto, not in UTC (Friday 23:30 in Toronto is Saturday in UTC)', () => {
    const period = digestPeriodEndingAt(new Date('2026-12-12T04:30:00Z'))
    expect(iso(period.end)).toBe('2026-12-11T22:00:00.000Z')
  })

  it('the week under way runs from the latest Friday 17:00 to the next', () => {
    const wednesday = currentDigestPeriod(new Date('2026-12-09T23:00:00Z'))
    expect(iso(wednesday.start)).toBe('2026-12-04T22:00:00.000Z')
    expect(iso(wednesday.end)).toBe('2026-12-11T22:00:00.000Z')

    const fridayEvening = currentDigestPeriod(new Date('2026-12-11T22:30:00Z'))
    expect(iso(fridayEvening.start)).toBe('2026-12-11T22:00:00.000Z')
  })

  it('the week under way spans a change of time too', () => {
    const period = currentDigestPeriod(new Date('2026-11-02T15:00:00Z'))
    expect(iso(period.start)).toBe('2026-10-30T21:00:00.000Z')
    expect(iso(period.end)).toBe('2026-11-06T22:00:00.000Z')
  })

  it('reads catalogue dates without offset as UTC', () => {
    expect(iso(parseCatalogueDate('2026-12-09T06:39:02.512811') as Date)).toBe('2026-12-09T06:39:02.512Z')
    expect(iso(parseCatalogueDate('2026-12-09T07:15:01.002732+00:00') as Date)).toBe('2026-12-09T07:15:01.002Z')
    expect(parseCatalogueDate(null)).toBeNull()
    expect(parseCatalogueDate('pas une date')).toBeNull()
  })
})

describe('new arrivals', () => {
  it('keeps the films added during the week that can be played, latest first', () => {
    const entries = collectNewArrivals(snapshot({
      films: [
        film('a', { addedAt: '2026-12-05T10:00:00+00:00' }),
        film('b', { addedAt: '2026-12-09T10:00:00+00:00' }),
        film('waiting', { playable: false }),
        film('unknown', { identified: false }),
        film('before', { addedAt: '2026-12-04T21:59:59+00:00' }),
        film('after', { addedAt: '2026-12-11T22:00:00+00:00' }),
        film('first-moment', { addedAt: '2026-12-04T22:00:00+00:00' }),
      ],
    }), WEEK)

    expect(entries.map((entry) => entry.id)).toEqual(['b', 'a', 'first-moment'])
    expect(entries.every((entry) => entry.kind === 'film')).toBe(true)
  })

  it('shows a new series like a film, and does not count its episodes again', () => {
    const entries = collectNewArrivals(snapshot({
      series: [series('ovnis', { addedAt: '2026-12-09T05:13:55' })],
      episodes: [1, 2, 3].map((n) => episode('ovnis', 1, n)),
    }), WEEK)

    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ kind: 'series', id: 'ovnis', title: 'Série ovnis' })
  })

  it('leaves out a new series none of whose episodes can be played yet', () => {
    const entries = collectNewArrivals(snapshot({
      series: [series('soon', { addedAt: '2026-12-09T05:00:00' })],
      episodes: [episode('soon', 1, 1, { playable: false })],
    }), WEEK)

    expect(entries).toEqual([])
  })

  it('groups the new episodes of a series already there in one entry', () => {
    const entries = collectNewArrivals(snapshot({
      series: [series('ovnis')],
      episodes: [
        ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => episode('ovnis', 1, n)),
        episode('ovnis', 1, 9, { playable: false }),
        episode('ovnis', 1, 10, { addedAt: '2026-11-20T12:00:00' }),
      ],
    }), WEEK)

    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ kind: 'episodes', id: 'ovnis', seasons: [1], episodeCount: 8 })
  })

  it('groups episodes of several seasons, and dates the entry by its latest episode', () => {
    const entries = collectNewArrivals(snapshot({
      films: [film('middle', { addedAt: '2026-12-07T12:00:00+00:00' })],
      series: [series('ovnis')],
      episodes: [
        ...[1, 2, 3, 4, 5, 6].map((n) => episode('ovnis', 2, n, { addedAt: '2026-12-06T12:00:00' })),
        ...[1, 2, 3, 4, 5, 6].map((n) => episode('ovnis', 1, n, { addedAt: '2026-12-08T09:00:00' })),
      ],
    }), WEEK)

    expect(entries.map((entry) => entry.id)).toEqual(['ovnis', 'middle'])
    expect(entries[0]).toMatchObject({ kind: 'episodes', seasons: [1, 2], episodeCount: 12 })
    expect(iso(entries[0].addedAt)).toBe('2026-12-08T09:00:00.000Z')
  })

  it('ignores episodes of a series that is not in the catalogue', () => {
    expect(collectNewArrivals(snapshot({ episodes: [episode('gone', 1, 1)] }), WEEK)).toEqual([])
  })

  it('says when there is nothing to send', () => {
    expect(shouldSendDigest([])).toBe(false)
    expect(shouldSendDigest(collectNewArrivals(snapshot({ films: [film('a')] }), WEEK))).toBe(true)
    expect(shouldSendDigest(collectNewArrivals(snapshot({ films: [film('a', { playable: false })] }), WEEK))).toBe(false)
  })
})

describe('lines of new episodes', () => {
  it('names the season and counts the episodes', () => {
    expect(newEpisodesLine([1], 8)).toBe('Saison 1 : 8 nouveaux épisodes')
    expect(newEpisodesLine([3], 1)).toBe('Saison 3 : 1 nouvel épisode')
    expect(newEpisodesLine([2, 1], 12)).toBe('Saisons 1 et 2 : 12 nouveaux épisodes')
    expect(newEpisodesLine([3, 1, 2, 2], 20)).toBe('Saisons 1, 2 et 3 : 20 nouveaux épisodes')
  })

  it('reads after the title of the series', () => {
    expect(newEpisodesSentence('OVNIs', [1], 8)).toBe('OVNIs, saison 1 : 8 nouveaux épisodes')
    expect(newEpisodesSentence('OVNIs', [1, 2], 12)).toBe('OVNIs, saisons 1 et 2 : 12 nouveaux épisodes')
  })
})

describe('« À découvrir »', () => {
  const catalogue = snapshot({
    films: [
      ...Array.from({ length: 12 }, (_, i) => film(`top${i}`, { rating: 8 + i / 100, addedAt: '2025-01-01T00:00:00+00:00' })),
      film('average', { rating: 6.2, addedAt: '2025-01-01T00:00:00+00:00' }),
      film('no-poster', { posterUrl: null, rating: 9, addedAt: '2025-01-01T00:00:00+00:00' }),
      film('unrated', { rating: null, addedAt: '2025-01-01T00:00:00+00:00' }),
      film('waiting', { playable: false, rating: 9, addedAt: '2025-01-01T00:00:00+00:00' }),
      film('unknown', { identified: false, rating: 9, addedAt: '2025-01-01T00:00:00+00:00' }),
      film('new-this-week', { rating: 9.5 }),
    ],
    series: [
      series('top-series', { rating: 8.5 }),
      series('not-playable', { rating: 9 }),
    ],
    episodes: [episode('top-series', 1, 1, { addedAt: '2025-01-01T00:00:00' }), episode('not-playable', 1, 1, { playable: false })],
  })
  const newArrivals = collectNewArrivals(catalogue, WEEK)

  it('draws 3 well rated titles with a poster, that can be played and are not new', () => {
    const picks = pickDiscoveries(catalogue, { newArrivals, seed: 'a' })

    expect(picks).toHaveLength(3)
    for (const pick of picks) {
      expect(pick.rating).toBeGreaterThanOrEqual(7.5)
      expect(pick.posterUrl).toMatch(/^https:\/\/image\.tmdb\.org\//)
      expect(['average', 'no-poster', 'unrated', 'waiting', 'unknown', 'new-this-week', 'not-playable']).not.toContain(pick.id)
    }
    expect(new Set(picks.map((pick) => `${pick.kind}:${pick.id}`)).size).toBe(3)
  })

  it('gives the same draw for the same seed, whatever order the catalogue comes in', () => {
    const first = pickDiscoveries(catalogue, { newArrivals, seed: discoverySeed(WEEK) })
    const reversed = pickDiscoveries(
      { ...catalogue, films: [...catalogue.films].reverse(), series: [...catalogue.series].reverse() },
      { newArrivals, seed: discoverySeed(WEEK) }
    )
    expect(reversed).toEqual(first)
  })

  it('changes the draw with the seed', () => {
    const draws = new Set(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((seed) => pickDiscoveries(catalogue, { newArrivals, seed }).map((pick) => pick.id).join(','))
    )
    expect(draws.size).toBeGreaterThan(1)
  })

  it('can draw films and series alike', () => {
    const kinds = new Set<string>()
    for (let i = 0; i < 40; i++) {
      for (const pick of pickDiscoveries(catalogue, { newArrivals, seed: `seed-${i}` })) kinds.add(pick.kind)
    }
    expect(kinds).toEqual(new Set(['film', 'series']))
  })

  it('never suggests an excluded title', () => {
    const exclude = [
      ...Array.from({ length: 10 }, (_, i) => ({ kind: 'film' as const, id: `top${i}` })),
      { kind: 'series' as const, id: 'top-series' },
    ]
    const picks = pickDiscoveries(catalogue, { newArrivals, exclude, seed: 'x' })
    expect(picks.map((pick) => pick.id).sort()).toEqual(['top10', 'top11'])
  })

  it('never suggests a series that has new episodes this week', () => {
    const withEpisodes = snapshot({
      series: [series('back', { rating: 9 }), series('other', { rating: 9 })],
      episodes: [episode('back', 2, 1), episode('other', 1, 1, { addedAt: '2025-01-01T00:00:00' })],
    })
    const arrivals = collectNewArrivals(withEpisodes, WEEK)
    expect(arrivals.map((entry) => entry.kind)).toEqual(['episodes'])
    expect(pickDiscoveries(withEpisodes, { newArrivals: arrivals, seed: 's' }).map((pick) => pick.id)).toEqual(['other'])
  })

  it('goes down to titles rated 7 when too few reach 7.5', () => {
    const small = snapshot({
      films: [
        film('great', { rating: 8.1, addedAt: '2025-01-01T00:00:00+00:00' }),
        film('good', { rating: 7.2, addedAt: '2025-01-01T00:00:00+00:00' }),
        film('fine', { rating: 7, addedAt: '2025-01-01T00:00:00+00:00' }),
        film('weak', { rating: 6.9, addedAt: '2025-01-01T00:00:00+00:00' }),
      ],
    })
    const picks = pickDiscoveries(small, { newArrivals: [], seed: 'z' })
    // The best rated come first, then the draw among the others
    expect(picks[0].id).toBe('great')
    expect(picks.map((pick) => pick.id).sort()).toEqual(['fine', 'good', 'great'])
  })

  it('returns fewer titles rather than poorly rated ones', () => {
    const small = snapshot({ films: [film('weak', { rating: 5, addedAt: '2025-01-01T00:00:00+00:00' })] })
    expect(pickDiscoveries(small, { newArrivals: [], seed: 'z' })).toEqual([])
  })
})
