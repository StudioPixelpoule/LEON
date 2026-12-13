/**
 * POST /api/auth/change-password, the password section of "Paramètres".
 *
 * Simulated: the session (requireAuth), the separate client that checks the
 * current password (@supabase/supabase-js), the browser's own session that
 * changes it (@supabase/ssr and the Next.js cookie store), and Have I Been
 * Pwned (fetch).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { createHash } from 'crypto'

const SESSION_USER = { id: 'member-1', email: 'marie@example.test', displayName: 'marie' }
const CURRENT = 'ancien mot de passe'
const NEW_PASSWORD = 'un nouveau mot de passe'

const mocks = vi.hoisted(() => ({
  signedIn: true,
  signInWithPassword: vi.fn(),
  checkSignOut: vi.fn(),
  getSession: vi.fn(),
  updateUser: vi.fn(),
  createClientOptions: [] as unknown[],
}))

vi.mock('@/lib/api-auth', () => ({
  requireAuth: async () =>
    mocks.signedIn
      ? { user: SESSION_USER, error: null }
      : { user: null, error: 'Non authentifié - Token manquant', status: 401 },
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [], set: vi.fn() }),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url: string, _key: string, options: unknown) => {
    mocks.createClientOptions.push(options)
    return { auth: { signInWithPassword: mocks.signInWithPassword, signOut: mocks.checkSignOut } }
  },
}))

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getSession: mocks.getSession, updateUser: mocks.updateUser } }),
}))

import { POST } from '@/app/api/auth/change-password/route'
import { resetRateLimits } from '@/lib/rate-limit'

const DIGEST = createHash('sha1').update(NEW_PASSWORD).digest('hex').toUpperCase()
const breachedRange = () => new Response(`${DIGEST.slice(5)}:12`, { status: 200 })
const cleanRange = () => new Response('0018A45C4D1DEF81644B54AB7F969B88D65:3', { status: 200 })

function post(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function form(overrides: Record<string, unknown> = {}) {
  return { currentPassword: CURRENT, password: NEW_PASSWORD, confirmation: NEW_PASSWORD, ...overrides }
}

const invalidCredentials = { name: 'AuthApiError', code: 'invalid_credentials', status: 400, message: 'Invalid login credentials' }

let logs: string[] = []
const pwnedFetch = vi.fn()

beforeEach(() => {
  mocks.signedIn = true
  mocks.createClientOptions = []
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.test'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key'
  delete process.env.PWNED_PASSWORD_CHECK
  resetRateLimits()

  mocks.signInWithPassword.mockReset()
  mocks.signInWithPassword.mockImplementation(async ({ password }: { email: string; password: string }) =>
    password === CURRENT
      ? { data: { user: { id: SESSION_USER.id }, session: { access_token: 'check' } }, error: null }
      : { data: { user: null, session: null }, error: invalidCredentials }
  )
  mocks.checkSignOut.mockReset()
  mocks.checkSignOut.mockResolvedValue({ error: null })
  mocks.getSession.mockReset()
  mocks.getSession.mockResolvedValue({ data: { session: { user: { id: SESSION_USER.id } } }, error: null })
  mocks.updateUser.mockReset()
  mocks.updateUser.mockResolvedValue({ data: { user: { id: SESSION_USER.id } }, error: null })

  pwnedFetch.mockReset()
  pwnedFetch.mockImplementation(async () => cleanRange())
  vi.stubGlobal('fetch', pwnedFetch)

  logs = []
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Nothing about either password or the address may reach the logs */
function expectCleanLogs() {
  const text = logs.join('\n')
  expect(text).not.toContain(CURRENT)
  expect(text).not.toContain(NEW_PASSWORD)
  expect(text).not.toContain(SESSION_USER.email)
}

