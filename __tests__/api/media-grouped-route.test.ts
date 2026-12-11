/**
 * /api/media/grouped: light movie list and server memory.
 *
 * Supabase and the session check are mocked; the catalog is the realistic
 * fixture reproducing the production figures of 2026-12-03 (523 movies,
 * 43 cast members per movie on average, up to 395).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildStoredCatalog, type StoredMovieRow } from '../fixtures/catalog-movies'

const state = vi.hoisted(() => ({
  rows: [] as unknown[],
  queries: 0,
  signedIn: true,
  admin: false,
}))

vi.mock('@/lib/api-auth', () => ({
  requireAuth: async () =>
    state.signedIn
      ? { user: { id: 'user-1' }, error: null }
      : { user: null, error: 'Non authentifié', status: 401 },
  authErrorResponse: (message: string, status: number) =>
    new Response(JSON.stringify({ error: message }), { status }),
  isAdminUser: () => state.admin,
}))

vi.mock('@/lib/supabase', () => {
  /** Minimal chainable query: honours is_transcoded, created_at order and limit. */
  function from() {
    let onlyTranscoded = false
    let max = 0
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        if (column === 'is_transcoded' && value === true) onlyTranscoded = true
        return query
      },
      order: () => query,
      limit: (n: number) => {
        max = n
        return query
      },
      then: (resolve: (result: { data: unknown[]; error: null }) => void) => {
        state.queries++
        let data = (state.rows as Array<StoredMovieRow & { is_transcoded?: boolean }>).filter(
          row => !onlyTranscoded || row.is_transcoded !== false,
        )
        data = [...data].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
        if (max > 0) data = data.slice(0, max)
        resolve({ data, error: null })
      },
    }
    return query
  }
  const client = { from }
  return { createSupabaseAdmin: () => client }
})

type RouteModule = typeof import('@/app/api/media/grouped/route')

async function loadRoute(): Promise<RouteModule> {
  // Fresh module each time: the route keeps its cache in module memory
  vi.resetModules()
  return import('@/app/api/media/grouped/route')
}

async function call(route: RouteModule, query = '?type=movie', ifNoneMatch?: string) {
  const headers: Record<string, string> = ifNoneMatch ? { 'If-None-Match': ifNoneMatch } : {}
  const response = await route.GET(new Request(`http://localhost/api/media/grouped${query}`, { headers }))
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
  state.rows = buildStoredCatalog()
  state.queries = 0
  state.signedIn = true
  state.admin = false
})

describe('light movie list', () => {
  it('cuts the 523-movie list from about 7 MB to about 1 MB', async () => {
    const route = await loadRoute()
    const { text, body } = await call(route)

    // What the route sent before IMAGES-1: the stored rows, columns as they are
    const before = JSON.stringify({ success: true, count: state.rows.length, media: state.rows, cached: false })
    const beforeBytes = Buffer.byteLength(before, 'utf8')
    const afterBytes = Buffer.byteLength(text, 'utf8')

    console.log(`[TEST] /api/media/grouped, 523 movies: before ${beforeBytes} bytes, after ${afterBytes} bytes`)

    expect(body.count).toBe(523)
    // Production, read-only measurement of 2026-12-03: 6 951 767 bytes before, 1 055 077 after.
    // The remaining weight is the other columns (overview alone is a quarter of it), not the credits.
    expect(beforeBytes).toBeGreaterThan(6_500_000)
    expect(afterBytes).toBeLessThan(1_100_000)
    expect(afterBytes / beforeBytes).toBeLessThan(0.16)
  })

  it('sends only the read cast fields and the director name', async () => {
    const route = await loadRoute()
    const { body } = await call(route)
    const stored = state.rows as StoredMovieRow[]

    const longest = body.media.find((m: { id: string }) => m.id === stored[0].id)
    expect(longest.movie_cast).toHaveLength(10)
    expect(longest.movie_cast[9]).toEqual({ name: stored[0].movie_cast![9].name })
    expect(longest.movie_cast[0]).toEqual({
      name: stored[0].movie_cast![0].name,
      character: stored[0].movie_cast![0].character,
      profile_path: stored[0].movie_cast![0].profile_path,
    })
    expect(longest.director).toEqual({ name: (stored[0].director as { name: string }).name })

    // Movie 9 has its director stored as a plain name (file watcher import)
    const plain = body.media.find((m: { id: string }) => m.id === stored[9].id)
    expect(plain.director).toBe(stored[9].director)

    // Every other column is unchanged
    const { movie_cast: _cast, director: _director, ...rest } = stored[5]
    const sent = body.media.find((m: { id: string }) => m.id === stored[5].id)
    expect(sent).toMatchObject(rest)
  })

  it('still refuses anonymous callers', async () => {
    state.signedIn = false
    const route = await loadRoute()
    const { status } = await call(route)
    expect(status).toBe(401)
    expect(state.queries).toBe(0)
  })
})

