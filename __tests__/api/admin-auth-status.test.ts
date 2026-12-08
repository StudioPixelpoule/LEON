/**
 * The routes the admin screens call answer the refusal requireAdmin decided:
 * 401 when there is no valid session, 403 when the person signed in is not
 * an administrator (ADMIN-6C).
 *
 * The browser renews an expired session on a 401 only (lib/session-gate.ts).
 * A route answering 403 for an expired session left the admin with an error
 * until the page was reloaded; a route answering 401 to a non-administrator
 * would send them through a useless renewal.
 *
 * The refusal comes before anything else in each handler: nothing below the
 * check runs, which is what lets the browser send a POST again after a 401.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const state = vi.hoisted(() => ({
  refusal: { error: 'Token invalide', status: 401 as 401 | 403 },
  /** Any call to the services below the admin check */
  reachedPastTheCheck: vi.fn(),
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => ({ user: null, ...state.refusal }),
  requireAuth: async () => ({ user: null, ...state.refusal }),
  isAdminUser: () => false,
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

// Whatever a handler would touch past the check: any use is recorded
function tripwire(): unknown {
  const handler: ProxyHandler<() => void> = {
    get: (_target, key) => (key === 'then' ? undefined : tripwire()),
    apply: () => {
      state.reachedPastTheCheck()
      return tripwire()
    },
  }
  return new Proxy(() => {}, handler)
}

vi.mock('@/lib/supabase', () => ({ supabase: tripwire(), createSupabaseClient: tripwire(), createSupabaseAdmin: tripwire() }))
vi.mock('@/lib/transcoding-service', () => ({ default: tripwire() }))

type Handler = (request: NextRequest, context?: { params: { id: string } }) => Promise<Response>

interface RouteCase {
  name: string
  load: () => Promise<Record<string, unknown>>
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
}

const ROUTES: RouteCase[] = [
  { name: 'missing files preview', load: () => import('@/app/api/admin/cleanup-missing/route'), method: 'GET', path: '/api/admin/cleanup-missing' },
  { name: 'missing files removal', load: () => import('@/app/api/admin/cleanup-missing/route'), method: 'POST', path: '/api/admin/cleanup-missing' },
  { name: 'credits settings read', load: () => import('@/app/api/admin/credits-settings/route'), method: 'GET', path: '/api/admin/credits-settings?showName=X' },
  { name: 'credits settings save', load: () => import('@/app/api/admin/credits-settings/route'), method: 'POST', path: '/api/admin/credits-settings' },
  { name: 'credits settings removal', load: () => import('@/app/api/admin/credits-settings/route'), method: 'DELETE', path: '/api/admin/credits-settings?showName=X' },
  { name: 'media removal preview', load: () => import('@/app/api/admin/delete-media/route'), method: 'GET', path: '/api/admin/delete-media?id=1&type=movie' },
  { name: 'media removal', load: () => import('@/app/api/admin/delete-media/route'), method: 'DELETE', path: '/api/admin/delete-media?id=1&type=movie' },
  { name: 'library search', load: () => import('@/app/api/admin/library-search/route'), method: 'GET', path: '/api/admin/library-search' },
  { name: 'TMDB search', load: () => import('@/app/api/admin/search-tmdb/route'), method: 'GET', path: '/api/admin/search-tmdb?query=x' },
  { name: 'uploads in progress', load: () => import('@/app/api/admin/uploads/route'), method: 'GET', path: '/api/admin/uploads' },
  { name: 'upload opening', load: () => import('@/app/api/admin/uploads/route'), method: 'POST', path: '/api/admin/uploads' },
  { name: 'upload destinations', load: () => import('@/app/api/admin/uploads/destinations/route'), method: 'GET', path: '/api/admin/uploads/destinations' },
  { name: 'upload state', load: () => import('@/app/api/admin/uploads/[id]/route'), method: 'GET', path: '/api/admin/uploads/1' },
  { name: 'upload chunk', load: () => import('@/app/api/admin/uploads/[id]/route'), method: 'PUT', path: '/api/admin/uploads/1?offset=0' },
  { name: 'upload abandon', load: () => import('@/app/api/admin/uploads/[id]/route'), method: 'DELETE', path: '/api/admin/uploads/1' },
  { name: 'upload completion', load: () => import('@/app/api/admin/uploads/[id]/complete/route'), method: 'POST', path: '/api/admin/uploads/1/complete' },
  { name: 'transcoding queue read', load: () => import('@/app/api/admin/transcode-queue/route'), method: 'GET', path: '/api/admin/transcode-queue' },
  { name: 'transcoding queue change', load: () => import('@/app/api/admin/transcode-queue/route'), method: 'POST', path: '/api/admin/transcode-queue' },
  { name: 'media info read', load: () => import('@/app/api/admin/update-media-info/route'), method: 'GET', path: '/api/admin/update-media-info?id=1' },
  { name: 'media info change', load: () => import('@/app/api/admin/update-media-info/route'), method: 'PATCH', path: '/api/admin/update-media-info' },
  { name: 'TMDB images', load: () => import('@/app/api/admin/tmdb-images/route'), method: 'GET', path: '/api/admin/tmdb-images?tmdbId=1' },
  { name: 'import search', load: () => import('@/app/api/import/route'), method: 'GET', path: '/api/import?query=x' },
  { name: 'import', load: () => import('@/app/api/import/route'), method: 'POST', path: '/api/import' },
  { name: 'film request change', load: () => import('@/app/api/media-requests/[id]/route'), method: 'PATCH', path: '/api/media-requests/1' },
  { name: 'film request removal', load: () => import('@/app/api/media-requests/[id]/route'), method: 'DELETE', path: '/api/media-requests/1' },
  { name: 'film scan', load: () => import('@/app/api/scan/route'), method: 'POST', path: '/api/scan' },
  { name: 'series scan progress', load: () => import('@/app/api/scan-series/route'), method: 'GET', path: '/api/scan-series' },
  { name: 'series scan', load: () => import('@/app/api/scan-series/route'), method: 'POST', path: '/api/scan-series' },
  { name: 'transcoding state', load: () => import('@/app/api/transcode/route'), method: 'GET', path: '/api/transcode?quick=true' },
  { name: 'transcoding action', load: () => import('@/app/api/transcode/route'), method: 'POST', path: '/api/transcode' },
  { name: 'transcoding stop', load: () => import('@/app/api/transcode/route'), method: 'DELETE', path: '/api/transcode' },
  { name: 'users list', load: () => import('@/app/api/users/route'), method: 'GET', path: '/api/users' },
  { name: 'user removal', load: () => import('@/app/api/users/route'), method: 'DELETE', path: '/api/users?userId=1' },
]

