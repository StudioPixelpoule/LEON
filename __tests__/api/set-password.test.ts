/**
 * Set-password route: the one-time token is only verified once the form is
 * valid, then the password is changed and the session cookies are written.
 * Supabase, the Next.js cookie store and Have I Been Pwned are simulated.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { createHash } from 'crypto'

interface CookieToSet { name: string; value: string; options?: Record<string, unknown> }
interface CookieMethods { getAll: () => unknown[]; setAll: (cookies: CookieToSet[]) => void }

const mocks = vi.hoisted(() => ({
  verifyOtp: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
  cookieSet: vi.fn(),
  cookieMethods: null as unknown,
}))

vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [], set: mocks.cookieSet }),
}))

vi.mock('@supabase/ssr', () => ({
  createServerClient: (_url: string, _key: string, options: { cookies: unknown }) => {
    mocks.cookieMethods = options.cookies
    return { auth: { verifyOtp: mocks.verifyOtp, updateUser: mocks.updateUser, signOut: mocks.signOut } }
  },
}))

import { POST } from '@/app/api/auth/set-password/route'
import { resetRateLimits } from '@/lib/rate-limit'

const TOKEN = 'one-time-token-hash'
const PASSWORD = 'correct horse battery'
const DIGEST = createHash('sha1').update(PASSWORD).digest('hex').toUpperCase()
const COMPROMISED_MESSAGE = 'Ce mot de passe figure dans une fuite de données connue. Choisissez-en un autre.'

// Have I Been Pwned answers: a range that holds the digest of PASSWORD, and one that does not
const UNRELATED_ENTRY = '0018A45C4D1DEF81644B54AB7F969B88D65:3'
const breachedRange = () => new Response(`${UNRELATED_ENTRY}\r\n${DIGEST.slice(5).toLowerCase()}:4821`, { status: 200 })
const cleanRange = () => new Response(`${UNRELATED_ENTRY}\r\n${DIGEST.slice(5)}:0`, { status: 200 })

function post(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/auth/set-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.1' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function form(overrides: Record<string, unknown> = {}) {
  return { tokenHash: TOKEN, type: 'recovery', password: PASSWORD, confirmation: PASSWORD, ...overrides }
}

describe('POST /api/auth/set-password', () => {
  let errorLog: ReturnType<typeof vi.spyOn>
  const pwnedFetch = vi.fn()

  beforeEach(() => {
    delete process.env.PWNED_PASSWORD_CHECK
    pwnedFetch.mockReset()
    pwnedFetch.mockImplementation(async () => cleanRange())
    // The route makes no other outgoing request: Supabase is simulated above
    vi.stubGlobal('fetch', pwnedFetch)
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.test'
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key'
    resetRateLimits()
    mocks.verifyOtp.mockReset()
    mocks.updateUser.mockReset()
    mocks.signOut.mockReset()
    mocks.cookieSet.mockReset()
    mocks.cookieMethods = null

    // A valid token signs the person in: Supabase hands the session cookies over
    mocks.verifyOtp.mockImplementation(async () => {
      (mocks.cookieMethods as CookieMethods).setAll([
        { name: 'sb-project-auth-token', value: 'session', options: { path: '/' } },
      ])
      return { data: { session: { access_token: 'access' }, user: { id: 'user-1' } }, error: null }
    })
    mocks.updateUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    mocks.signOut.mockResolvedValue({ error: null })
    errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    errorLog.mockRestore()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it.each(['recovery', 'invite'])('verifies the %s token, sets the password and signs the person in', async (type) => {
    const response = await POST(post(form({ type })))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true })
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: TOKEN, type })
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: PASSWORD })
    expect(mocks.cookieSet).toHaveBeenCalledWith('sb-project-auth-token', 'session', { path: '/' })
    expect(mocks.signOut).not.toHaveBeenCalled()
    // The token is verified before the password is changed
    expect(mocks.verifyOtp.mock.invocationCallOrder[0]).toBeLessThan(mocks.updateUser.mock.invocationCallOrder[0])
  })

  it('answers "invalid link" for an expired, used or unknown token, without changing anything', async () => {
    mocks.verifyOtp.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: { code: 'otp_expired', status: 403, message: 'Email link is invalid or has expired' },
    })

    const response = await POST(post(form()))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body.code).toBe('invalid_link')
    expect(body.error).toMatch(/expiré/)
    expect(mocks.updateUser).not.toHaveBeenCalled()
    expect(mocks.cookieSet).not.toHaveBeenCalled()
  })

  it.each([
    ['missing token', { tokenHash: '' }],
    ['token that is not a string', { tokenHash: 12345 }],
    ['oversized token', { tokenHash: 'x'.repeat(600) }],
    ['unknown link type', { type: 'magiclink' }],
    ['missing link type', { type: undefined }],
  ])('answers "invalid link" without calling Supabase (%s)', async (_label, overrides) => {
    const response = await POST(post(form(overrides)))

    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('invalid_link')
    expect(mocks.verifyOtp).not.toHaveBeenCalled()
  })

  it('refuses two different passwords and leaves the token unused', async () => {
    const response = await POST(post(form({ confirmation: 'another password' })))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body.code).toBe('invalid_password')
    expect(body.error).toMatch(/identiques/)
    expect(mocks.verifyOtp).not.toHaveBeenCalled()
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })

  it('refuses a password shorter than 8 characters and leaves the token unused', async () => {
    const response = await POST(post(form({ password: '1234567', confirmation: '1234567' })))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body.code).toBe('invalid_password')
    expect(body.error).toMatch(/au moins 8 caractères/)
    expect(mocks.verifyOtp).not.toHaveBeenCalled()
  })

  it('accepts exactly 8 characters', async () => {
    const response = await POST(post(form({ password: '12345678', confirmation: '12345678' })))
    expect(response.status).toBe(200)
  })

  it('treats "same password as before" as a success', async () => {
    mocks.updateUser.mockResolvedValueOnce({
      data: { user: null },
      error: { code: 'same_password', status: 422, message: 'New password should be different' },
    })

    const response = await POST(post(form()))

    expect(response.status).toBe(200)
    expect(mocks.signOut).not.toHaveBeenCalled()
  })

  it('leaves no session behind when Supabase refuses the password', async () => {
    mocks.updateUser.mockResolvedValueOnce({
      data: { user: null },
      error: { code: 'weak_password', status: 422, message: 'Password is too weak' },
    })

    const response = await POST(post(form()))
    const body = await response.json()

    expect(response.status).toBe(422)
    expect(body.code).toBe('password_refused')
    // This device only: other sessions of the person are not touched
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('never writes the token or the password in the logs', async () => {
    mocks.updateUser.mockResolvedValueOnce({
      data: { user: null },
      error: { code: 'weak_password', status: 422, message: `refused ${PASSWORD} for ${TOKEN}` },
    })
    await POST(post(form()))
    mocks.verifyOtp.mockRejectedValueOnce(new Error(`boom ${TOKEN} ${PASSWORD}`))
    const crashed = await POST(post(form()))

    expect(crashed.status).toBe(500)
    const logged = JSON.stringify(errorLog.mock.calls)
    expect(logged).not.toContain(TOKEN)
    expect(logged).not.toContain(PASSWORD)
  })

  describe('password found in a known data breach', () => {
    it.each(['recovery', 'invite'])('refuses it and leaves the %s token unused', async (type) => {
      pwnedFetch.mockImplementation(async () => breachedRange())

      const response = await POST(post(form({ type })))

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: COMPROMISED_MESSAGE, code: 'compromised_password' })
      expect(mocks.verifyOtp).not.toHaveBeenCalled()
      expect(mocks.updateUser).not.toHaveBeenCalled()
      expect(mocks.signOut).not.toHaveBeenCalled()
      expect(mocks.cookieSet).not.toHaveBeenCalled()
    })

    it('lets the person try again with the same link', async () => {
      pwnedFetch.mockImplementationOnce(async () => breachedRange())
      const refused = await POST(post(form()))
      expect((await refused.json()).code).toBe('compromised_password')

      const other = 'another password, never leaked'
      const accepted = await POST(post(form({ password: other, confirmation: other })))

      expect(accepted.status).toBe(200)
      expect(mocks.verifyOtp).toHaveBeenCalledTimes(1)
      expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: TOKEN, type: 'recovery' })
      expect(mocks.updateUser).toHaveBeenCalledWith({ password: other })
    })

    it('is looked up before the token is verified, with the digest prefix only', async () => {
      await POST(post(form()))

      expect(pwnedFetch).toHaveBeenCalledTimes(1)
      expect(pwnedFetch.mock.calls[0][0]).toBe(`https://api.pwnedpasswords.com/range/${DIGEST.slice(0, 5)}`)
      expect(pwnedFetch.mock.invocationCallOrder[0]).toBeLessThan(mocks.verifyOtp.mock.invocationCallOrder[0])
      const sent = JSON.stringify(pwnedFetch.mock.calls)
      expect(sent).not.toContain(PASSWORD)
      expect(sent).not.toContain(DIGEST.slice(5))
      expect(sent).not.toContain(TOKEN)
    })

    it('is not looked up when the form itself is refused', async () => {
      await POST(post(form({ confirmation: 'another password' })))
      await POST(post(form({ password: '1234567', confirmation: '1234567' })))
      await POST(post(form({ tokenHash: '' })))
      await POST(post(form({ type: 'magiclink' })))

      expect(pwnedFetch).not.toHaveBeenCalled()
    })

    it.each([
      ['the service cannot be reached', async () => { throw new TypeError('fetch failed') }],
      ['the service answers an error', async () => new Response('Too many requests', { status: 429 })],
      ['the answer cannot be read', async () => new Response('<html><body>Oops</body></html>', { status: 200 })],
      ['the answer is empty', async () => new Response('', { status: 200 })],
    ])('changes nothing when %s', async (_label, answer) => {
      pwnedFetch.mockImplementation(answer)

      const response = await POST(post(form()))

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ success: true })
      expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: TOKEN, type: 'recovery' })
      expect(mocks.updateUser).toHaveBeenCalledWith({ password: PASSWORD })
      expect(mocks.cookieSet).toHaveBeenCalledWith('sb-project-auth-token', 'session', { path: '/' })
    })

    it('changes nothing when the service is too slow', async () => {
      vi.useFakeTimers()
      pwnedFetch.mockImplementation(() => new Promise(() => {}))

      const pending = POST(post(form()))
      await vi.advanceTimersByTimeAsync(3000)
      const response = await pending

      expect(response.status).toBe(200)
      expect(mocks.updateUser).toHaveBeenCalledWith({ password: PASSWORD })
    })

    it('keeps the "link spent" answer when Supabase still refuses the password afterwards', async () => {
      // Not in the range seen by LEON, yet refused by the check Supabase runs itself
      mocks.updateUser.mockResolvedValueOnce({
        data: { user: null },
        error: { code: 'weak_password', status: 422, message: 'Password is known to be weak and easy to guess' },
      })

      const response = await POST(post(form()))
      const body = await response.json()

      expect(response.status).toBe(422)
      expect(body.code).toBe('password_refused')
      expect(body.error).toMatch(/le lien ne peut plus servir/)
      expect(mocks.verifyOtp).toHaveBeenCalledTimes(1)
      expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' })
    })

    it('writes nothing about the password in the logs', async () => {
      const everyLog = (['log', 'info', 'warn', 'debug'] as const).map((level) =>
        vi.spyOn(console, level).mockImplementation(() => {})
      )
      pwnedFetch.mockImplementationOnce(async () => breachedRange())
      await POST(post(form()))
      pwnedFetch.mockImplementationOnce(async () => {
        throw new Error(`boom ${PASSWORD} ${DIGEST} /range/${DIGEST.slice(0, 5)}`)
      })
      await POST(post(form()))

      const logged = JSON.stringify([errorLog.mock.calls, ...everyLog.map((spy) => spy.mock.calls)])
      everyLog.forEach((spy) => spy.mockRestore())
      expect(logged).not.toContain(PASSWORD)
      expect(logged).not.toContain(DIGEST)
      expect(logged).not.toContain(DIGEST.slice(5))
      expect(logged).not.toContain(DIGEST.slice(0, 5))
    })

    it('counts in the limit of attempts like any other answer', async () => {
      pwnedFetch.mockImplementation(async () => breachedRange())
      for (let i = 0; i < 10; i++) {
        expect((await POST(post(form()))).status).toBe(400)
      }

      expect((await POST(post(form()))).status).toBe(429)
      expect(pwnedFetch).toHaveBeenCalledTimes(10)
    })
  })

  it('rejects a body that is not JSON', async () => {
    const response = await POST(post('not json'))
    expect(response.status).toBe(400)
    expect(mocks.verifyOtp).not.toHaveBeenCalled()
  })

  it('limits the number of attempts per address of origin', async () => {
    for (let i = 0; i < 10; i++) {
      await POST(post(form({ confirmation: 'another password' })))
    }
    const blocked = await POST(post(form()))

    expect(blocked.status).toBe(429)
    expect(mocks.verifyOtp).not.toHaveBeenCalled()
  })
})
