/**
 * Middleware: session cookies, renewal of an expired session, access rules.
 *
 * The real @supabase/ssr and auth-js run here; only the network is simulated
 * (global fetch), so the cookies observed are the ones a browser would get.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, type NextResponse } from 'next/server'
import { createChunks, combineChunks, stringToBase64URL, stringFromBase64URL } from '@supabase/ssr'

const ADMIN_EMAIL = 'admin@example.test'
const USER_EMAIL = 'viewer@example.test'

vi.hoisted(() => {
  process.env.ADMIN_EMAILS = 'admin@example.test'
})

import { middleware } from '@/middleware'

const SUPABASE_URL = 'https://project.supabase.test'
const STORAGE_KEY = 'sb-project-auth-token'
const ORIGIN = 'http://localhost:3000'

interface TestSession {
  access_token: string
  refresh_token: string
  token_type: 'bearer'
  expires_in: number
  expires_at: number
  user: { id: string; aud: string; email: string; user_metadata: { padding: string } }
}

interface NamedCookie { name: string; value: string }

function nowInSeconds(): number {
  return Math.floor(Date.now() / 1000)
}

/** `padding` controls the size, hence the number of cookie fragments. */
function makeSession(options: { label: string; expiresIn: number; email?: string; padding: number }): TestSession {
  return {
    access_token: `access-${options.label}`,
    refresh_token: `refresh-${options.label}`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: nowInSeconds() + options.expiresIn,
    user: {
      id: '00000000-0000-4000-8000-000000000001',
      aud: 'authenticated',
      email: options.email ?? USER_EMAIL,
      user_metadata: { padding: 'x'.repeat(options.padding) },
    },
  }
}

/** Cookies as the browser holds them: base64url JSON, split in fragments. */
function sessionCookies(session: TestSession): NamedCookie[] {
  return createChunks(STORAGE_KEY, `base64-${stringToBase64URL(JSON.stringify(session))}`)
}

function request(path: string, cookies: NamedCookie[] = []): NextRequest {
  const headers = new Headers()
  if (cookies.length > 0) {
    headers.set('cookie', cookies.map(({ name, value }) => `${name}=${value}`).join('; '))
  }
  return new NextRequest(`${ORIGIN}${path}`, { headers })
}

/** Rebuilds the session a set of cookies describes, null when they do not form one. */
async function readSession(cookies: NamedCookie[]): Promise<TestSession | null> {
  const combined = await combineChunks(STORAGE_KEY, async (name) =>
    cookies.find(cookie => cookie.name === name)?.value ?? null
  )
  if (!combined) return null
  try {
    return JSON.parse(stringFromBase64URL(combined.substring('base64-'.length))) as TestSession
  } catch {
    return null
  }
}

/** What the browser holds after applying the Set-Cookie headers of a response. */
function browserCookiesAfter(before: NamedCookie[], response: NextResponse): NamedCookie[] {
  const jar = new Map(before.map(cookie => [cookie.name, cookie.value]))
  for (const cookie of response.cookies.getAll()) {
    if (cookie.value === '' || cookie.maxAge === 0) jar.delete(cookie.name)
    else jar.set(cookie.name, cookie.value)
  }
  return Array.from(jar, ([name, value]) => ({ name, value }))
}

/** Cookies the rest of the same request sees (route handlers, server components). */
function forwardedCookies(response: NextResponse): NamedCookie[] {
  const header = response.headers.get('x-middleware-request-cookie') ?? ''
  return header
    .split('; ')
    .filter(Boolean)
    .map(pair => {
      const separator = pair.indexOf('=')
      return { name: pair.slice(0, separator), value: pair.slice(separator + 1) }
    })
}

function isPassThrough(response: NextResponse): boolean {
  return response.headers.get('x-middleware-next') === '1'
}