describe('POST /api/auth/change-password', () => {
  it('refuses a visitor without a session and asks Supabase nothing', async () => {
    mocks.signedIn = false
    const response = await POST(post(form()))
    expect(response.status).toBe(401)
    expect(mocks.signInWithPassword).not.toHaveBeenCalled()
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })

  it('checks the current password of the session account, then changes it with the browser session', async () => {
    const response = await POST(post(form({ email: 'someone@else.test', userId: 'someone-else' })))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true })
    expect(response.headers.get('Cache-Control')).toBe('no-store')

    // The address comes from the session, never from the request
    expect(mocks.signInWithPassword).toHaveBeenCalledTimes(1)
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({ email: SESSION_USER.email, password: CURRENT })
    // The check client keeps nothing, and its session is closed at once
    expect(mocks.createClientOptions[0]).toMatchObject({ auth: { persistSession: false, autoRefreshToken: false } })
    expect(mocks.checkSignOut).toHaveBeenCalledWith({ scope: 'local' })

    expect(mocks.updateUser).toHaveBeenCalledWith({ password: NEW_PASSWORD })
    expect(mocks.updateUser.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.signInWithPassword.mock.invocationCallOrder[0])
    expect(logs.some((line) => line.includes(`password changed, other sessions closed: account=${SESSION_USER.id}`))).toBe(true)
    expectCleanLogs()
  })

  it('refuses a wrong current password without changing anything', async () => {
    const response = await POST(post(form({ currentPassword: 'pas le bon mot de passe' })))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Mot de passe actuel incorrect.', code: 'wrong_password' })
    expect(mocks.updateUser).not.toHaveBeenCalled()
    expect(pwnedFetch).not.toHaveBeenCalled()
    expect(logs.join('\n')).not.toContain('pas le bon mot de passe')
    expectCleanLogs()
  })

  it('asks for the current password before anything else', async () => {
    const response = await POST(post(form({ currentPassword: '' })))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Saisissez votre mot de passe actuel.', code: 'current_password_missing' })
    expect(mocks.signInWithPassword).not.toHaveBeenCalled()
  })

  it.each([
    ['too short', { password: 'court', confirmation: 'court' }, 'Le mot de passe doit contenir au moins 8 caractères.'],
    ['not confirmed', { confirmation: 'autre chose encore' }, 'Les deux mots de passe ne sont pas identiques.'],
    ['too long', { password: 'a'.repeat(73), confirmation: 'a'.repeat(73) }, 'Le mot de passe est trop long (72 caractères au plus).'],
    ['the same as the current one', { password: CURRENT, confirmation: CURRENT }, 'Choisissez un mot de passe différent de l\'actuel.'],
  ])('refuses a new password %s before checking the current one', async (_label, overrides, message) => {
    const response = await POST(post(form(overrides)))
    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe(message)
    expect(mocks.signInWithPassword).not.toHaveBeenCalled()
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })

  it('refuses a new password found in a data breach, after the check, without changing anything', async () => {
    pwnedFetch.mockImplementation(async () => breachedRange())
    const response = await POST(post(form()))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'Ce mot de passe figure dans une fuite de données connue. Choisissez-en un autre.',
      code: 'compromised_password',
    })
    expect(mocks.updateUser).not.toHaveBeenCalled()
    // The check session was closed all the same
    expect(mocks.checkSignOut).toHaveBeenCalled()
    expectCleanLogs()
  })

  it('turns a refusal of Supabase into French (weak password), never its own text', async () => {
    mocks.updateUser.mockResolvedValue({
      data: { user: null },
      error: { name: 'AuthWeakPasswordError', code: 'weak_password', status: 422, message: 'Password is known to be weak' },
    })
    const response = await POST(post(form()))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'Ce mot de passe n\'est pas assez sûr. Choisissez-en un autre.',
      code: 'password_refused',
    })
    expect(logs.join('\n')).not.toContain('known to be weak')
  })

  it('asks to sign in again when Supabase wants a recent session', async () => {
    mocks.updateUser.mockResolvedValue({
      data: { user: null },
      error: { name: 'AuthApiError', code: 'reauthentication_needed', status: 400, message: 'Password update requires reauthentication' },
    })
    const response = await POST(post(form()))
    expect(response.status).toBe(403)
    expect((await response.json()).error).toBe('Pour changer de mot de passe, déconnectez-vous, reconnectez-vous, puis réessayez.')
  })

  it('refuses when the browser session belongs to another account', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: { user: { id: 'someone-else' } } }, error: null })
    const response = await POST(post(form()))
    expect(response.status).toBe(401)
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })

  it('allows 5 checks of the current password per account in a quarter of an hour', async () => {
    for (let attempt = 1; attempt <= 5; attempt++) {
      const response = await POST(post(form({ currentPassword: `essai ${attempt}` })))
      expect(response.status).toBe(400)
    }
    expect(mocks.signInWithPassword).toHaveBeenCalledTimes(5)

    // The sixth, even with the right password, is refused before reaching Supabase
    const blocked = await POST(post(form()))
    expect(blocked.status).toBe(429)
    expect(await blocked.json()).toEqual({
      error: 'Trop de tentatives. Réessayez dans un quart d\'heure.',
      code: 'rate_limited',
    })
    expect(mocks.signInWithPassword).toHaveBeenCalledTimes(5)
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })

  it('does not count a form refused before the check', async () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      await POST(post(form({ confirmation: 'pas pareil du tout' })))
    }
    const response = await POST(post(form()))
    expect(response.status).toBe(200)
  })

  it('answers 503 in French when Supabase cannot be reached for the check', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { user: null, session: null },
      error: { name: 'AuthRetryableFetchError', status: 503, message: 'fetch failed' },
    })
    const response = await POST(post(form()))
    expect(response.status).toBe(503)
    expect((await response.json()).error).toBe('Service indisponible. Réessayez plus tard.')
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })

  it('refuses a body that is not JSON', async () => {
    const response = await POST(post('not json'))
    expect(response.status).toBe(400)
    expect(mocks.signInWithPassword).not.toHaveBeenCalled()
  })
})
