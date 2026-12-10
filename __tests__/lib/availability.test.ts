/**
 * DISPONIBLE-1: the one rule (lib/availability.ts).
 *
 * - « watchable » is a finished conversion (is_transcoded = true), nothing
 *   else: not false, not unknown;
 * - « Derniers ajouts » of Films: latest available first, the arrival only
 *   when the time is unknown (exactly the former order before the migration);
 * - « Récemment ajoutées » of Séries: by the latest episode to become
 *   watchable;
 * - the time given to a title already watchable: disk, else arrival, never
 *   before the arrival.
 */

import { describe, it, expect } from 'vitest'
import {
  availableSince,
  backfilledAvailableAt,
  compareLatestAvailableFirst,
  isPlayable,
  latestEpisodeAvailableAt,
  parseAvailabilityDate,
  sortLatestAvailableFirst,
} from '@/lib/availability'

describe('the rule « watchable »', () => {
  it('is a finished conversion', () => {
    expect(isPlayable({ is_transcoded: true })).toBe(true)
  })

  it('is not a pending conversion, nor an unknown state', () => {
    expect(isPlayable({ is_transcoded: false })).toBe(false)
    expect(isPlayable({ is_transcoded: null })).toBe(false)
    expect(isPlayable({})).toBe(false)
  })
})

describe('dates', () => {
  it('reads a timestamp without offset as UTC, like one with its offset', () => {
    expect(parseAvailabilityDate('2026-12-08T12:00:00')).toEqual(new Date('2026-12-08T12:00:00Z'))
    expect(parseAvailabilityDate('2026-12-08T07:00:00-05:00')).toEqual(new Date('2026-12-08T12:00:00Z'))
    expect(parseAvailabilityDate('2026-12-08 12:00:00.123+00')).toEqual(new Date('2026-12-08T12:00:00.123Z'))
  })

  it('returns null for nothing or garbage', () => {
    expect(parseAvailabilityDate(null)).toBeNull()
    expect(parseAvailabilityDate('')).toBeNull()
    expect(parseAvailabilityDate('pas une date')).toBeNull()
  })

  it('counts from available_at, else from the arrival', () => {
    expect(availableSince({ available_at: '2026-12-10T08:00:00Z', created_at: '2026-12-01T08:00:00Z' })).toEqual(new Date('2026-12-10T08:00:00Z'))
    expect(availableSince({ available_at: null, created_at: '2026-12-01T08:00:00Z' })).toEqual(new Date('2026-12-01T08:00:00Z'))
    expect(availableSince({ created_at: '2026-12-01T08:00:00Z' })).toEqual(new Date('2026-12-01T08:00:00Z'))
    expect(availableSince({})).toBeNull()
  })
})

describe('« Derniers ajouts » of Films', () => {
  // Dropped in this order on the NAS: Alien first, Heat last.
  const alien = { title: 'Alien', created_at: '2026-12-08T09:00:00+00:00', available_at: '2026-12-10T06:00:00+00:00' }
  const dune = { title: 'Dune', created_at: '2026-12-08T10:00:00+00:00', available_at: '2026-12-09T02:00:00+00:00' }
  const heat = { title: 'Heat', created_at: '2026-12-08T11:00:00+00:00', available_at: '2026-12-08T20:00:00+00:00' }

  it('puts the latest film to become watchable first, not the latest file dropped', () => {
    expect(sortLatestAvailableFirst([heat, dune, alien]).map((film) => film.title)).toEqual(['Alien', 'Dune', 'Heat'])
  })

  it('keeps the former order (arrival) before the migration', () => {
    const before = [alien, dune, heat].map(({ title, created_at }) => ({ title, created_at }))
    expect(sortLatestAvailableFirst(before).map((film) => film.title)).toEqual(['Heat', 'Dune', 'Alien'])
  })

  it('places a film whose time is unknown by its arrival', () => {
    const ran = { title: 'Ran', created_at: '2026-12-09T12:00:00+00:00', available_at: null }
    expect(sortLatestAvailableFirst([heat, ran, alien, dune]).map((film) => film.title)).toEqual(['Alien', 'Ran', 'Dune', 'Heat'])
  })

  it('puts a film without any date last, and keeps ties in place', () => {
    const undated = { title: 'Sans date', created_at: null }
    const twin = { title: 'Jumeau', created_at: heat.created_at, available_at: heat.available_at }
    expect(sortLatestAvailableFirst([undated, heat, twin]).map((film) => film.title)).toEqual(['Heat', 'Jumeau', 'Sans date'])
    expect(compareLatestAvailableFirst(heat, twin)).toBe(0)
  })

  it('does not change the list it is given', () => {
    const list = [heat, alien]
    sortLatestAvailableFirst(list)
    expect(list).toEqual([heat, alien])
  })
})

describe('« Récemment ajoutées » of Séries', () => {
  it('dates a series by its latest watchable episode', () => {
    expect(latestEpisodeAvailableAt([
      { is_transcoded: true, available_at: '2026-12-01T10:00:00+00:00' },
      { is_transcoded: true, available_at: '2026-12-09T10:00:00+00:00' },
      // Not watchable (any more): does not count
      { is_transcoded: false, available_at: '2026-12-10T10:00:00+00:00' },
      { is_transcoded: true, available_at: null },
    ])).toBe('2026-12-09T10:00:00.000Z')
  })

  it('has no date when no watchable episode has one', () => {
    expect(latestEpisodeAvailableAt([{ is_transcoded: true }, { is_transcoded: false, available_at: '2026-12-10T10:00:00Z' }])).toBeNull()
    expect(latestEpisodeAvailableAt([])).toBeNull()
  })

  it('orders series by that date, by their arrival when it is unknown', () => {
    const asRow = (serie: { title: string; created_at: string; latest?: string | null }) => ({ ...serie, available_at: serie.latest })
    const series = [
      // Arrived long ago, a new season converted yesterday
      { title: 'Severance', created_at: '2025-03-01T10:00:00', latest: '2026-12-09T22:00:00.000Z' },
      // Arrived last week, everything converted the same day
      { title: 'Shogun', created_at: '2026-12-02T10:00:00', latest: '2026-12-02T18:00:00.000Z' },
      // Before the migration, or not filled yet: its arrival
      { title: 'Dark', created_at: '2026-12-05T10:00:00' },
    ].map(asRow)
    expect(sortLatestAvailableFirst(series).map((serie) => serie.title)).toEqual(['Severance', 'Dark', 'Shogun'])
  })
})

describe('time given to a title already watchable', () => {
  it('is the end of its conversion read on disk', () => {
    expect(backfilledAvailableAt(new Date('2026-09-14T21:30:00Z'), '2026-06-01T10:00:00+00:00')).toBe('2026-09-14T21:30:00.000Z')
  })

  it('is its arrival when the disk does not know', () => {
    expect(backfilledAvailableAt(null, '2026-06-01T10:00:00')).toBe('2026-06-01T10:00:00.000Z')
  })

  it('is never before its arrival', () => {
    expect(backfilledAvailableAt(new Date('2026-03-01T00:00:00Z'), '2026-11-02T08:00:00+00:00')).toBe('2026-11-02T08:00:00.000Z')
  })

  it('is unknown without either', () => {
    expect(backfilledAvailableAt(null, null)).toBeNull()
    expect(backfilledAvailableAt(new Date('2026-03-01T00:00:00Z'), null)).toBe('2026-03-01T00:00:00.000Z')
  })
})