describe('server memory', () => {
  it('serves the second visit from memory', async () => {
    const route = await loadRoute()
    const first = await call(route)
    const second = await call(route)

    expect(first.body.cached).toBe(false)
    expect(second.body.cached).toBe(true)
    expect(second.body.count).toBe(523)
    expect(state.queries).toBe(1)
  })

  it('refetches after an invalidation (end of a conversion, admin edit or deletion)', async () => {
    const route = await loadRoute()
    const { invalidateMediaCaches } = await import('@/lib/cache-invalidation')
    await call(route)

    // A film is deleted in the admin, another one finishes its conversion
    const rows = state.rows as Array<StoredMovieRow & { is_transcoded?: boolean }>
    const deletedId = rows[1].id
    state.rows = rows.filter(row => row.id !== deletedId)
    // Make sure the invalidation lands strictly after the cache timestamp
    await new Promise(resolve => setTimeout(resolve, 2))
    invalidateMediaCaches()

    const after = await call(route)
    expect(after.body.cached).toBe(false)
    expect(after.body.count).toBe(522)
    expect(after.body.media.some((m: { id: string }) => m.id === deletedId)).toBe(false)
    expect(state.queries).toBe(2)
  })

  it('shows a film whose conversion just ended once the end of conversion invalidates', async () => {
    const rows = state.rows as Array<StoredMovieRow & { is_transcoded?: boolean }>
    rows[0].is_transcoded = false
    const route = await loadRoute()
    const { invalidateMediaCaches } = await import('@/lib/cache-invalidation')

    const before = await call(route)
    expect(before.body.media.some((m: { id: string }) => m.id === rows[0].id)).toBe(false)

    rows[0].is_transcoded = true
    await new Promise(resolve => setTimeout(resolve, 2))
    invalidateMediaCaches()

    const after = await call(route)
    expect(after.body.media.some((m: { id: string }) => m.id === rows[0].id)).toBe(true)
  })

  it('does not let a truncated list (limit) become the cached catalog', async () => {
    const route = await loadRoute()
    const truncated = await call(route, '?type=movie&limit=5')
    expect(truncated.body.count).toBe(5)

    const full = await call(route)
    expect(full.body.count).toBe(523)
  })

  it('bypasses memory with nocache=true for an administrator (refresh after an edit)', async () => {
    state.admin = true
    const route = await loadRoute()
    await call(route)
    const bypass = await call(route, '?type=movie&nocache=true')
    expect(bypass.body.cached).toBe(false)
    expect(state.queries).toBe(2)
  })

  it('ignores nocache=true for any other user', async () => {
    const route = await loadRoute()
    await call(route)
    const ignored = await call(route, '?type=movie&nocache=true')
    expect(ignored.status).toBe(200)
    expect(ignored.body.cached).toBe(true)
    expect(state.queries).toBe(1)
  })
})

