/**
 * Second step of the catch-up (lib/catch-up/poster-search.ts): a new TMDB
 * search for the films without a poster. Only empty fields are filled; a
 * poster or a title already chosen is kept; nothing is removed.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { posterPatch, searchMissingPosters, type FilmPatch, type PosterlessFilm, type PosterStore } from '@/lib/catch-up/poster-search'
import type { TMDBMovie } from '@/lib/tmdb'

function tmdbMovie(id: number, extra: Partial<TMDBMovie> = {}): TMDBMovie {
  return {
    id, title: 'Dune', original_title: 'Dune', release_date: '2021-09-15', poster_path: '/dune.jpg',
    backdrop_path: '/dune-back.jpg', overview: 'Paul Atréides…', genres: [{ id: 1, name: 'Science-Fiction' }],
    runtime: 155, vote_average: 7.8, vote_count: 12000, popularity: 1, tagline: '', status: 'Released',
    budget: 0, revenue: 0, production_companies: [], production_countries: [], spoken_languages: [],
    ...extra,
  }
}

function film(extra: Partial<PosterlessFilm> = {}): PosterlessFilm {
  return { id: 'm1', title: 'Dune', pcloud_fileid: '/leon/media/films/Dune (2021).mkv', tmdb_id: null, poster_url: null, ...extra }
}

function fakeStore(films: PosterlessFilm[]) {
  const writes: Array<{ id: string; patch: FilmPatch }> = []
  const store: PosterStore = {
    listFilmsWithoutPoster: async () => films,
    fillFilm: async (id, patch) => { writes.push({ id, patch }) },
  }
  return { store, writes }
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('posterPatch', () => {
  it('fills the poster, the TMDB id and the empty fields', () => {
    const patch = posterPatch(film({ overview: 'Résumé choisi' }), tmdbMovie(438631))
    expect(patch).toMatchObject({
      poster_url: 'https://image.tmdb.org/t/p/w500/dune.jpg',
      tmdb_id: 438631,
      year: 2021,
      formatted_runtime: '2h 35min',
      genres: ['Science-Fiction'],
    })
    // A field already written is kept
    expect(patch).not.toHaveProperty('overview')
    // The title is never touched
    expect(patch).not.toHaveProperty('title')
  })

  it('replaces a placeholder poster, never a real one', () => {
    expect(posterPatch(film({ poster_url: '/placeholder-poster.png' }), tmdbMovie(1))?.poster_url)
      .toBe('https://image.tmdb.org/t/p/w500/dune.jpg')
    const kept = posterPatch(film({ poster_url: 'https://example.test/chosen.jpg' }), tmdbMovie(1))
    expect(kept).not.toHaveProperty('poster_url')
    expect(kept?.tmdb_id).toBe(1)
  })

  it('writes nothing when TMDB brings nothing new', () => {
    const complete = film({ tmdb_id: 1, poster_url: 'https://example.test/chosen.jpg' })
    expect(posterPatch(complete, tmdbMovie(1, {
      poster_path: null, backdrop_path: null, overview: '', genres: [], runtime: null,
      vote_average: 0, vote_count: 0, release_date: '', original_title: '',
    }))).toBeNull()
  })
})

describe('searchMissingPosters', () => {
  it('asks TMDB by id when the film has one, by the name of its file otherwise, and counts the posters found', async () => {
    const { store, writes } = fakeStore([
      film({ id: 'a', tmdb_id: 438631 }),
      film({ id: 'b', title: 'Heat', pcloud_fileid: '/leon/media/films/Heat.1995.1080p.mkv' }),
      film({ id: 'c', title: 'Inconnu', pcloud_fileid: '/leon/media/films/Inconnu.mkv' }),
    ])
    const tmdb = {
      details: vi.fn(async (id: number) => tmdbMovie(id)),
      search: vi.fn(async (title: string) => (title.startsWith('Heat') ? [tmdbMovie(949)] : [])),
    }

    const found = await searchMissingPosters(store, tmdb)

    expect(found).toBe(2)
    expect(tmdb.details).toHaveBeenCalledWith(438631)
    expect(tmdb.search).toHaveBeenCalledWith(expect.stringMatching(/^Heat/), 1995)
    expect(writes.map((write) => write.id)).toEqual(['a', 'b'])
    expect(writes[1].patch.tmdb_id).toBe(949)
  })

  it('goes on after a film whose search fails', async () => {
    const { store, writes } = fakeStore([film({ id: 'a', tmdb_id: 1 }), film({ id: 'b', tmdb_id: 2 })])
    const tmdb = {
      details: vi.fn(async (id: number) => {
        if (id === 1) throw new Error('timeout')
        return tmdbMovie(id)
      }),
      search: vi.fn(async () => []),
    }

    expect(await searchMissingPosters(store, tmdb)).toBe(1)
    expect(writes.map((write) => write.id)).toEqual(['b'])
  })
})
