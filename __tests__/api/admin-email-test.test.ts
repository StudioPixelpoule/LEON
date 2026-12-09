/**
 * Admin test email route. Resend (fetch), the session and the database are
 * simulated: no email leaves from these tests.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ADMIN_ADDRESS = 'admin@example.test'
const TOKEN = 'd'.repeat(64)
const MAIL_TESTER = 'test-abc123@srv1.mail-tester.com'

const state = vi.hoisted(() => ({
  access: 'admin' as 'admin' | 'user' | 'anonymous',
  preferences: 'ok' as 'ok' | 'unavailable',
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => {
    if (state.access === 'admin') return { user: { id: ADMIN_ID, email: ADMIN_ADDRESS }, error: null }
    if (state.access === 'user') return { user: null, error: 'Accès réservé aux administrateurs', status: 403 }
    return { user: null, error: 'Non authentifié - Token manquant', status: 401 }
  },
  authErrorResponse: (message: string, status = 401) =>
    Response.json({ error: message, authenticated: false }, { status }),
}))

vi.mock('@/lib/email/preferences', () => ({
  ensureEmailPreferences: async () =>
    state.preferences === 'ok'
      ? { status: 'ok', value: { subscribed: true, token: TOKEN } }
      : { status: 'unavailable' },
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => {
    const chain: Record<string, unknown> = {}
    for (const method of ['from', 'select', 'like', 'order']) chain[method] = () => chain
    chain.limit = async () => ({
      data: [
        { title: 'Un film', year: 2024, poster_url: 'https://image.tmdb.org/t/p/w500/un.jpg' },
        { title: 'Sans affiche', year: 2023, poster_url: null },
      ],
      error: null,
    })
    return chain
  },
}))

import { POST } from '@/app/api/admin/email-test/route'
import { resetRateLimits } from '@/lib/rate-limit'
import { resetEmailSendState } from '@/lib/email/send'

const fetchMock = vi.fn()
let logs: string[]

function post(body: unknown) {
  return POST(new NextRequest('http://localhost:3000/api/admin/email-test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }))
}

function sentPayload(call = 0): Record<string, unknown> {
  return JSON.parse(fetchMock.mock.calls[call][1].body as string)
}

beforeEach(() => {
  state.access = 'admin'
  state.preferences = 'ok'
  resetRateLimits()
  resetEmailSendState()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue(Response.json({ id: 'resend-id' }))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('RESEND_API_KEY', 're_test_key_never_real')
  vi.stubEnv('EMAIL_REPLY_TO', '')
  logs = []
  const record = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
  vi.spyOn(console, 'log').mockImplementation(record)
  vi.spyOn(console, 'warn').mockImplementation(record)
  vi.spyOn(console, 'error').mockImplementation(record)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('access', () => {
  it.each([
    ['user', 403],
    ['anonymous', 401],
  ] as const)('%s gets %i and nothing is sent', async (access, status) => {
    state.access = access
    const response = await post({ destination: 'self' })

    expect(response.status).toBe(status)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('destination', () => {
  it('sends to the address of the session, whatever the body says', async () => {
    const response = await post({ destination: 'self', address: 'autre@example.test', to: 'autre@example.test' })

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ success: true, status: 'sent' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sentPayload().to).toEqual([ADMIN_ADDRESS])
  })

  it('sends to one mail-tester.com address', async () => {
    const response = await post({ destination: 'mail-tester', address: MAIL_TESTER })

    expect(response.status).toBe(200)
    expect(sentPayload().to).toEqual([MAIL_TESTER])
  })

  it.each([
    { destination: 'mail-tester', address: 'autre@example.test' },
    { destination: 'mail-tester', address: `${MAIL_TESTER}, autre@example.test` },
    { destination: 'mail-tester' },
    { destination: 'autre@example.test' },
    { to: 'autre@example.test' },
    {},
  ])('refuses %j without sending', async (body) => {
    const response = await post(body)

    expect(response.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a body that is not JSON', async () => {
    expect((await post('nope')).status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('the email', () => {
  it('is the shared layout with catalogue posters, both versions and one-click headers', async () => {
    await post({ destination: 'self' })
    const payload = sentPayload() as { subject: string; html: string; text: string; headers: Record<string, string> }

    expect(payload.subject).toBe('Les nouveautés de la semaine sur LEON (essai)')
    expect(payload.subject).not.toMatch(/!/)
    expect(payload.html).toContain('Un film')
    expect(payload.html).toContain('https://image.tmdb.org/t/p/w342/un.jpg')
    expect(payload.html).not.toContain('Sans affiche')
    expect(payload.text).toContain('Un film (2024)')
    // The administrator's own token: the unsubscribe link can be tried on oneself
    expect(payload.headers).toEqual({
      'List-Unsubscribe': `<https://leon.direct/api/email/unsubscribe?jeton=${TOKEN}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    })
    expect(payload.html).toContain(`https://leon.direct/desabonnement?jeton=${TOKEN}`)
  })

  it('carries an inert token for mail-tester.com, and when the preferences table is missing', async () => {
    await post({ destination: 'mail-tester', address: MAIL_TESTER })
    state.preferences = 'unavailable'
    await post({ destination: 'self' })

    for (const call of [0, 1]) {
      const header = (sentPayload(call).headers as Record<string, string>)['List-Unsubscribe']
      expect(header).toMatch(/^<https:\/\/leon\.direct\/api\/email\/unsubscribe\?jeton=[0-9a-f]{64}>$/)
      expect(header).not.toContain(TOKEN)
    }
  })

  it('logs no address', async () => {
    await post({ destination: 'self' })
    await post({ destination: 'mail-tester', address: MAIL_TESTER })

    const written = logs.join('\n')
    expect(written).not.toContain(ADMIN_ADDRESS)
    expect(written).not.toContain(MAIL_TESTER)
    expect(written).toContain(`admin=${ADMIN_ID}`)
  })
})

describe('answers', () => {
  it('says "not configured" without a key, and sends nothing', async () => {
    vi.stubEnv('RESEND_API_KEY', '')
    const response = await post({ destination: 'self' })

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ success: false, status: 'not_configured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('says "refused" with the reason when Resend refuses', async () => {
    fetchMock.mockResolvedValue(Response.json({ statusCode: 403, name: 'validation_error' }, { status: 403 }))
    const response = await post({ destination: 'self' })

    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ success: false, status: 'refused', reason: 'unauthorized' })
  })

  it('allows 5 tests per hour', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await post({ destination: 'self' })).status).toBe(200)
    }
    const sixth = await post({ destination: 'self' })

    expect(sixth.status).toBe(429)
    expect(await sixth.json()).toMatchObject({ status: 'rate_limited' })
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })
})