function requestFor(route: RouteCase): NextRequest {
  const hasBody = route.method === 'POST' || route.method === 'PATCH' || route.method === 'PUT'
  return new NextRequest(`http://localhost:3000${route.path}`, {
    method: route.method,
    headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
    body: hasBody ? JSON.stringify({ action: 'start', id: '1', status: 'done' }) : undefined,
  })
}

async function answer(route: RouteCase): Promise<Response> {
  const module = await route.load()
  const handler = module[route.method] as Handler
  return handler(requestFor(route), { params: { id: '1' } })
}

describe('routes called by the admin screens', () => {
  beforeEach(() => {
    state.reachedPastTheCheck.mockClear()
  })

  it.each(ROUTES)('$method $name: 401 for a missing or expired session, nothing done', async route => {
    state.refusal = { error: 'Token invalide', status: 401 }

    const response = await answer(route)

    expect(response.status).toBe(401)
    expect(state.reachedPastTheCheck).not.toHaveBeenCalled()
  })

  it.each(ROUTES)('$method $name: 403 for someone who is not an administrator, nothing done', async route => {
    state.refusal = { error: 'Accès réservé aux administrateurs', status: 403 }

    const response = await answer(route)

    expect(response.status).toBe(403)
    expect(state.reachedPastTheCheck).not.toHaveBeenCalled()
  })
})

describe('TMDB search', () => {
  it('answers 502, not TMDB own 401, when TMDB refuses the key', async () => {
    vi.resetModules()
    vi.doMock('@/lib/api-auth', () => ({
      requireAdmin: async () => ({ user: { id: 'admin-id', email: 'admin@example.test' }, error: null }),
      authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
    }))
    vi.stubEnv('TMDB_API_KEY', 'refused-key')
    const fetchMock = vi.fn(async () => new Response('{}', { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const { GET } = await import('@/app/api/admin/search-tmdb/route')

      const response = await GET(new NextRequest('http://localhost:3000/api/admin/search-tmdb?query=x'))

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(response.status).toBe(502)
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
      vi.doUnmock('@/lib/api-auth')
    }
  })
})
