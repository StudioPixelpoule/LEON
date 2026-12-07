/**
 * GET /api/admin/library-search in list mode (ADMIN-4A): refused to anyone
 * but an administrator; lists the most recent titles without a search, the
 * matches by title or by person with one; cuts slices; gives each row its
 * conversion state; writes nothing. Without view=list the former answer is
 * unchanged. ADMIN-4C: counts the rows without a poster and keeps only them
 * with poster=missing.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

interface Recorded {
  table: string
  columns: string
  /** The `or` filters, joined by " & " when there are several (all applied) */
  or: string | null
  orders: string[]
  range: [number, number] | null
  filters: string[]
}

const state = vi.hoisted(() => ({
  auth: 'admin' as 'admin' | 'anonymous',
  queries: [] as Recorded[],
  /** Count readings (head: true), kept apart from the readings of rows */
  counts: [] as Recorded[],
  countAnswer: (_query: Recorded): { count?: number | null; error?: { message: string } | null } => ({ count: 0 }),
  writes: [] as string[],
  answer: (_query: Recorded): { data?: unknown; count?: number; error?: { message: string } | null } => ({ data: [] }),
  activeJobs: [] as Array<{ filepath: string }>,
  serviceFails: false,
  markers: {} as Record<string, string>,
}))

function query(table: string) {
  const recorded: Recorded = { table, columns: '', or: null, orders: [], range: null, filters: [] }
  let head = false
  const builder = {
    select: (columns: string, options?: { head?: boolean }) => { recorded.columns = columns; head = options?.head === true; return builder },
    or: (filter: string) => { recorded.or = recorded.or === null ? filter : `${recorded.or} & ${filter}`; return builder },
    order: (column: string, options?: { ascending?: boolean }) => {
      recorded.orders.push(options?.ascending === false ? `${column} desc` : column)
      return builder
    },
    range: (from: number, to: number) => { recorded.range = [from, to]; return builder },
    limit: () => builder,
    in: (column: string, values: string[]) => { recorded.filters.push(`${column} in ${values.join('+')}`); return builder },
    not: (column: string, operator: string, value: unknown) => { recorded.filters.push(`${column} not ${operator} ${String(value)}`); return builder },
    insert: () => { state.writes.push(table); return builder },
    update: () => { state.writes.push(table); return builder },
    upsert: () => { state.writes.push(table); return builder },
    delete: () => { state.writes.push(table); return builder },
    then: <T>(resolve: (value: unknown) => T) => {
      if (head) {
        state.counts.push(recorded)
        const answer = state.countAnswer(recorded)
        return Promise.resolve({ data: null, count: answer.count ?? null, error: answer.error ?? null }).then(resolve)
      }
      state.queries.push(recorded)
      const answer = state.answer(recorded)
      return Promise.resolve({ data: answer.data ?? [], count: answer.count ?? null, error: answer.error ?? null }).then(resolve)
    },
  }
  return builder
}

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({ from: (table: string) => query(table) }),
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => state.auth === 'admin'
    ? { user: { id: 'admin-id', email: 'admin@example.test' }, error: null }
    : { user: null, error: 'Accès réservé aux administrateurs', status: 403 },
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

vi.mock('@/lib/transcoding-service', () => ({
  default: {
    getStats: async () => {
      if (state.serviceFails) throw new Error('service down')
      return { activeJobs: state.activeJobs }
    },
  },
}))

vi.mock('@/lib/transcoded-dir', () => ({
  findTranscodedDir: (filepath: string) => (filepath in state.markers ? `/transcoded${filepath}` : null),
}))

vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>()
  const readFile = async (file: string) => {
    const filepath = String(file).replace(/^\/transcoded/, '').replace(/\/\.done$/, '')
    if (!(filepath in state.markers)) throw new Error('ENOENT')
    return state.markers[filepath]
  }
  return { ...actual, default: { ...actual, readFile }, readFile }
})

import { GET } from '@/app/api/admin/library-search/route'

function call(search: string) {
  return GET(new NextRequest(`http://localhost:3000/api/admin/library-search?${search}`))
}

