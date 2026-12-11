/**
 * The routes moved from the public key to the service-role client (SÉCURITÉ-BASE):
 * the service-role key ignores row level security, so each route checks access
 * in its own code, and creates the client only once the check has passed.
 *
 * Admin-only routes also covered here: /api/media/list (the other moved admin
 * routes, scan, import and users, are in admin-auth-status.test.ts).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

type Refusal = { error: string; status: 401 | 403 }

const state = vi.hoisted(() => ({
  /** null: signed in as a member; otherwise the refusal requireAuth/requireAdmin give */
  refusal: null as Refusal | null,
  isAdmin: false,
  /** Rows of series_credits_settings the fake database holds */
  creditsRows: [] as Array<{ show_name: string; season_number: number | null; credits_duration: number; timing_source: string }>,
  createSupabaseAdmin: vi.fn(),
}))

vi.mock('@/lib/api-auth', () => {
  const member = { id: 'member-1', email: 'member@example.test' }
  return {
    requireAuth: async () => (state.refusal ? { user: null, ...state.refusal } : { user: member, error: null }),
    requireAdmin: async () => {
      if (state.refusal) return { user: null, ...state.refusal }
      return state.isAdmin ? { user: member, error: null } : { user: null, error: 'Accès refusé', status: 403 }
    },
    isAdminUser: () => state.isAdmin,
    authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
  }
})

/** Only series_credits_settings is served: the refusal tests never reach a query */
function creditsQuery() {
  const filters: Array<[string, unknown]> = []
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
    is: (column: string, value: unknown) => { filters.push([column, value]); return query },
    limit: () => query,
    maybeSingle: async () => ({
      data: state.creditsRows.find(row => filters.every(([column, value]) => row[column as keyof typeof row] === value)) ?? null,
      error: null,
    }),
  }
  return query
}

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: (...args: unknown[]) => {
    state.createSupabaseAdmin(...args)
    return {
      from: (table: string) => {
        if (table !== 'series_credits_settings') throw new Error(`unexpected table ${table}`)
        return creditsQuery()
      },
    }
  },
}))

interface RouteCase {
  name: string
  call: () => Promise<Response>
}

const get = (path: string) => new NextRequest(`http://localhost:3000${path}`)
const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost:3000${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })

const MEMBER_ROUTES: RouteCase[] = [
  { name: 'GET /api/series/list', call: async () => (await import('@/app/api/series/list/route')).GET(get('/api/series/list')) },
  {
    name: 'GET /api/series/[seriesId]',
    call: async () => (await import('@/app/api/series/[seriesId]/route')).GET(get('/api/series/s1'), { params: { seriesId: 's1' } }),
  },
  { name: 'GET /api/media/grouped', call: async () => (await import('@/app/api/media/grouped/route')).GET(get('/api/media/grouped?type=movie')) },
  { name: 'GET /api/credits-duration', call: async () => (await import('@/app/api/credits-duration/route')).GET(get('/api/credits-duration?show_name=X&season=1')) },
  { name: 'POST /api/download', call: async () => (await import('@/app/api/download/route')).POST(post('/api/download', { mediaId: 'm1' })) },
  { name: 'GET /api/subtitles/fetch', call: async () => (await import('@/app/api/subtitles/fetch/route')).GET(get('/api/subtitles/fetch?path=/x.mkv&lang=fr')) },
]

const ADMIN_ROUTES: RouteCase[] = [
  { name: 'GET /api/media/list', call: async () => (await import('@/app/api/media/list/route')).GET(get('/api/media/list')) },
]

describe('routes on the service-role client check access first', () => {
  beforeEach(() => {
    state.refusal = null
    state.isAdmin = false
    state.creditsRows = []
    state.createSupabaseAdmin.mockClear()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it.each([...MEMBER_ROUTES, ...ADMIN_ROUTES])('$name: 401 without a session, database not reached', async route => {
    state.refusal = { error: 'Token invalide', status: 401 }
    const response = await route.call()
    expect(response.status).toBe(401)
    expect(state.createSupabaseAdmin).not.toHaveBeenCalled()
  })

  it.each(ADMIN_ROUTES)('$name: 403 for a member who is not an administrator, database not reached', async route => {
    const response = await route.call()
    expect(response.status).toBe(403)
    expect(state.createSupabaseAdmin).not.toHaveBeenCalled()
  })

  it('GET /api/credits-duration reads the settings through the service-role client', async () => {
    state.creditsRows = [
      { show_name: 'Show', season_number: null, credits_duration: 60, timing_source: 'manual' },
      { show_name: 'Show', season_number: 2, credits_duration: 90, timing_source: 'manual' },
    ]
    const { GET } = await import('@/app/api/credits-duration/route')

    const season = await (await GET(get('/api/credits-duration?show_name=Show&season=2'))).json()
    expect(season).toEqual({ success: true, credits_duration: 90, source: 'manual', level: 'season' })

    const series = await (await GET(get('/api/credits-duration?show_name=Show&season=1'))).json()
    expect(series).toEqual({ success: true, credits_duration: 60, source: 'manual', level: 'series' })

    const none = await (await GET(get('/api/credits-duration?show_name=Other&season=1'))).json()
    expect(none).toEqual({ success: true, credits_duration: 45, source: 'default', level: 'system' })

    expect(state.createSupabaseAdmin).toHaveBeenCalled()
  })
})