function redirectTarget(response: NextResponse): URL | null {
  const location = response.headers.get('location')
  return location ? new URL(location) : null
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('middleware', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key'
    fetchMock.mockReset()
    fetchMock.mockRejectedValue(new Error('unexpected network call'))
    vi.stubGlobal('fetch', fetchMock)
    // auth-js warns when the user of a cookie session is read on the server
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function supabaseAnswersWith(session: TestSession): void {
    fetchMock.mockImplementation(async () => jsonResponse(session, 200))
  }

  function supabaseRefusesTheRenewal(): void {
    // auth-js logs the refusal
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockImplementation(async () =>
      jsonResponse({ code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' }, 400)
    )
  }

  describe('valid session', () => {
    it('lets the page through without rewriting a cookie or calling Supabase', async () => {
      const cookies = sessionCookies(makeSession({ label: 'current', expiresIn: 1800, padding: 5000 }))
      expect(cookies.length).toBeGreaterThan(1)

      const response = await middleware(request('/films', cookies))

      expect(isPassThrough(response)).toBe(true)
      expect(response.cookies.getAll()).toEqual([])
      expect(response.headers.get('set-cookie')).toBeNull()
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('expired session with a valid refresh token', () => {
    const expired = () => makeSession({ label: 'old', expiresIn: -600, padding: 5000 })
    const renewed = (email?: string) => makeSession({ label: 'new', expiresIn: 3600, padding: 2800, email })

    it('renews with a single call to Supabase, using the stored refresh token', async () => {
      supabaseAnswersWith(renewed())

      const response = await middleware(request('/films', sessionCookies(expired())))

      expect(isPassThrough(response)).toBe(true)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock.mock.calls[0]
      expect(String(url)).toBe(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`)
      expect(JSON.parse(String(init?.body))).toEqual({ refresh_token: 'refresh-old' })
    })

    it('sends every fragment of the renewed session and deletes the fragments no longer used', async () => {
      const before = sessionCookies(expired())
      const next = renewed()
      const expected = sessionCookies(next)
      // The old session needs more fragments than the new one
      expect(before.map(cookie => cookie.name)).toEqual([`${STORAGE_KEY}.0`, `${STORAGE_KEY}.1`, `${STORAGE_KEY}.2`])
      expect(expected.map(cookie => cookie.name)).toEqual([`${STORAGE_KEY}.0`, `${STORAGE_KEY}.1`])
      supabaseAnswersWith(next)

      const response = await middleware(request('/films', before))

      const sent = response.cookies.getAll()
      for (const fragment of expected) {
        const cookie = sent.find(({ name }) => name === fragment.name)
        expect(cookie?.value).toBe(fragment.value)
        expect(cookie?.path).toBe('/')
        expect(cookie?.maxAge).toBeGreaterThan(0)
      }
      const removed = sent.find(({ name }) => name === `${STORAGE_KEY}.2`)
      expect(removed?.value).toBe('')
      expect(removed?.maxAge).toBe(0)
      expect(sent).toHaveLength(3)

      // What the browser ends up with is the renewed session, whole
      const inBrowser = browserCookiesAfter(before, response)
      expect(inBrowser.map(cookie => cookie.name).sort()).toEqual(expected.map(cookie => cookie.name))
      expect(await readSession(inBrowser)).toEqual(next)
    })

    it('shows the renewed session to the rest of the same request', async () => {
      const next = renewed()
      supabaseAnswersWith(next)

      const response = await middleware(request('/films', sessionCookies(expired())))

      const forwarded = forwardedCookies(response)
      expect(forwarded.map(cookie => cookie.name)).toEqual([`${STORAGE_KEY}.0`, `${STORAGE_KEY}.1`])
      expect(await readSession(forwarded)).toEqual(next)
    })

    it('keeps the other cookies of the request untouched', async () => {
      supabaseAnswersWith(renewed())
      const cookies = [{ name: 'theme', value: 'dark' }, ...sessionCookies(expired())]

      const response = await middleware(request('/films', cookies))

      expect(forwardedCookies(response)).toContainEqual({ name: 'theme', value: 'dark' })
      expect(response.cookies.get('theme')).toBeUndefined()
    })

    it('replaces a session held in a single cookie by its renewal, in a single cookie', async () => {
      const before = sessionCookies(makeSession({ label: 'old', expiresIn: -600, padding: 100 }))
      const next = makeSession({ label: 'new', expiresIn: 3600, padding: 100 })
      expect(before.map(cookie => cookie.name)).toEqual([STORAGE_KEY])
      supabaseAnswersWith(next)

      const response = await middleware(request('/films', before))

      expect(response.cookies.getAll().map(cookie => cookie.name)).toEqual([STORAGE_KEY])
      expect(await readSession(browserCookiesAfter(before, response))).toEqual(next)
      expect(await readSession(forwardedCookies(response))).toEqual(next)
    })

    it('moves from a single cookie to fragments when the renewed session is larger', async () => {
      const before = sessionCookies(makeSession({ label: 'old', expiresIn: -600, padding: 100 }))
      const next = renewed()
      supabaseAnswersWith(next)

      const response = await middleware(request('/films', before))

      const inBrowser = browserCookiesAfter(before, response)
      expect(inBrowser.map(cookie => cookie.name).sort()).toEqual([`${STORAGE_KEY}.0`, `${STORAGE_KEY}.1`])
      expect(await readSession(inBrowser)).toEqual(next)
      expect(forwardedCookies(response).map(cookie => cookie.name)).toEqual([`${STORAGE_KEY}.0`, `${STORAGE_KEY}.1`])
    })

    it('moves from fragments to a single cookie when the renewed session is smaller', async () => {
      const before = sessionCookies(expired())
      const next = makeSession({ label: 'new', expiresIn: 3600, padding: 100 })
      supabaseAnswersWith(next)

      const response = await middleware(request('/films', before))

      const inBrowser = browserCookiesAfter(before, response)
      expect(inBrowser.map(cookie => cookie.name)).toEqual([STORAGE_KEY])
      expect(await readSession(inBrowser)).toEqual(next)
      expect(await readSession(forwardedCookies(response))).toEqual(next)
    })

    it('carries a renewed single-cookie session on a redirect', async () => {
      const before = sessionCookies(makeSession({ label: 'old', expiresIn: -600, padding: 100 }))
      const next = makeSession({ label: 'new', expiresIn: 3600, padding: 100 })
      supabaseAnswersWith(next)

      const response = await middleware(request('/login', before))

      expect(redirectTarget(response)?.pathname).toBe('/films')
      expect(await readSession(browserCookiesAfter(before, response))).toEqual(next)
    })

    it('carries the renewed session on the redirect away from /login', async () => {
      const before = sessionCookies(expired())
      const next = renewed()
      supabaseAnswersWith(next)

      const response = await middleware(request('/login', before))

      expect(redirectTarget(response)?.pathname).toBe('/films')
      expect(await readSession(browserCookiesAfter(before, response))).toEqual(next)
    })

    it('carries the renewed session on the redirect of a non-admin away from /admin', async () => {
      const before = sessionCookies(expired())
      const next = renewed()
      supabaseAnswersWith(next)

      const response = await middleware(request('/admin', before))

      expect(redirectTarget(response)?.pathname).toBe('/films')
      expect(await readSession(browserCookiesAfter(before, response))).toEqual(next)
    })

    it('carries the renewed session on the 403 answered to a non-admin', async () => {
      const before = sessionCookies(expired())
      const next = renewed()
      supabaseAnswersWith(next)

      const response = await middleware(request('/api/admin/invitations', before))

      expect(response.status).toBe(403)
      expect(await readSession(browserCookiesAfter(before, response))).toEqual(next)
    })

    it('lets an admin reach an admin route with the renewed session', async () => {
      const next = renewed(ADMIN_EMAIL)
      supabaseAnswersWith(next)

      const response = await middleware(request('/api/admin/invitations', sessionCookies(expired())))

      expect(isPassThrough(response)).toBe(true)
      expect(await readSession(forwardedCookies(response))).toEqual(next)
    })

    it('renews a session that expires within the next minute', async () => {
      supabaseAnswersWith(renewed())

      const response = await middleware(
        request('/films', sessionCookies(makeSession({ label: 'old', expiresIn: 60, padding: 5000 })))
      )

      expect(isPassThrough(response)).toBe(true)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
  })

  describe('expired session whose renewal is refused', () => {
    const expired = () => sessionCookies(makeSession({ label: 'old', expiresIn: -600, padding: 5000 }))

    it('redirects a page to /login, remembering the page asked for', async () => {
      supabaseRefusesTheRenewal()

      const response = await middleware(request('/films', expired()))

      const target = redirectTarget(response)
      expect(target?.pathname).toBe('/login')
      expect(target?.searchParams.get('redirect')).toBe('/films')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('keeps the parameters of the page in the way back', async () => {
      supabaseRefusesTheRenewal()

      const target = redirectTarget(await middleware(request('/admin?vue=transcodage', expired())))

      expect(target?.pathname).toBe('/login')
      expect(target?.searchParams.get('redirect')).toBe('/admin?vue=transcodage')
    })

    it('answers 401 to an admin API route', async () => {
      supabaseRefusesTheRenewal()

      const response = await middleware(request('/api/admin/invitations', expired()))

      expect(response.status).toBe(401)
    })

    it('leaves the cookies of the browser alone', async () => {
      supabaseRefusesTheRenewal()

      const redirected = await middleware(request('/films', expired()))
      const refused = await middleware(request('/api/admin/invitations', expired()))
      const loginPage = await middleware(request('/login', expired()))

      expect(redirected.cookies.getAll()).toEqual([])
      expect(refused.cookies.getAll()).toEqual([])
      expect(isPassThrough(loginPage)).toBe(true)
      expect(loginPage.cookies.getAll()).toEqual([])
    })
  })

  describe('no session', () => {
    it('redirects a page to /login, remembering the page asked for', async () => {
      const response = await middleware(request('/ma-liste'))

      const target = redirectTarget(response)
      expect(target?.pathname).toBe('/login')
      expect(target?.searchParams.get('redirect')).toBe('/ma-liste')
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('redirects the admin page to /login', async () => {
      const response = await middleware(request('/admin'))

      expect(redirectTarget(response)?.pathname).toBe('/login')
    })

    it('keeps the parameters of the page asked for in the way back', async () => {
      const admin = redirectTarget(await middleware(request('/admin?vue=transcodage')))
      const films = redirectTarget(await middleware(request('/films?genre=drame&tri=annee')))

      expect(admin?.pathname).toBe('/login')
      expect(admin?.searchParams.get('redirect')).toBe('/admin?vue=transcodage')
      expect(films?.searchParams.get('redirect')).toBe('/films?genre=drame&tri=annee')
    })

    it('keeps the path alone when the parameters are too long', async () => {
      const target = redirectTarget(await middleware(request(`/admin?vue=transcodage&q=${'x'.repeat(2000)}`)))

      expect(target?.pathname).toBe('/login')
      expect(target?.searchParams.get('redirect')).toBe('/admin')
    })

    it('gives no way back for a path that would lead to another site', async () => {
      const target = redirectTarget(await middleware(request('//evil.example?vue=transcodage')))

      expect(target?.origin).toBe(ORIGIN)
      expect(target?.pathname).toBe('/login')
      expect(target?.searchParams.has('redirect')).toBe(false)
    })

    it('answers 401 in JSON to an admin API route, without redirecting', async () => {
      const response = await middleware(request('/api/admin/invitations'))

      expect(response.status).toBe(401)
      expect(response.headers.get('location')).toBeNull()
      expect(response.headers.get('content-type')).toContain('application/json')
      expect(await response.json()).toEqual({ error: 'Non authentifié', authenticated: false })
    })

    it('treats cookies that do not form a session as no session', async () => {
      const cookies = sessionCookies(makeSession({ label: 'current', expiresIn: 1800, padding: 5000 }))
      // First fragment missing: what a browser holding a mix of fragments looks like
      const response = await middleware(request('/films', cookies.slice(1)))

      expect(redirectTarget(response)?.pathname).toBe('/login')
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('signed in without the admin role', () => {
    const viewer = () => sessionCookies(makeSession({ label: 'current', expiresIn: 1800, padding: 5000 }))

    it('answers 403 to an admin API route', async () => {
      const response = await middleware(request('/api/admin/invitations', viewer()))

      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: 'Accès non autorisé' })
    })

    it('redirects the admin page to /films', async () => {
      const response = await middleware(request('/admin', viewer()))

      expect(redirectTarget(response)?.pathname).toBe('/films')
      expect(redirectTarget(response)?.search).toBe('')
    })
  })

  describe('signed in as an admin', () => {
    const admin = () =>
      sessionCookies(makeSession({ label: 'current', expiresIn: 1800, padding: 5000, email: 'Admin@Example.test' }))

    it('lets the admin page and the admin API through', async () => {
      expect(isPassThrough(await middleware(request('/admin', admin())))).toBe(true)
      expect(isPassThrough(await middleware(request('/api/admin/invitations', admin())))).toBe(true)
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('public pages', () => {
    const publicPages = ['/login', '/mot-de-passe-oublie', '/choisir-mot-de-passe', '/desabonnement']
    const viewer = () => sessionCookies(makeSession({ label: 'current', expiresIn: 1800, padding: 5000 }))

    it.each(publicPages)('%s opens without a session', async (path) => {
      const response = await middleware(request(path))

      expect(isPassThrough(response)).toBe(true)
      expect(response.cookies.getAll()).toEqual([])
    })

    it('/login sends someone already signed in to the catalogue', async () => {
      const response = await middleware(request('/login', viewer()))

      expect(redirectTarget(response)?.pathname).toBe('/films')
    })

    it.each(['/mot-de-passe-oublie', '/choisir-mot-de-passe', '/desabonnement'])('%s stays reachable when signed in', async (path) => {
      expect(isPassThrough(await middleware(request(path, viewer())))).toBe(true)
    })

    it.each(['/login-autre', '/mot-de-passe-oublie/autre', '/choisir-mot-de-passe/autre', '/desabonnement/autre'])(
      '%s is not public: only exact paths are',
      async (path) => {
        const target = redirectTarget(await middleware(request(path)))

        expect(target?.pathname).toBe('/login')
        expect(target?.searchParams.get('redirect')).toBe(path)
      }
    )
  })

  describe('Supabase not configured', () => {
    it('lets everything through', async () => {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL

      const response = await middleware(request('/films'))

      expect(isPassThrough(response)).toBe(true)
    })
  })
})