describe('all=true (movies not converted yet)', () => {
  function markFirstNotConverted(): string {
    const rows = state.rows as Array<StoredMovieRow & { is_transcoded?: boolean }>
    rows[0].is_transcoded = false
    return rows[0].id
  }

  it('lists them for an administrator', async () => {
    const pendingId = markFirstNotConverted()
    state.admin = true
    const route = await loadRoute()
    const { body } = await call(route, '?type=movie&all=true')
    expect(body.count).toBe(523)
    expect(body.media.some((m: { id: string }) => m.id === pendingId)).toBe(true)
  })

  it('is silently ignored for any other user', async () => {
    const pendingId = markFirstNotConverted()
    const route = await loadRoute()
    const plain = await call(route)
    const withAll = await call(route, '?type=movie&all=true')
    expect(withAll.status).toBe(200)
    expect(withAll.body.count).toBe(522)
    expect(withAll.body.media.some((m: { id: string }) => m.id === pendingId)).toBe(false)
    // Same answer, so same ETag as without the parameter
    expect(withAll.etag).toBe(plain.etag)
  })
})

describe('conditional answers (ETag)', () => {
  it('sends a weak ETag and lets the browser store but always revalidate', async () => {
    const route = await loadRoute()
    const first = await call(route)
    expect(first.etag).toMatch(/^W\/"[^"]+"$/)
    expect(first.cacheControl).toBe('private, no-cache')
    expect(first.cacheControl).not.toContain('no-store')

    // Same ETag whether the list comes from Supabase or from server memory
    const second = await call(route)
    expect(second.body.cached).toBe(true)
    expect(second.etag).toBe(first.etag)
    expect(second.cacheControl).toBe('private, no-cache')
  })

  it('answers 304 without a body when If-None-Match matches', async () => {
    const route = await loadRoute()
    const first = await call(route)
    const again = await call(route, '?type=movie', first.etag!)
    expect(again.status).toBe(304)
    expect(again.text).toBe('')
    expect(again.etag).toBe(first.etag)
    expect(again.cacheControl).toBe('private, no-cache')
  })

  it('also matches the strong form of the tag and a list of tags', async () => {
    const route = await loadRoute()
    const { etag } = await call(route)
    const strong = etag!.replace(/^W\//, '')
    expect((await call(route, '?type=movie', strong)).status).toBe(304)
    expect((await call(route, '?type=movie', `W/"older", ${etag}`)).status).toBe(304)
    expect((await call(route, '?type=movie', 'W/"older"')).status).toBe(200)
  })

  it('answers 200 with a new ETag after an invalidation that changed the list', async () => {
    const route = await loadRoute()
    const { invalidateMediaCaches } = await import('@/lib/cache-invalidation')
    const first = await call(route)

    const rows = state.rows as StoredMovieRow[]
    state.rows = rows.filter(row => row.id !== rows[1].id)
    await tick()
    invalidateMediaCaches()

    const after = await call(route, '?type=movie', first.etag!)
    expect(after.status).toBe(200)
    expect(after.body.count).toBe(522)
    expect(after.etag).not.toBe(first.etag)
    expect(after.etag).toMatch(/^W\/"[^"]+"$/)
  })

  it('keeps the ETag (304) after an invalidation that changed nothing', async () => {
    const route = await loadRoute()
    const { invalidateMediaCaches } = await import('@/lib/cache-invalidation')
    const first = await call(route)
    await tick()
    invalidateMediaCaches()

    const after = await call(route, '?type=movie', first.etag!)
    expect(after.status).toBe(304)
    expect(state.queries).toBe(2)
  })

  it('gives a different ETag for different parameters', async () => {
    state.admin = true
    const route = await loadRoute()
    const tags = new Set<string | null>()
    for (const query of [
      '?type=movie',
      '?type=movie&limit=5',
      '?type=movie&limit=10',
      '?type=movie&sort=title',
      '?type=movie&sort=rating',
      '?type=movie&all=true',
      '?limit=5',
    ]) {
      tags.add((await call(route, query)).etag)
    }
    expect(tags.size).toBe(7)

    // A limit above the catalog size gives the same movies, but not the same request
    const all = await call(route, '?type=movie')
    const huge = await call(route, '?type=movie&limit=10000')
    expect(huge.body.count).toBe(all.body.count)
    expect(huge.etag).not.toBe(all.etag)
  })

  it('does not answer 304 to an ETag from other parameters', async () => {
    const route = await loadRoute()
    const full = await call(route)
    const truncated = await call(route, '?type=movie&limit=5', full.etag!)
    expect(truncated.status).toBe(200)
    expect(truncated.body.count).toBe(5)
  })
})
