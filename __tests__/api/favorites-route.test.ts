/**
 * Favorites routes (« Ma liste »): films and series.
 * - only « movie » and « series » are accepted, anything else is refused (400);
 * - the user always comes from the verified session, every query is filtered
 *   on that user, a userId sent by the client is ignored;
 * - the list only gives titles that still exist and can be watched: a film
 *   once converted, a series once at least one of its episodes is converted;
 * - type=all mixes films and series, most recently added first.
 * Supabase is replaced by a small in-memory fake.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

type Row = Record<string, unknown>
type Tables = Record<string, Row[]>
interface FakeResult { data: Row[] | Row | null; error: { code: string; message: string } | null }

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  sessionUserId: 'user-a' as string | null,
}))

class FakeQuery implements PromiseLike<FakeResult> {
  private operation: 'select' | 'insert' | 'delete' = 'select'
  private filters: Array<(row: Row) => boolean> = []
  private payload: Row = {}
  private one = false
  private max: number | null = null
  private orderBy: { column: string; ascending: boolean } | null = null

  constructor(private readonly tables: Tables, private readonly table: string) {}

  select(): this { return this }
  insert(row: Row): this { this.operation = 'insert'; this.payload = row; return this }
  delete(): this { this.operation = 'delete'; return this }
  eq(column: string, value: unknown): this { this.filters.push((row) => row[column] === value); return this }
  in(column: string, values: unknown[]): this { this.filters.push((row) => values.includes(row[column])); return this }
  order(column: string, options?: { ascending?: boolean }): this {
    this.orderBy = { column, ascending: options?.ascending ?? true }
    return this
  }
  limit(count: number): this { this.max = count; return this }
  maybeSingle(): this { this.one = true; return this }
  single(): this { this.one = true; return this }

  private run(): FakeResult {
    const rows = (this.tables[this.table] ??= [])
    const matches = (row: Row) => this.filters.every((filter) => filter(row))

    if (this.operation === 'insert') {
      const row = { id: `fav-${rows.length + 1}`, created_at: new Date().toISOString(), ...this.payload }
      rows.push(row)
      return { data: row, error: null }
    }
    if (this.operation === 'delete') {
      this.tables[this.table] = rows.filter((row) => !matches(row))
      return { data: null, error: null }
    }
    let selected = rows.filter(matches)
    if (this.orderBy) {
      const { column, ascending } = this.orderBy
      selected = [...selected].sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (ascending ? 1 : -1))
    }
    selected = selected.slice(0, this.max ?? undefined)
    if (this.one) return { data: selected[0] ?? null, error: null }
    return { data: selected, error: null }
  }

  then<TResult1 = FakeResult, TResult2 = never>(
    onfulfilled?: ((value: FakeResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.run()).then(onfulfilled, onrejected)
  }
}

vi.mock('@/lib/supabase', () => {
  const client = { from: (table: string) => new FakeQuery(state.tables, table) }
  return { createSupabaseAdmin: () => client }
})

vi.mock('@/lib/api-auth', () => ({
  requireAuth: async () => (
    state.sessionUserId
      ? { user: { id: state.sessionUserId, email: `${state.sessionUserId}@example.test` }, error: null }
      : { user: null, error: 'Non authentifié', status: 401 }
  ),
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

import { GET, POST, DELETE } from '@/app/api/favorites/route'
import { GET as CHECK } from '@/app/api/favorites/check/route'

const BASE = 'http://localhost:3000'

// Films and series are UUIDs in the database
const FILM = '11111111-1111-4111-8111-111111111111'
const FILM_NOT_CONVERTED = '22222222-2222-4222-8222-222222222222'
const SERIES = '33333333-3333-4333-8333-333333333333'
const SERIES_NOT_CONVERTED = '44444444-4444-4444-8444-444444444444'
const SERIES_GONE = '55555555-5555-4555-8555-555555555555'

function catalogue(): void {
  state.tables.media = [
    { id: FILM, title: 'Un film', year: 2001, poster_url: '/film.jpg', rating: 7.1, is_transcoded: true, pcloud_fileid: '/films/film.mkv' },
    { id: FILM_NOT_CONVERTED, title: 'Un film en conversion', year: 2002, is_transcoded: false },
  ]
  state.tables.series = [
    {
      id: SERIES, title: 'Une série', first_air_date: '2019-04-14', poster_url: '/serie.jpg', rating: 8.2, tmdb_id: 42,
      episodes: [{ is_transcoded: false }, { is_transcoded: true }],
    },
    {
      id: SERIES_NOT_CONVERTED, title: 'Une série en conversion', first_air_date: '2020-01-01',
      episodes: [{ is_transcoded: false }, { is_transcoded: null }],
    },
  ]
}

function favorite(userId: string, mediaId: string, mediaType: string, createdAt: string): Row {
  return { id: `fav-${userId}-${mediaId}`, user_id: userId, media_id: mediaId, media_type: mediaType, created_at: createdAt }
}

function favorites(): Row[] {
  return state.tables.favorites ?? []
}

function get(query: string): Promise<Response> {
  return GET(new NextRequest(`${BASE}/api/favorites${query}`))
}

function post(body: Row): Promise<Response> {
  return POST(new NextRequest(`${BASE}/api/favorites`, { method: 'POST', body: JSON.stringify(body) }))
}

function del(query: string): Promise<Response> {
  return DELETE(new NextRequest(`${BASE}/api/favorites?${query}`, { method: 'DELETE' }))
}

function check(query: string): Promise<Response> {
  return CHECK(new NextRequest(`${BASE}/api/favorites/check?${query}`))
}

beforeEach(() => {
  state.tables = {}
  state.sessionUserId = 'user-a'
  catalogue()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('accepted and refused kinds', () => {
  it('adds a series, sees it with check, removes it', async () => {
    const added = await post({ mediaId: SERIES, mediaType: 'series' })
    expect(added.status).toBe(200)
    expect((await added.json()).action).toBe('added')
    expect(favorites()).toEqual([expect.objectContaining({ media_id: SERIES, media_type: 'series', user_id: 'user-a' })])

    expect((await (await check(`mediaId=${SERIES}&mediaType=series`)).json()).isFavorite).toBe(true)
    // The same id as a film is another favorite
    expect((await (await check(`mediaId=${SERIES}&mediaType=movie`)).json()).isFavorite).toBe(false)

    const removed = await del(`mediaId=${SERIES}&mediaType=series`)
    expect(removed.status).toBe(200)
    expect(favorites()).toEqual([])
  })

  it('still takes a film, and a film when no kind is given', async () => {
    expect((await post({ mediaId: FILM, mediaType: 'movie' })).status).toBe(200)
    expect((await post({ mediaId: FILM_NOT_CONVERTED })).status).toBe(200)
    expect(favorites().map((f) => f.media_type)).toEqual(['movie', 'movie'])
  })

  it('does not add the same title twice', async () => {
    await post({ mediaId: SERIES, mediaType: 'series' })
    const again = await post({ mediaId: SERIES, mediaType: 'series' })
    expect((await again.json()).action).toBe('already_exists')
    expect(favorites()).toHaveLength(1)
  })

  it.each(['episode', 'tv', 'MOVIE', 42])('refuses the kind %s everywhere', async (kind) => {
    const added = await post({ mediaId: SERIES, mediaType: kind })
    expect(added.status).toBe(400)
    expect(favorites()).toEqual([])

    state.tables.favorites = [favorite('user-a', SERIES, 'series', '2026-12-01T10:00:00Z')]
    expect((await del(`mediaId=${SERIES}&mediaType=${kind}`)).status).toBe(400)
    expect(favorites()).toHaveLength(1)
    expect((await check(`mediaId=${SERIES}&mediaType=${kind}`)).status).toBe(400)
    expect((await get(`?type=${kind}`)).status).toBe(400)
  })

  it('asks for a mediaId', async () => {
    expect((await post({ mediaType: 'series' })).status).toBe(400)
    expect((await del('mediaType=series')).status).toBe(400)
  })

  it('refuses everything without a session', async () => {
    state.sessionUserId = null
    expect((await get('?type=all')).status).toBe(401)
    expect((await post({ mediaId: SERIES, mediaType: 'series' })).status).toBe(401)
    expect((await del(`mediaId=${SERIES}&mediaType=series`)).status).toBe(401)
    expect((await check(`mediaId=${SERIES}&mediaType=series`)).status).toBe(401)
  })
})

describe('each user has their own list', () => {
  it('writes for the session user, never for the userId sent by the client', async () => {
    await post({ mediaId: SERIES, mediaType: 'series', userId: 'user-b' })
    expect(favorites()).toEqual([expect.objectContaining({ user_id: 'user-a' })])
  })

  it('reads only the session user’s favorites', async () => {
    state.tables.favorites = [
      favorite('user-a', SERIES, 'series', '2026-12-01T10:00:00Z'),
      favorite('user-b', FILM, 'movie', '2026-12-02T10:00:00Z'),
    ]
    const body = await (await get('?type=all&userId=user-b')).json()
    expect(body.favorites.map((f: Row) => f.id)).toEqual([SERIES])

    expect((await (await check(`mediaId=${FILM}&mediaType=movie&userId=user-b`)).json()).isFavorite).toBe(false)
  })

  it('removes only from the session user’s list', async () => {
    state.tables.favorites = [
      favorite('user-a', SERIES, 'series', '2026-12-01T10:00:00Z'),
      favorite('user-b', SERIES, 'series', '2026-12-02T10:00:00Z'),
    ]
    await del(`mediaId=${SERIES}&mediaType=series&userId=user-b`)
    expect(favorites().map((f) => f.user_id)).toEqual(['user-b'])
  })
})

describe('the list', () => {
  beforeEach(() => {
    state.tables.favorites = [
      favorite('user-a', FILM, 'movie', '2026-12-01T10:00:00Z'),
      favorite('user-a', SERIES, 'series', '2026-12-03T10:00:00Z'),
      favorite('user-a', FILM_NOT_CONVERTED, 'movie', '2026-12-04T10:00:00Z'),
      favorite('user-a', SERIES_NOT_CONVERTED, 'series', '2026-12-05T10:00:00Z'),
      favorite('user-a', SERIES_GONE, 'series', '2026-12-06T10:00:00Z'),
    ]
  })

  it('type=all mixes films and series, most recently added first', async () => {
    const body = await (await get('?type=all')).json()
    expect(body.favorites.map((f: Row) => [f.media_type, f.id])).toEqual([
      ['series', SERIES],
      ['movie', FILM],
    ])
  })

  it('leaves out a series without any converted episode, and one that no longer exists', async () => {
    const body = await (await get('?type=series')).json()
    expect(body.favorites.map((f: Row) => f.id)).toEqual([SERIES])
  })

  it('leaves out a film that is not converted', async () => {
    const body = await (await get('?type=movie')).json()
    expect(body.favorites.map((f: Row) => f.id)).toEqual([FILM])
  })

  it('gives films only when no type is asked (the Films page row)', async () => {
    const body = await (await get('')).json()
    expect(body.favorites.map((f: Row) => f.media_type)).toEqual(['movie'])
  })

  it('gives a series what its card and its sheet read', async () => {
    const body = await (await get('?type=series')).json()
    expect(body.favorites[0]).toMatchObject({
      media_type: 'series',
      id: SERIES,
      title: 'Une série',
      year: 2019,
      first_air_date: '2019-04-14',
      poster_url: '/serie.jpg',
      rating: 8.2,
      tmdb_id: 42,
      favorited_at: '2026-12-03T10:00:00Z',
    })
    expect(body.favorites[0]).not.toHaveProperty('formatted_runtime')
  })

  it('answers an empty list without a favorite', async () => {
    state.tables.favorites = []
    const body = await (await get('?type=all')).json()
    expect(body).toEqual({ success: true, favorites: [] })
  })
})
