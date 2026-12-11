/**
 * /api/series/list: server memory, conditional answers (ETag) and the
 * admin-only nocache switch.
 *
 * Supabase and the session check are mocked.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

interface StoredEpisode {
  season_number: number
  episode_number: number
  is_transcoded: boolean
}

interface StoredSeries {
  id: string
  title: string
  backdrop_url: string | null
  episodes: StoredEpisode[]
}

const state = vi.hoisted(() => ({
  rows: [] as unknown[],
  queries: 0,
  signedIn: true,
  admin: false,
}))

vi.mock('@/lib/api-auth', () => ({
  requireAuth: async () =>
    state.signedIn
      ? { user: { id: 'user-1', email: 'someone@example.com' }, error: null }
      : { user: null, error: 'Non authentifié', status: 401 },
  authErrorResponse: (message: string, status: number) =>
    new Response(JSON.stringify({ error: message }), { status }),
  isAdminUser: () => state.admin,
}))

vi.mock('@/lib/supabase', () => {
  function from() {
    const query = {
      select: () => query,
      order: () => query,
      then: (resolve: (result: { data: unknown[]; error: null }) => void) => {
        state.queries++
        // Deep copy: the route must not see later changes made by a test
        resolve({ data: JSON.parse(JSON.stringify(state.rows)), error: null })
      },
    }
    return query
  }
  const client = { from }
  return { createSupabaseAdmin: () => client }
})

function episodes(season: number, count: number, transcoded: number): StoredEpisode[] {
  return Array.from({ length: count }, (_, i) => ({
    season_number: season,
    episode_number: i + 1,
    is_transcoded: i < transcoded,
  }))
}

function buildSeries(): StoredSeries[] {
  return [
    { id: 's1', title: 'Alpha', backdrop_url: '/a.jpg', episodes: [...episodes(1, 8, 8), ...episodes(2, 8, 3)] },
    { id: 's2', title: 'Bravo', backdrop_url: null, episodes: episodes(1, 6, 6) },
    // Nothing converted yet: not listed
    { id: 's3', title: 'Charlie', backdrop_url: null, episodes: episodes(1, 10, 0) },
  ]
}

type RouteModule = typeof import('@/app/api/series/list/route')

async function loadRoute(): Promise<RouteModule> {
  // Fresh module each time: the route keeps its cache in module memory
  vi.resetModules()
  return import('@/app/api/series/list/route')
}

async function call(route: RouteModule, query = '', ifNoneMatch?: string) {
  const headers: Record<string, string> = ifNoneMatch ? { 'If-None-Match': ifNoneMatch } : {}
  const response = await route.GET(new Request(`http://localhost/api/series/list${query}`, { headers }))
  const text = await response.text()
  return {
    status: response.status,
    text,
    body: text ? JSON.parse(text) : null,
    etag: response.headers.get('etag'),
    cacheControl: response.headers.get('cache-control'),
  }
}

/** Lets the next invalidation land strictly after the cache timestamp. */
const tick = () => new Promise(resolve => setTimeout(resolve, 2))

beforeEach(() => {
  state.rows = buildSeries()
  state.queries = 0
  state.signedIn = true
  state.admin = false
})

describe('series list', () => {
  it('lists the series with at least one converted episode, unchanged in shape', async () => {
    const route = await loadRoute()
    const { status, body } = await call(route)
    expect(status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.count).toBe(2)
    expect(body.series.map((s: { id: string }) => s.id)).toEqual(['s1', 's2'])
    const alpha = body.series[0]
    expect(alpha.totalEpisodes).toBe(11)
    expect(alpha.seasons).toEqual([
      { season: 1, episodeCount: 8, total: 8, complete: true },
      { season: 2, episodeCount: 3, total: 8, complete: false },
    ])
    expect(alpha.episodes).toBeUndefined()
  })

  it('still refuses anonymous callers', async () => {
    state.signedIn = false
    const route = await loadRoute()
    const { status } = await call(route)
    expect(status).toBe(401)
    expect(state.queries).toBe(0)
  })
})

describe('server memory and nocache', () => {
  it('serves the second visit from memory', async () => {
    const route = await loadRoute()
    const first = await call(route)
    const second = await call(route)
    expect(first.body.cached).toBe(false)
    expect(second.body.cached).toBe(true)
    expect(state.queries).toBe(1)
  })

  it('ignores nocache=true for a user who is not an administrator', async () => {
    const route = await loadRoute()
    await call(route)
    const ignored = await call(route, '?nocache=true')
    expect(ignored.status).toBe(200)
    expect(ignored.body.cached).toBe(true)
    expect(state.queries).toBe(1)
  })

  it('bypasses memory with nocache=true for an administrator', async () => {
    state.admin = true
    const route = await loadRoute()
    await call(route)
    const bypass = await call(route, '?nocache=true')
    expect(bypass.body.cached).toBe(false)
    expect(state.queries).toBe(2)
  })

  it('refetches after an invalidation (end of an episode conversion)', async () => {
    const route = await loadRoute()
    const { invalidateMediaCaches } = await import('@/lib/cache-invalidation')
    await call(route)

    ;(state.rows as StoredSeries[])[2].episodes[0].is_transcoded = true
    await tick()
    invalidateMediaCaches()

    const after = await call(route)
    expect(after.body.cached).toBe(false)
    expect(after.body.count).toBe(3)
  })
})

describe('conditional answers (ETag)', () => {
  it('sends a weak ETag and lets the browser store but always revalidate', async () => {
    const route = await loadRoute()
    const first = await call(route)
    expect(first.etag).toMatch(/^W\/"[^"]+"$/)
    expect(first.cacheControl).toBe('private, no-cache')
    expect(first.cacheControl).not.toContain('no-store')

    const second = await call(route)
    expect(second.etag).toBe(first.etag)
    expect(second.cacheControl).toBe('private, no-cache')
  })

  it('answers 304 without a body when If-None-Match matches', async () => {
    const route = await loadRoute()
    const first = await call(route)
    const again = await call(route, '', first.etag!)
    expect(again.status).toBe(304)
    expect(again.text).toBe('')
    expect(again.etag).toBe(first.etag)
    expect(again.cacheControl).toBe('private, no-cache')
  })

  it('answers 304 even straight after the list was fetched from Supabase', async () => {
    const route = await loadRoute()
    const first = await call(route)
    const { invalidateMediaCaches } = await import('@/lib/cache-invalidation')
    await tick()
    invalidateMediaCaches()
    const again = await call(route, '', first.etag!)
    expect(again.status).toBe(304)
    expect(state.queries).toBe(2)
  })

  it('answers 200 with a new ETag after an invalidation that changed the list', async () => {
    const route = await loadRoute()
    const { invalidateMediaCaches } = await import('@/lib/cache-invalidation')
    const first = await call(route)

    // A new episode of Bravo finishes its conversion
    ;(state.rows as StoredSeries[])[1].episodes.push({ season_number: 2, episode_number: 1, is_transcoded: true })
    await tick()
    invalidateMediaCaches()

    const after = await call(route, '', first.etag!)
    expect(after.status).toBe(200)
    expect(after.etag).not.toBe(first.etag)
    expect(after.body.series[1].totalEpisodes).toBe(7)
  })

  it('gives the same ETag whatever nocache says (it does not change the list)', async () => {
    state.admin = true
    const route = await loadRoute()
    const plain = await call(route)
    const bypass = await call(route, '?nocache=true', plain.etag!)
    expect(bypass.status).toBe(304)
    expect(state.queries).toBe(2)
  })
})
