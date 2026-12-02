/**
 * Playback position routes: a position is strictly personal.
 * The user always comes from the verified session; a userId sent by the
 * client is ignored. Supabase is replaced by a small in-memory fake that
 * enforces the unique (media_id, user_id) index.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

type Row = Record<string, unknown>
type Tables = Record<string, Row[]>
interface FakeError { code: string; message: string }
interface FakeResult { data: Row[] | Row | null; error: FakeError | null; count: number | null }

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  sessionUserId: 'user-a',
}))

class FakeQuery implements PromiseLike<FakeResult> {
  private operation: 'select' | 'insert' | 'update' | 'delete' = 'select'
  private filters: Array<(row: Row) => boolean> = []
  private payload: Row = {}
  private single = false
  private max: number | null = null

  constructor(private readonly tables: Tables, private readonly table: string) {}

  select(): this { return this }
  insert(row: Row): this { this.operation = 'insert'; this.payload = row; return this }
  update(row: Row): this { this.operation = 'update'; this.payload = row; return this }
  delete(): this { this.operation = 'delete'; return this }
  eq(column: string, value: unknown): this { this.filters.push((row) => row[column] === value); return this }
  is(column: string, value: null): this { this.filters.push((row) => (row[column] ?? null) === value); return this }
  in(column: string, values: unknown[]): this { this.filters.push((row) => values.includes(row[column])); return this }
  gt(column: string, value: number): this { this.filters.push((row) => Number(row[column]) > value); return this }
  order(): this { return this }
  limit(count: number): this { this.max = count; return this }
  maybeSingle(): this { this.single = true; return this }

  private run(): FakeResult {
    const rows = (this.tables[this.table] ??= [])
    const matches = (row: Row) => this.filters.every((filter) => filter(row))

    if (this.operation === 'insert') {
      const duplicate = this.table === 'playback_positions' && rows.some(
        (row) => row.media_id === this.payload.media_id && (row.user_id ?? null) === (this.payload.user_id ?? null)
      )
      if (duplicate) return { data: null, error: { code: '23505', message: 'duplicate key' }, count: null }
      rows.push({ id: `row-${rows.length + 1}`, ...this.payload })
      return { data: null, error: null, count: null }
    }
    if (this.operation === 'update') {
      rows.filter(matches).forEach((row) => Object.assign(row, this.payload))
      return { data: null, error: null, count: null }
    }
    if (this.operation === 'delete') {
      const kept = rows.filter((row) => !matches(row))
      const count = rows.length - kept.length
      this.tables[this.table] = kept
      return { data: null, error: null, count }
    }
    const selected = rows.filter(matches).slice(0, this.max ?? undefined)
    if (this.single) {
      if (selected.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' }, count: null }
      return { data: selected[0] ?? null, error: null, count: null }
    }
    return { data: selected, error: null, count: null }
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
  return {
    createSupabaseAdmin: () => client,
    // The anonymous client must not be used by these routes any more
    createSupabaseClient: () => { throw new Error('anonymous client used') },
  }
})

vi.mock('@/lib/api-auth', () => ({
  requireAuth: async () => (
    state.sessionUserId
      ? { user: { id: state.sessionUserId, email: `${state.sessionUserId}@example.test` }, error: null }
      : { user: null, error: 'Non authentifié', status: 401 }
  ),
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

import { GET, POST, DELETE } from '@/app/api/playback-position/route'
import { POST as BEACON } from '@/app/api/playback-position/beacon/route'
import { GET as BATCH } from '@/app/api/playback-position/batch/route'
import { GET as IN_PROGRESS } from '@/app/api/media/in-progress/route'
import { resolvePositionAction } from '@/lib/playback-positions'

const BASE = 'http://localhost:3000'
const MEDIA = 'media-1'

function positions(): Row[] {
  return state.tables.playback_positions ?? []
}

function asUser(userId: string): void {
  state.sessionUserId = userId
}

function post(body: Row): Promise<Response> {
  return POST(new NextRequest(`${BASE}/api/playback-position`, { method: 'POST', body: JSON.stringify(body) }))
}

function get(query: string): Promise<Response> {
  return GET(new NextRequest(`${BASE}/api/playback-position?${query}`))
}

function del(query: string): Promise<Response> {
  return DELETE(new NextRequest(`${BASE}/api/playback-position?${query}`, { method: 'DELETE' }))
}

describe('playback position routes', () => {
  beforeEach(() => {
    state.tables = { playback_positions: [], watch_history: [], media: [], episodes: [] }
    asUser('user-a')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('saves the position under the session user, never anonymously', async () => {
    const response = await post({ mediaId: MEDIA, currentTime: 120, duration: 7200 })
    expect(response.status).toBe(200)
    expect(positions()).toEqual([expect.objectContaining({ media_id: MEDIA, user_id: 'user-a', position: 120 })])
  })

  it('ignores a userId sent in the body', async () => {
    await post({ mediaId: MEDIA, currentTime: 120, duration: 7200, userId: 'user-b' })
    expect(positions().map((row) => row.user_id)).toEqual(['user-a'])
  })

  it('keeps one position per user for the same media', async () => {
    await post({ mediaId: MEDIA, currentTime: 100, duration: 7200 })
    asUser('user-b')
    await post({ mediaId: MEDIA, currentTime: 900, duration: 7200 })
    await post({ mediaId: MEDIA, currentTime: 950, duration: 7200 })

    expect(positions()).toHaveLength(2)
    expect((await (await get(`mediaId=${MEDIA}`)).json()).currentTime).toBe(950)
    asUser('user-a')
    expect((await (await get(`mediaId=${MEDIA}`)).json()).currentTime).toBe(100)
  })

  it('never reads the position of another user, even with their userId', async () => {
    asUser('user-b')
    await post({ mediaId: MEDIA, currentTime: 900, duration: 7200 })
    asUser('user-a')

    const body = await (await get(`mediaId=${MEDIA}&userId=user-b`)).json()
    expect(body).toEqual({ currentTime: null })
  })

  it('never overwrites or deletes the position of another user', async () => {
    asUser('user-b')
    await post({ mediaId: MEDIA, currentTime: 900, duration: 7200 })
    asUser('user-a')

    await post({ mediaId: MEDIA, currentTime: 0, userId: 'user-b' })
    const response = await del(`mediaId=${MEDIA}&userId=user-b`)

    expect((await response.json()).deleted).toBe(0)
    expect(positions()).toEqual([expect.objectContaining({ user_id: 'user-b', position: 900 })])
  })

  it('deletes the own position without a userId parameter', async () => {
    await post({ mediaId: MEDIA, currentTime: 120, duration: 7200 })
    const response = await del(`mediaId=${MEDIA}`)
    expect(response.status).toBe(200)
    expect((await response.json()).deleted).toBe(1)
    expect(positions()).toHaveLength(0)
  })

  it('records the watch history under the session user when the media is finished', async () => {
    await post({ mediaId: MEDIA, currentTime: 120, duration: 7200 })
    const body = await (await post({ mediaId: MEDIA, currentTime: 7000, duration: 7200, userId: 'user-b' })).json()

    expect(body).toMatchObject({ success: true, action: 'completed' })
    expect(positions()).toHaveLength(0)
    expect(state.tables.watch_history).toEqual([expect.objectContaining({ user_id: 'user-a', media_id: MEDIA })])
  })

  it('rejects an invalid position', async () => {
    expect((await post({ mediaId: MEDIA, currentTime: -5 })).status).toBe(400)
    expect((await post({ currentTime: 5 })).status).toBe(400)
  })

  it('answers 401 without a session', async () => {
    asUser('')
    expect((await post({ mediaId: MEDIA, currentTime: 120 })).status).toBe(401)
    expect((await get(`mediaId=${MEDIA}`)).status).toBe(401)
    expect(positions()).toHaveLength(0)
  })

  it('beacon saves under the session user and ignores a userId in the body', async () => {
    const send = (position: number) => BEACON(new NextRequest(`${BASE}/api/playback-position/beacon`, {
      method: 'POST',
      body: JSON.stringify({ mediaId: MEDIA, position, duration: 7200, userId: 'user-b' }),
    }))

    expect((await send(300)).status).toBe(204)
    expect((await send(400)).status).toBe(204)
    expect(positions()).toEqual([expect.objectContaining({ user_id: 'user-a', position: 400 })])
  })

  it('beacon past the threshold records the history and clears the position, like the main route', async () => {
    const send = (position: number, duration: number | null) => BEACON(new NextRequest(`${BASE}/api/playback-position/beacon`, {
      method: 'POST',
      body: JSON.stringify({ mediaId: MEDIA, position, duration, media_type: 'episode', userId: 'user-b' }),
    }))

    expect((await send(6800, 7200)).status).toBe(204)
    expect(positions()).toHaveLength(1)

    expect((await send(6840, 7200)).status).toBe(204)
    expect(positions()).toHaveLength(0)
    expect(state.tables.watch_history).toEqual([
      expect.objectContaining({ user_id: 'user-a', media_id: MEDIA, media_type: 'episode', watch_duration: 6840, completed: true }),
    ])
  })

  it('beacon with position 0 clears the position without a history line', async () => {
    await post({ mediaId: MEDIA, currentTime: 6000, duration: 7200 })
    const response = await BEACON(new NextRequest(`${BASE}/api/playback-position/beacon`, {
      method: 'POST',
      body: JSON.stringify({ mediaId: MEDIA, position: 0, duration: null }),
    }))

    expect(response.status).toBe(204)
    expect(positions()).toHaveLength(0)
    expect(state.tables.watch_history).toHaveLength(0)
  })

  it('beacon never completes or clears the position of another user', async () => {
    asUser('user-b')
    await post({ mediaId: MEDIA, currentTime: 900, duration: 7200 })
    asUser('user-a')

    await BEACON(new NextRequest(`${BASE}/api/playback-position/beacon`, {
      method: 'POST',
      body: JSON.stringify({ mediaId: MEDIA, position: 7000, duration: 7200, userId: 'user-b' }),
    }))

    expect(positions()).toEqual([expect.objectContaining({ user_id: 'user-b', position: 900 })])
    expect(state.tables.watch_history).toEqual([expect.objectContaining({ user_id: 'user-a' })])
  })

  it('a finish request after the announcement adds no second history line', async () => {
    await post({ mediaId: MEDIA, currentTime: 6000, duration: 7200 })
    await post({ mediaId: MEDIA, currentTime: 6900, duration: 7200 })
    await del(`mediaId=${MEDIA}&recordHistory=true&mediaType=movie`)

    expect(state.tables.watch_history).toHaveLength(1)
  })

  it('batch returns only the positions of the session user', async () => {
    await post({ mediaId: 'media-1', currentTime: 100, duration: 7200 })
    asUser('user-b')
    await post({ mediaId: 'media-1', currentTime: 900, duration: 7200 })
    await post({ mediaId: 'media-2', currentTime: 500, duration: 7200 })
    asUser('user-a')

    const response = await BATCH(new NextRequest(`${BASE}/api/playback-position/batch?mediaIds=media-1,media-2&userId=user-b`))
    const body = await response.json()
    expect(Object.keys(body.positions)).toEqual(['media-1'])
    expect(body.positions['media-1'].currentTime).toBe(100)
  })

  function batch(query: string): Promise<Response> {
    return BATCH(new NextRequest(`${BASE}/api/playback-position/batch?${query}`))
  }

  function history(userId: string, mediaId: string, watchedAt: string, completed = true): Row {
    return { user_id: userId, media_id: mediaId, media_type: 'episode', completed, watched_at: watchedAt, created_at: watchedAt }
  }

  it('batch returns only the episodes finished by the session user', async () => {
    state.tables.watch_history = [
      history('user-a', 'ep-1', '2026-12-02T10:00:00Z'),
      history('user-b', 'ep-2', '2026-12-02T11:00:00Z'),
      // Not finished: left in the middle
      history('user-a', 'ep-3', '2026-12-02T12:00:00Z', false),
      // Finished, but not asked for
      history('user-a', 'ep-9', '2026-12-02T13:00:00Z'),
      // Old line without a user
      { media_id: 'ep-2', media_type: 'episode', completed: true, watched_at: '2026-12-02T14:00:00Z' },
    ]

    const response = await batch('mediaIds=ep-1,ep-2,ep-3')
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.completed).toEqual({ 'ep-1': { watchedAt: '2026-12-02T10:00:00Z' } })
  })

  it('batch ignores a userId sent in the query for the finished episodes', async () => {
    state.tables.watch_history = [
      history('user-a', 'ep-1', '2026-12-02T10:00:00Z'),
      history('user-b', 'ep-2', '2026-12-02T11:00:00Z'),
    ]

    const body = await (await batch('mediaIds=ep-1,ep-2&userId=user-b')).json()
    expect(Object.keys(body.completed)).toEqual(['ep-1'])
  })

  it('batch answers 401 without a session and gives nothing away', async () => {
    state.tables.watch_history = [history('user-a', 'ep-1', '2026-12-02T10:00:00Z')]
    state.sessionUserId = ''

    const response = await batch('mediaIds=ep-1&userId=user-a')
    expect(response.status).toBe(401)
    const body = await response.json()
    expect(body.completed).toBeUndefined()
    expect(body.positions).toBeUndefined()
  })

  it('batch gives one entry per episode watched several times, dated by the latest viewing', async () => {
    state.tables.watch_history = [
      history('user-a', 'ep-1', '2026-12-01T10:00:00Z'),
      history('user-a', 'ep-1', '2026-12-02T21:30:00Z'),
      history('user-a', 'ep-1', '2026-11-28T08:00:00Z'),
      // A later viewing by someone else must not move the date
      history('user-b', 'ep-1', '2026-12-02T23:00:00Z'),
    ]

    const body = await (await batch('mediaIds=ep-1')).json()
    expect(body.completed).toEqual({ 'ep-1': { watchedAt: '2026-12-02T21:30:00Z' } })
  })

  it('batch returns an episode finished then started again as both finished and in progress', async () => {
    await post({ mediaId: 'ep-1', currentTime: 2300, duration: 2400, media_type: 'episode' })
    await post({ mediaId: 'ep-1', currentTime: 300, duration: 2400, media_type: 'episode' })

    const body = await (await batch('mediaIds=ep-1')).json()
    expect(Object.keys(body.completed)).toEqual(['ep-1'])
    expect(body.positions['ep-1'].currentTime).toBe(300)
  })

  it('in-progress returns only the titles of the session user', async () => {
    state.tables.media = [
      { id: 'media-1', title: 'One', is_transcoded: true },
      { id: 'media-2', title: 'Two', is_transcoded: true },
    ]
    await post({ mediaId: 'media-1', currentTime: 600, duration: 7200 })
    asUser('user-b')
    await post({ mediaId: 'media-2', currentTime: 700, duration: 7200 })
    asUser('user-a')

    const response = await IN_PROGRESS(new NextRequest(`${BASE}/api/media/in-progress?userId=user-b`))
    const body = await response.json()
    expect(body.media.map((item: Row) => item.id)).toEqual(['media-1'])
  })
})

describe('resolvePositionAction', () => {
  it('distinguishes a finished media, a reset and a position to keep', () => {
    expect(resolvePositionAction(6900, 7200)).toBe('completed')
    expect(resolvePositionAction(0, 7200)).toBe('deleted')
    expect(resolvePositionAction(0, null)).toBe('deleted')
    expect(resolvePositionAction(120, 7200)).toBe('saved')
    expect(resolvePositionAction(120, null)).toBe('saved')
  })
})
