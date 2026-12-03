/**
 * requireAuth / requireAdmin go through the shared verification cache.
 * Supabase (getUser) and Next.js cookies are simulated.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AUTH_CACHE_TTL_MS, PLAYBACK_GRACE_MS } from '@/lib/auth-cache'

const getUser = vi.hoisted(() => vi.fn())

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { getUser } }),
}))

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}))

import { requireAuth, requireAdmin, isAdminUser } from '@/lib/api-auth'

const START = new Date('2026-12-01T12:00:00Z')

function requestWith(token?: string): Request {
  return new Request('http://localhost:3000/api/test', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
}

function supabaseUser(email: string) {
  return { data: { user: { id: 'id-1', email, user_metadata: {} } }, error: null }
}

const supabaseExpired = { data: { user: null }, error: { message: 'token is expired' } }

describe('requireAuth / requireAdmin', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(START)
    globalThis.__leonAuthVerificationCache = undefined
    getUser.mockReset()
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key')
    vi.stubEnv('ADMIN_EMAILS', 'admin@example.com')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('answers 401 without calling Supabase when no token is sent', async () => {
    const result = await requireAuth(requestWith())

    expect(result.user).toBeNull()
    expect(result.status).toBe(401)
    expect(getUser).not.toHaveBeenCalled()
  })

  it('calls Supabase once for many requests within 5 minutes', async () => {
    getUser.mockResolvedValue(supabaseUser('user@example.com'))

    for (let i = 0; i < 50; i++) {
      const result = await requireAuth(requestWith('token-a'))
      expect(result.user?.email).toBe('user@example.com')
      vi.advanceTimersByTime(1000)
    }

    expect(getUser).toHaveBeenCalledTimes(1)
  })

  it('shares the cache between requireAuth and requireAdmin', async () => {
    getUser.mockResolvedValue(supabaseUser('admin@example.com'))

    expect((await requireAuth(requestWith('token-a'))).user).not.toBeNull()
    expect((await requireAdmin(requestWith('token-a'))).user?.email).toBe('admin@example.com')

    expect(getUser).toHaveBeenCalledTimes(1)
  })

  it('answers 403 to a signed-in user who is not an admin, 401 to an unknown token', async () => {
    getUser.mockResolvedValueOnce(supabaseUser('user@example.com'))
    const notAdmin = await requireAdmin(requestWith('token-user'))
    expect(notAdmin.user).toBeNull()
    expect(notAdmin.status).toBe(403)

    getUser.mockResolvedValueOnce(supabaseExpired)
    const unknown = await requireAdmin(requestWith('token-unknown'))
    expect(unknown.user).toBeNull()
    expect(unknown.status).toBe(401)
  })

  it('lets playback continue with an expired token, but not the rest of the API', async () => {
    getUser.mockResolvedValueOnce(supabaseUser('user@example.com'))
    getUser.mockResolvedValue(supabaseExpired)

    await requireAuth(requestWith('token-a'), { allowPlaybackGrace: true })
    vi.advanceTimersByTime(AUTH_CACHE_TTL_MS + 60_000)

    const regular = await requireAuth(requestWith('token-a'))
    expect(regular.user).toBeNull()
    expect(regular.status).toBe(401)

    const media = await requireAuth(requestWith('token-a'), { allowPlaybackGrace: true })
    expect(media.user?.email).toBe('user@example.com')

    vi.advanceTimersByTime(PLAYBACK_GRACE_MS)
    const tooLate = await requireAuth(requestWith('token-a'), { allowPlaybackGrace: true })
    expect(tooLate.user).toBeNull()
  })

  it('does not log cookie names or the admin email list', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    getUser.mockResolvedValue(supabaseUser('admin@example.com'))

    await requireAdmin(requestWith('token-a'))

    const output = log.mock.calls.flat().join('\n')
    expect(output).not.toContain('Cookies disponibles')
    expect(output).not.toContain('Admin emails')
  })

  it('tells administrators apart for routes open to every signed-in user', () => {
    expect(isAdminUser({ email: 'admin@example.com' })).toBe(true)
    expect(isAdminUser({ email: 'Admin@Example.com' })).toBe(true)
    expect(isAdminUser({ email: 'user@example.com' })).toBe(false)
    expect(isAdminUser({ email: '' })).toBe(false)
  })
})
