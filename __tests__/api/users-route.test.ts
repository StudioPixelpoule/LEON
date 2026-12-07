/**
 * Admin users route: playback positions and watch history are read and
 * deleted with the service-role client, never with the anonymous key (row
 * level security only lets a user reach their own rows).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

type Row = Record<string, unknown>

const USER_ID = '11111111-1111-4111-8111-111111111111'
const MEDIA_ID = '22222222-2222-4222-8222-222222222222'
const FINISHED_ID = '33333333-3333-4333-8333-333333333333'
const ADMIN_ID = '44444444-4444-4444-8444-444444444444'
const PROTECTED_TABLES = ['playback_positions', 'watch_history']

const state = vi.hoisted(() => ({
  isAdmin: true,
  adminTables: [] as string[],
  anonymousTables: [] as string[],
  deletedFilters: [] as Array<[string, unknown]>,
}))

/** Chainable query that resolves to the given rows, whatever filters are applied. */
function query(rows: Row[], onEq?: (column: string, value: unknown) => void) {
  const result = { data: rows, error: null, count: rows.length }
  const builder = {
    select: () => builder,
    delete: () => builder,
    not: () => builder,
    order: () => builder,
    in: () => builder,
    eq: (column: string, value: unknown) => { onEq?.(column, value); return builder },
    then: <T>(resolve: (value: typeof result) => T) => Promise.resolve(result).then(resolve),
  }
  return builder
}

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    auth: {
      admin: {
        listUsers: async () => ({
          data: {
            users: [
              { id: USER_ID, email: 'viewer@example.test', created_at: '2026-01-01T00:00:00Z', user_metadata: {} },
              { id: ADMIN_ID, email: 'admin@example.test', created_at: '2025-01-01T00:00:00Z', user_metadata: {} },
            ],
          },
          error: null,
        }),
      },
    },
    from: (table: string) => {
      state.adminTables.push(table)
      if (table === 'playback_positions') {
        return query(
          [{ user_id: USER_ID, media_id: MEDIA_ID, media_type: 'movie', position: 600, duration: 7200, updated_at: '2026-12-01T00:00:00Z' }],
          (column, value) => state.deletedFilters.push([column, value])
        )
      }
      if (table === 'watch_history') {
        // A finished film: its position is gone, its history line is newer than the open position
        return query([
          { user_id: USER_ID, media_id: FINISHED_ID, media_type: 'movie', watch_duration: 3600, completed: true, watched_at: '2026-12-03T20:00:00Z' },
        ])
      }
      return query([])
    },
  }),
  createSupabaseClient: () => ({
    from: (table: string) => {
      state.anonymousTables.push(table)
      // Catalogue tables stay readable; what the anonymous key sees of the
      // per-user tables once row level security is tightened: nothing
      if (table === 'media') {
        return query([
          { id: MEDIA_ID, title: 'Dune', poster_url: null },
          { id: FINISHED_ID, title: 'Film fini', poster_url: null },
        ])
      }
      return query([])
    },
  }),
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => (
    state.isAdmin
      ? { user: { id: ADMIN_ID, email: 'admin@example.test' }, error: null }
      : { user: null, error: 'Accès refusé', status: 403 }
  ),
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
  isAdminUser: (user: { email: string }) => user.email === 'admin@example.test',
}))

import { GET, DELETE } from '@/app/api/users/route'

const BASE = 'http://localhost:3000/api/users'

describe('admin users route', () => {
  beforeEach(() => {
    state.isAdmin = true
    state.adminTables = []
    state.anonymousTables = []
    state.deletedFilters = []
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('GET reads positions and history with the service-role client', async () => {
    const response = await GET(new NextRequest(`${BASE}?includeInProgress=true`))
    expect(response.status).toBe(200)

    const body = await response.json()
    expect(body.users).toHaveLength(2)
    const viewer = body.users.find((user: { id: string }) => user.id === USER_ID)
    expect(viewer).toMatchObject({ in_progress_count: 1, completed_count: 1, total_watch_time_minutes: 60 })

    expect(state.adminTables).toEqual(expect.arrayContaining(PROTECTED_TABLES))
    for (const table of PROTECTED_TABLES) expect(state.anonymousTables).not.toContain(table)
  })

  it('GET tells administrators, the account asking, and the last title seen (ADMIN-5)', async () => {
    const body = await (await GET(new NextRequest(`${BASE}?includeInProgress=true`))).json()
    const viewer = body.users.find((user: { id: string }) => user.id === USER_ID)
    const admin = body.users.find((user: { id: string }) => user.id === ADMIN_ID)

    expect(viewer).toMatchObject({ is_admin: false, is_self: false })
    expect(admin).toMatchObject({ is_admin: true, is_self: true, last_watched: null })
    // The history line of the finished film is newer than the open position
    expect(viewer.last_watched).toEqual({ title: 'Film fini', episode: null, at: '2026-12-03T20:00:00Z' })
  })

  it('GET without includeInProgress gives no last title (titles are not looked up)', async () => {
    const body = await (await GET(new NextRequest(BASE))).json()
    for (const user of body.users) expect(user.last_watched).toBeNull()
  })

  it('DELETE removes the position with the service-role client', async () => {
    const response = await DELETE(new NextRequest(`${BASE}?userId=${USER_ID}&mediaId=${MEDIA_ID}`, { method: 'DELETE' }))
    expect(response.status).toBe(200)
    expect((await response.json()).success).toBe(true)

    expect(state.adminTables).toEqual(['playback_positions'])
    expect(state.anonymousTables).toEqual([])
    expect(state.deletedFilters).toEqual(expect.arrayContaining([['user_id', USER_ID], ['media_id', MEDIA_ID]]))
  })

  it('GET and DELETE are refused to non-administrators', async () => {
    state.isAdmin = false
    expect((await GET(new NextRequest(BASE))).status).toBe(403)
    expect((await DELETE(new NextRequest(`${BASE}?userId=${USER_ID}&mediaId=${MEDIA_ID}`, { method: 'DELETE' }))).status).toBe(403)
    expect(state.adminTables).toEqual([])
    expect(state.anonymousTables).toEqual([])
  })
})