const ID_A = '11111111-1111-4111-8111-111111111111'
const ID_B = '22222222-2222-4222-8222-222222222222'
const ID_C = '33333333-3333-4333-8333-333333333333'

function movie(id: string, title: string, extra: Record<string, unknown> = {}) {
  return { id, title, year: 2024, poster_url: null, pcloud_fileid: `/films/${title}.mkv`, tmdb_id: 1, created_at: '2026-12-01T00:00:00Z', is_transcoded: true, ...extra }
}

function isPeopleQuery(recorded: Recorded) {
  return recorded.columns.includes('movie_cast') || recorded.columns === 'id, created_by'
}

describe('GET /api/admin/library-search', () => {
  beforeEach(() => {
    state.auth = 'admin'
    state.queries = []
    state.counts = []
    state.countAnswer = () => ({ count: 0 })
    state.writes = []
    state.answer = () => ({ data: [] })
    state.activeJobs = []
    state.serviceFails = false
    state.markers = {}
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('is refused to anyone but an administrator', async () => {
    state.auth = 'anonymous'
    const response = await call('view=list&type=movie')
    expect(response.status).toBe(403)
    expect(state.queries).toHaveLength(0)
  })

  it('keeps the former answer without view=list', async () => {
    const short = await (await call('q=d')).json()
    expect(short).toEqual({ success: true, results: { movies: [], series: [] } })
    expect(state.queries).toHaveLength(0)

    state.answer = (recorded) => recorded.table === 'media' ? { data: [{ id: ID_A, title: 'Dune' }] } : { data: [] }
    const found = await (await call('q=dune')).json()
    expect(found).toEqual({ success: true, results: { movies: [{ id: ID_A, title: 'Dune' }], series: [] } })
    expect(state.queries.find((recorded) => recorded.table === 'media')?.or).toBe('title.ilike.%dune%,original_title.ilike.%dune%')
  })

  it('lists the films added most recently, with their conversion state', async () => {
    state.answer = () => ({
      count: 522,
      data: [
        movie(ID_A, 'Dune'),
        movie(ID_B, 'Zootopie 2', { is_transcoded: false }),
        movie(ID_C, 'Heat', { is_transcoded: false }),
      ],
    })
    state.activeJobs = [{ filepath: '/films/Zootopie 2.mkv' }]
    state.markers = { '/films/Dune.mkv': '2026-12-04T07:17:00.000Z\n' }

    const response = await call('view=list&type=movie')
    const body = await response.json()

    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(body.total).toBe(522)
    expect(body.peopleSearched).toBe(true)
    expect(body.results.series).toEqual([])
    expect(body.results.movies.map((row: { title: string; conversion: string; converted_at: string | null }) => [row.title, row.conversion, row.converted_at])).toEqual([
      ['Dune', 'converted', '2026-12-04T07:17:00.000Z'],
      ['Zootopie 2', 'converting', null],
      ['Heat', 'pending', null],
    ])

    expect(state.queries).toHaveLength(1)
    const [list] = state.queries
    expect(list.table).toBe('media')
    expect(list.or).toBeNull()
    expect(list.orders).toEqual(['created_at desc', 'id'])
    expect(list.range).toEqual([0, 49])
    expect(state.writes).toEqual([])
  })

  it('cuts the slice asked, within bounds', async () => {
    await call('view=list&type=movie&offset=50&limit=50')
    expect(state.queries[0].range).toEqual([50, 99])
    await call('view=list&type=movie&offset=-3&limit=9999')
    expect(state.queries[1].range).toEqual([0, 99])
  })

  it('says "converted" without a date when the end marker is missing or unreadable', async () => {
    state.answer = () => ({ count: 2, data: [movie(ID_A, 'Dune'), movie(ID_B, 'Heat')] })
    state.markers = { '/films/Heat.mkv': 'not a date' }
    const body = await (await call('view=list&type=movie')).json()
    expect(body.results.movies.map((row: { conversion: string; converted_at: string | null }) => [row.conversion, row.converted_at]))
      .toEqual([['converted', null], ['converted', null]])
  })

  it('still lists when the transcoding service cannot be read', async () => {
    state.serviceFails = true
    state.answer = () => ({ count: 1, data: [movie(ID_A, 'Dune', { is_transcoded: false })] })
    const body = await (await call('view=list&type=movie')).json()
    expect(body.results.movies[0].conversion).toBe('pending')
  })

  it('searches films by title and by the name of a director or cast member', async () => {
    state.answer = (recorded) => {
      if (isPeopleQuery(recorded)) {
        return {
          data: [
            { id: ID_A, director: { name: 'Denis Villeneuve' }, c0: 'Timothée Chalamet', c1: 'Zendaya' },
            { id: ID_B, director: 'Michael Mann', c0: 'Al Pacino' },
            { id: ID_C, director: null, c0: 'Chalamet Senior', c1: null },
            { id: 'not-a-uuid', director: 'Chalamet' },
          ],
        }
      }
      return { count: 2, data: [movie(ID_A, 'Dune'), movie(ID_C, 'Autre')] }
    }

    const body = await (await call('view=list&type=movie&q=chalamet')).json()
    expect(body.total).toBe(2)
    expect(body.peopleSearched).toBe(true)

    const people = state.queries.find(isPeopleQuery)
    expect(people?.columns).toContain('c0:movie_cast->0->>name')
    expect(people?.columns).toContain('c9:movie_cast->9->>name')
    expect(people?.columns).not.toContain('c10:')

    const list = state.queries.find((recorded) => !isPeopleQuery(recorded))
    expect(list?.or).toBe(`title.ilike."%chalamet%",original_title.ilike."%chalamet%",id.in.(${ID_A},${ID_C})`)
    expect(list?.orders).toEqual(['title', 'id'])
    expect(state.writes).toEqual([])
  })

  it('falls back to the titles when the names cannot be read', async () => {
    state.answer = (recorded) => isPeopleQuery(recorded)
      ? { error: { message: 'column does not exist' } }
      : { count: 1, data: [movie(ID_A, 'Dune')] }
    const body = await (await call('view=list&type=movie&q=dune')).json()
    expect(body.peopleSearched).toBe(false)
    expect(body.results.movies).toHaveLength(1)
    expect(state.queries.find((recorded) => !isPeopleQuery(recorded))?.or).toBe('title.ilike."%dune%",original_title.ilike."%dune%"')
  })

  it('treats a text under two characters as no search', async () => {
    await call('view=list&type=movie&q=d')
    expect(state.queries).toHaveLength(1)
    expect(state.queries[0].or).toBeNull()
    expect(state.queries[0].orders[0]).toBe('created_at desc')
  })

  it('lists the series with their converted episodes', async () => {
    state.answer = (recorded) => {
      if (recorded.table === 'series') {
        return {
          count: 42,
          data: [
            { id: ID_A, title: 'Dark', first_air_date: '2017-12-01', poster_url: null, tmdb_id: 1, created_at: null, episodes: [{ count: 26 }] },
            { id: ID_B, title: 'Severance', first_air_date: '2022-02-18', poster_url: null, tmdb_id: 2, created_at: null, episodes: [{ count: 19 }] },
            { id: ID_C, title: 'Vide', first_air_date: null, poster_url: null, tmdb_id: null, created_at: null, episodes: [{ count: 0 }] },
          ],
        }
      }
      return {
        data: [
          { series_id: ID_B, filepath: '/series/Severance/S02E01.mkv' },
          { series_id: ID_B, filepath: '/series/Severance/S02E02.mkv' },
        ],
      }
    }

    const body = await (await call('view=list&type=series')).json()
    expect(body.total).toBe(42)
    expect(body.results.movies).toEqual([])
    expect(body.results.series.map((row: { title: string; episode_count: number; converted_episodes: number; conversion: string }) =>
      [row.title, row.episode_count, row.converted_episodes, row.conversion])).toEqual([
      ['Dark', 26, 26, 'converted'],
      ['Severance', 19, 17, 'pending'],
      ['Vide', 0, 0, 'pending'],
    ])
    expect(body.results.series[0]).not.toHaveProperty('episodes')

    const episodes = state.queries.find((recorded) => recorded.table === 'episodes')
    expect(episodes?.filters).toEqual([`series_id in ${ID_A}+${ID_B}+${ID_C}`, 'is_transcoded not is true'])
    expect(state.writes).toEqual([])
  })

  it('marks a series whose episode is being converted, and searches its creators', async () => {
    state.activeJobs = [{ filepath: '/series/Severance/S02E02.mkv' }]
    state.answer = (recorded) => {
      if (isPeopleQuery(recorded)) return { data: [{ id: ID_B, created_by: ['Dan Erickson'] }, { id: ID_A, created_by: null }] }
      if (recorded.table === 'series') {
        return { count: 1, data: [{ id: ID_B, title: 'Severance', first_air_date: null, poster_url: null, tmdb_id: 2, created_at: null, episodes: [{ count: 19 }] }] }
      }
      return { data: [{ series_id: ID_B, filepath: '/series/Severance/S02E02.mkv' }] }
    }

    const body = await (await call('view=list&type=series&q=erickson')).json()
    expect(body.results.series[0].conversion).toBe('converting')
    expect(state.queries.find((recorded) => recorded.table === 'series' && !isPeopleQuery(recorded))?.or)
      .toBe(`title.ilike."%erickson%",original_title.ilike."%erickson%",id.in.(${ID_B})`)
  })

  describe('without a poster (ADMIN-4C)', () => {
    const MISSING = 'poster_url.is.null,poster_url.eq."",poster_url.like.*placeholder*,tmdb_id.is.null,tmdb_id.eq.0'

    it('counts the films without a poster, whatever the search, and writes nothing', async () => {
      state.countAnswer = (recorded) => recorded.table === 'media' ? { count: 12 } : { count: 99 }
      state.answer = () => ({ count: 1, data: [movie(ID_A, 'Dune')] })

      const body = await (await call('view=list&type=movie&q=dune')).json()
      expect(body.missingPosters).toBe(12)
      expect(state.counts).toHaveLength(1)
      expect(state.counts[0]).toMatchObject({ table: 'media', columns: 'id', or: MISSING })
      // The search does not narrow the count
      expect(state.counts[0].or).not.toContain('dune')
      expect(state.writes).toEqual([])
    })

    it('counts the series without a poster', async () => {
      state.countAnswer = (recorded) => recorded.table === 'series' ? { count: 3 } : { count: 99 }
      const body = await (await call('view=list&type=series')).json()
      expect(body.missingPosters).toBe(3)
      expect(state.counts[0]).toMatchObject({ table: 'series', or: MISSING })
    })

    it('answers null when the count cannot be read, and still lists', async () => {
      state.countAnswer = () => ({ error: { message: 'timeout' } })
      state.answer = () => ({ count: 1, data: [movie(ID_A, 'Dune')] })
      const body = await (await call('view=list&type=movie')).json()
      expect(body.missingPosters).toBeNull()
      expect(body.results.movies).toHaveLength(1)
    })

    it('keeps only the rows without a poster with poster=missing', async () => {
      await call('view=list&type=movie&poster=missing')
      expect(state.queries[0].or).toBe(MISSING)
      expect(state.queries[0].orders).toEqual(['created_at desc', 'id'])

      await call('view=list&type=series&poster=missing')
      expect(state.queries.find((recorded) => recorded.table === 'series')?.or).toBe(MISSING)
    })

    it('applies both the poster rule and the search', async () => {
      state.answer = (recorded) => isPeopleQuery(recorded) ? { data: [] } : { count: 0, data: [] }
      await call('view=list&type=movie&poster=missing&q=dune')
      const list = state.queries.find((recorded) => !isPeopleQuery(recorded))
      expect(list?.or).toBe(`${MISSING} & title.ilike."%dune%",original_title.ilike."%dune%"`)
      expect(list?.orders).toEqual(['title', 'id'])
    })

    it('ignores any other value of poster', async () => {
      await call('view=list&type=movie&poster=yes')
      expect(state.queries[0].or).toBeNull()
    })
  })
})
