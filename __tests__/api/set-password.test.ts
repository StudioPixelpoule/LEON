/**
 * Set-password route: the one-time token is only verified once the form is
 * valid, then the password is changed and the session cookies are written.
 * Supabase and the Next.js cookie store are simulated.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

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

  beforeEach(() => {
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
