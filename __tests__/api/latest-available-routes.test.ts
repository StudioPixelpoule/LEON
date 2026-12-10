/**
 * DISPONIBLE-1: the catalogue routes order « latest available first ».
 *
 * - /api/media/grouped: watchable films only, latest available first, both
 *   from the database and from the server memory; before the migration the
 *   same list as before, by arrival, without any error;
 * - /api/series/list: each series carries the time its latest watchable
 *   episode became watchable; before the migration it carries none and the
 *   answer is the former one.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDatabase, type FakeDatabase, type Row } from '../fixtures/fake-postgrest'

const state = vi.hoisted(() => ({
  db: null as FakeDatabase | null,
  /** Series rows with their episodes, as the nested select returns them */
  series: [] as Array<Record<string, unknown>>,
  seriesSelects: [] as string[],
}))

vi.mock('@/lib/api-auth', () => ({
  requireAuth: async () => ({ user: { id: 'user-1' }, error: null }),
  authErrorResponse: (message: string, status: number) => new Response(JSON.stringify({ error: message }), { status }),
  isAdminUser: () => false,
}))

vi.mock('@/lib/supabase', () => {
  /** /api/series/list reads series with their episodes in one nested select */
  function seriesQuery() {
    let columns = ''
    const query = {
      select: (list: string) => {
        columns = list
        state.seriesSelects.push(list)
        return query
      },
      order: () => query,
      then: (resolve: (result: unknown) => void) => {
        const missing = state.db!.missingColumns.has('available_at') && columns.includes('available_at')
        if (missing) {
          resolve({ data: null, error: { code: '42703', message: 'column episodes_1.available_at does not exist' } })
          return
        }
        const withColumn = columns.includes('available_at')
        resolve({
          data: state.series.map((serie) => ({
            ...serie,
            episodes: (serie.episodes as Row[]).map(({ available_at, ...episode }) => (withColumn ? { ...episode, available_at } : episode)),
          })),
          error: null,
        })
      },
    }
    return query
  }
  const client = { from: (table: string) => (table === 'series' ? seriesQuery() : state.db!.from(table)) }
  return { supabase: client, createSupabaseAdmin: () => client }
})

import { resetAvailabilityColumnState } from '@/lib/availability-store'

function film(id: string, values: Partial<Row> = {}): Row {
  return {
    id,
    title: `Film ${id}`,
    original_title: null,
    year: 2020,
    poster_url: null,
    backdrop_url: null,
    overview: null,
    rating: 7,
    tmdb_id: 1,
    release_date: null,
    genres: null,
    pcloud_fileid: `/leon/media/films/${id}.mkv`,
    duration: null,
    formatted_runtime: null,
    movie_cast: null,
    director: null,
    subtitles: null,
    quality: null,
    trailer_url: null,
    is_transcoded: true,
    ...values,
  }
}

async function getMovies(query = '?type=movie') {
  vi.resetModules()
  const route = await import('@/app/api/media/grouped/route')
  const response = await route.GET(new Request(`http://localhost/api/media/grouped${query}`))
  return { status: response.status, body: await response.json() }
}

async function getSeries() {
  vi.resetModules()
  const route = await import('@/app/api/series/list/route')
  const response = await route.GET(new Request('http://localhost/api/series/list'))
  return { status: response.status, body: await response.json() }
}

beforeEach(() => {
  // Dropped on the NAS in the order a, b, c; converted in the order c, a, b
  state.db = createFakeDatabase({
    media: [
      film('a', { created_at: '2026-12-08T09:00:00+00:00', available_at: '2026-12-09T10:00:00+00:00' }),
      film('b', { created_at: '2026-12-08T10:00:00+00:00', available_at: '2026-12-10T05:00:00+00:00' }),
      film('c', { created_at: '2026-12-08T11:00:00+00:00', available_at: '2026-12-08T20:00:00+00:00' }),
      // Watchable, time not filled yet: by its arrival
      film('d', { created_at: '2026-12-09T12:00:00+00:00', available_at: null }),
      // Still converting: never listed
      film('e', { created_at: '2026-12-10T12:00:00+00:00', available_at: null, is_transcoded: false }),
    ],
  })
  state.series = [
    {
      id: 's1', title: 'Severance', created_at: '2025-03-01T10:00:00',
      episodes: [
        { season_number: 1, episode_number: 1, is_transcoded: true, available_at: '2025-03-02T10:00:00+00:00' },
        { season_number: 2, episode_number: 1, is_transcoded: true, available_at: '2026-12-09T22:00:00+00:00' },
        { season_number: 2, episode_number: 2, is_transcoded: false, available_at: null },
      ],
    },
    {
      id: 's2', title: 'Shogun', created_at: '2026-12-02T10:00:00',
      episodes: [{ season_number: 1, episode_number: 1, is_transcoded: true, available_at: null }],
    },
  ]
  state.seriesSelects = []
  resetAvailabilityColumnState()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
})

describe('/api/media/grouped', () => {
  it('lists watchable films, latest available first (an unknown time counts as the arrival)', async () => {
    const { status, body } = await getMovies()
    expect(status).toBe(200)
    // d has no time yet: its arrival (9 Dec, 12:00) puts it before a (available 9 Dec, 10:00)
    expect(body.media.map((movie: Row) => movie.id)).toEqual(['b', 'd', 'a', 'c'])
    expect(body.media[0].available_at).toBe('2026-12-10T05:00:00+00:00')
  })

  it('asks the database for that order too', async () => {
    await getMovies()
    const read = state.db!.requests.find((request) => request.table === 'media' && request.kind === 'select')
    expect(read?.columns).toEqual(expect.arrayContaining(['available_at', 'is_transcoded']))
  })

  it('keeps the same order in the server memory', async () => {
    vi.resetModules()
    const route = await import('@/app/api/media/grouped/route')
    const first = await (await route.GET(new Request('http://localhost/api/media/grouped?type=movie'))).json()
    const second = await (await route.GET(new Request('http://localhost/api/media/grouped?type=movie'))).json()
    expect(second.cached).toBe(true)
    expect(second.media.map((movie: Row) => movie.id)).toEqual(first.media.map((movie: Row) => movie.id))
  })

  it('answers the former list, by arrival, before the migration', async () => {
    state.db!.missingColumns.add('available_at')
    const { status, body } = await getMovies()
    expect(status).toBe(200)
    expect(body.media.map((movie: Row) => movie.id)).toEqual(['d', 'c', 'b', 'a'])
    expect(body.media[0]).not.toHaveProperty('available_at')
  })
})

describe('/api/series/list', () => {
  it('dates each series by its latest watchable episode', async () => {
    const { body } = await getSeries()
    const byId = Object.fromEntries(body.series.map((serie: Row) => [serie.id, serie]))
    expect(byId.s1.latest_available_at).toBe('2026-12-09T22:00:00.000Z')
    expect(byId.s2.latest_available_at).toBeNull()
    expect(state.seriesSelects[0]).toContain('available_at')
  })

  it('answers the former list before the migration', async () => {
    state.db!.missingColumns.add('available_at')
    const { status, body } = await getSeries()
    expect(status).toBe(200)
    expect(body.series).toHaveLength(2)
    expect(body.series[0]).not.toHaveProperty('latest_available_at')
    expect(body.series[0].seasons).toEqual([
      { season: 1, episodeCount: 1, total: 1, complete: true },
      { season: 2, episodeCount: 1, total: 2, complete: false },
    ])
  })
})
