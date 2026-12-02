/**
 * Forgot-password route: the answer never tells whether an account exists,
 * and the email is requested by a server-side client without PKCE.
 * Supabase is simulated: no email is ever sent from here.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  resetPasswordForEmail: vi.fn(),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: mocks.createClient,
}))

import { POST } from '@/app/api/auth/forgot-password/route'
import { resetRateLimits } from '@/lib/rate-limit'

const KNOWN = 'known@example.test'
const UNKNOWN = 'unknown@example.test'

function post(body: unknown, address = '203.0.113.1'): NextRequest {
  return new NextRequest('http://localhost:3000/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': address },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('POST /api/auth/forgot-password', () => {
  let errorLog: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.test'
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key'
    resetRateLimits()
    mocks.createClient.mockReset()
    mocks.resetPasswordForEmail.mockReset()
    mocks.createClient.mockReturnValue({ auth: { resetPasswordForEmail: mocks.resetPasswordForEmail } })
    mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null })
    errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    errorLog.mockRestore()
  })

  it('answers the same whether the account exists, does not exist, or the send fails', async () => {
    const existing = await POST(post({ email: KNOWN }))

    // What Supabase answers for an address it throttles or cannot write to
    mocks.resetPasswordForEmail.mockResolvedValueOnce({
      data: null,
      error: { code: 'over_email_send_rate_limit', status: 429, message: `rate limit for ${UNKNOWN}` },
    })
    const refused = await POST(post({ email: UNKNOWN }))

    mocks.resetPasswordForEmail.mockRejectedValueOnce(new Error('network down'))
    const failed = await POST(post({ email: UNKNOWN }))

    const bodies = await Promise.all([existing.json(), refused.json(), failed.json()])
    expect([existing.status, refused.status, failed.status]).toEqual([200, 200, 200])
    expect(bodies[1]).toEqual(bodies[0])
    expect(bodies[2]).toEqual(bodies[0])
    expect(bodies[0].message).toBe('Si un compte existe pour cette adresse, un courriel vient de partir.')
  })

  it('asks Supabase with a server-side client that does not use PKCE', async () => {
    await POST(post({ email: '  Known@Example.test ' }))

    expect(mocks.createClient).toHaveBeenCalledTimes(1)
    const [url, key, options] = mocks.createClient.mock.calls[0]
    expect(url).toBe('https://project.supabase.test')
    expect(key).toBe('anon-key')
    expect(options.auth.flowType).toBe('implicit')
    expect(options.auth.persistSession).toBe(false)
    // Address normalised, and no redirect target chosen by the caller
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith(KNOWN)
  })

  it('never writes the address in the logs', async () => {
    mocks.resetPasswordForEmail.mockResolvedValueOnce({
      data: null,
      error: { code: 'unexpected_failure', status: 500, message: `could not send to ${KNOWN}` },
    })
    await POST(post({ email: KNOWN }))

    expect(errorLog).toHaveBeenCalled()
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain(KNOWN)
  })

  it.each([
    ['missing address', {}],
    ['empty address', { email: '   ' }],
    ['not an address', { email: 'not-an-address' }],
    ['not a string', { email: 42 }],
    ['too long', { email: `${'a'.repeat(250)}@example.test` }],
    ['not JSON', 'not json'],
  ])('rejects an invalid request (%s) without calling Supabase', async (_label, body) => {
    const response = await POST(post(body))

    expect(response.status).toBe(400)
    expect(mocks.resetPasswordForEmail).not.toHaveBeenCalled()
  })

  it('limits the number of requests per address of origin', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await POST(post({ email: KNOWN }))).status).toBe(200)
    }
    const blocked = await POST(post({ email: KNOWN }))
    expect(blocked.status).toBe(429)
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledTimes(5)

    // Someone else is not affected
    expect((await POST(post({ email: KNOWN }, '203.0.113.2'))).status).toBe(200)
  })
})
