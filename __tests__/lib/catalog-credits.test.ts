/**
 * Catalog credits reduction: the cast and director sent with the movie list
 * keep exactly what the screens read (first 10 names for search, first 8 with
 * character and photo for the modal, director name).
 */

import { describe, it, expect } from 'vitest'
import {
  CATALOG_CAST_DISPLAY_LIMIT,
  CATALOG_CAST_LIMIT,
  toCatalogCast,
  toCatalogDirector,
} from '@/lib/catalog/catalog-credits'
import {
  FIXTURE_MOVIE_COUNT,
  buildStoredCatalog,
  buildStoredMovie,
  castSizeFor,
} from '../fixtures/catalog-movies'

describe('toCatalogCast', () => {
  it('keeps only the first 10 entries of a long cast, in stored order', () => {
    const stored = buildStoredMovie(0).movie_cast!
    expect(stored).toHaveLength(395)

    const cast = toCatalogCast(stored)!
    expect(cast).toHaveLength(CATALOG_CAST_LIMIT)
    expect(cast.map(c => c.name)).toEqual(stored.slice(0, 10).map(c => c.name))
  })

  it('keeps name, character and photo for the 8 people the modal shows, the name only for the next 2', () => {
    const stored = buildStoredMovie(3).movie_cast!
    const cast = toCatalogCast(stored)!
    expect(cast).toHaveLength(CATALOG_CAST_LIMIT)

    for (const [index, member] of cast.entries()) {
      if (index < CATALOG_CAST_DISPLAY_LIMIT) {
        expect(member).toEqual({
          name: stored[index].name,
          character: stored[index].character,
          profile_path: stored[index].profile_path,
        })
      } else {
        expect(member).toEqual({ name: stored[index].name })
      }
    }
  })

  it('keeps a short cast whole', () => {
    const cast = toCatalogCast([
      { name: 'Sigourney Weaver', character: 'Ripley', profile_path: '/a.jpg', popularity: 30 },
      { name: 'Tom Skerritt', character: 'Dallas', profile_path: null, order: 1 },
    ])
    expect(cast).toEqual([
      { name: 'Sigourney Weaver', character: 'Ripley', profile_path: '/a.jpg' },
      { name: 'Tom Skerritt', character: 'Dallas', profile_path: null },
    ])
  })

  it('keeps an empty cast empty', () => {
    expect(toCatalogCast([])).toEqual([])
  })

  it('returns null for an absent or non-array cast', () => {
    expect(toCatalogCast(null)).toBeNull()
    expect(toCatalogCast(undefined)).toBeNull()
    expect(toCatalogCast('Sigourney Weaver')).toBeNull()
    expect(toCatalogCast({ name: 'Sigourney Weaver' })).toBeNull()
  })

  it('drops malformed entries without letting entries past the 10th move up', () => {
    const named = (i: number) => ({ name: `Actor ${i}`, character: `Role ${i}`, profile_path: `/${i}.jpg` })
    const stored: unknown[] = [
      named(0),
      null,
      'not an object',
      { character: 'No name' },
      { name: '', character: 'Empty name' },
      { name: 42, character: 'Number name' },
      [named(6)],
      named(7),
      named(8),
      named(9),
      named(10), // 11th entry: never read by the screens, must stay out
    ]
    expect(toCatalogCast(stored)).toEqual([named(0), named(7), named(8), named(9)])
  })

  it('normalises missing or malformed character and photo to null', () => {
    expect(
      toCatalogCast([
        { name: 'A' },
        { name: 'B', character: 7, profile_path: '' },
        { name: 'C', character: '', profile_path: 12 },
      ]),
    ).toEqual([
      { name: 'A', character: null, profile_path: null },
      { name: 'B', character: null, profile_path: null },
      { name: 'C', character: '', profile_path: null },
    ])
  })
})

describe('toCatalogDirector', () => {
  it('reduces a TMDB director object to its name', () => {
    const stored = buildStoredMovie(1).director
    expect(typeof stored).toBe('object')
    expect(toCatalogDirector(stored)).toEqual({ name: (stored as { name: string }).name })
  })

  it('keeps a director stored as a plain name', () => {
    expect(toCatalogDirector('Ridley Scott')).toBe('Ridley Scott')
  })

  it('returns null for an absent or unusable director', () => {
    expect(toCatalogDirector(null)).toBeNull()
    expect(toCatalogDirector(undefined)).toBeNull()
    expect(toCatalogDirector('')).toBeNull()
    expect(toCatalogDirector({})).toBeNull()
    expect(toCatalogDirector({ name: '' })).toBeNull()
    expect(toCatalogDirector({ name: 12 })).toBeNull()
    expect(toCatalogDirector(['Ridley Scott'])).toBeNull()
    expect(toCatalogDirector(42)).toBeNull()
  })
})

describe('realistic catalog fixture', () => {
  it('reproduces the production figures (523 movies, 43 people on average, up to 395)', () => {
    const catalog = buildStoredCatalog()
    expect(catalog).toHaveLength(FIXTURE_MOVIE_COUNT)

    const sizes = catalog.map(movie => movie.movie_cast!.length)
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(43 * FIXTURE_MOVIE_COUNT)
    expect(Math.max(...sizes)).toBe(395)
    expect(castSizeFor(0)).toBe(395)
    expect(Object.keys(catalog[1].movie_cast![0])).toHaveLength(12)
    expect(Object.keys(catalog[1].director as object)).toHaveLength(11)
  })
})
