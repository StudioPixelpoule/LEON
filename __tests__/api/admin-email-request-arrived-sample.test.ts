/**
 * « M'envoyer un exemple de demande arrivée » (COURRIELS-3). Resend (fetch),
 * the session and the catalogue are simulated: no email leaves from these
 * tests, and no request is read or written.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ADMIN_ADDRESS = 'admin@example.test'

const state = vi.hoisted(() => ({
  access: 'admin' as 'admin' | 'user' | 'anonymous',
  title: true,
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

vi.mock('@/lib/email/recipients', () => ({ loadDisplayName: async () => 'Lionel' }))

vi.mock('@/lib/email/request-arrived-store', () => ({
  sampleArrivedTitle: async () => state.title
    ? {
        kind: 'film',
        id: '0b9c7c1e-1111-4a5b-9c2d-aaaaaaaaaaaa',
        title: 'Sirāt',
        year: 2025,
        posterUrl: 'https://image.tmdb.org/t/p/w500/p.jpg',
        backdropUrl: 'https://image.tmdb.org/t/p/original/b.jpg',
        overview: 'Un père et son fils cherchent leur fille et sœur dans les raves du désert marocain.',
        rating: 7.1,
        runtime: '1h 55min',
        seasons: null,
      }
    : null,
}))

import { POST } from '@/app/api/admin/email-request-arrived/sample/route'
import { resetRateLimits } from '@/lib/rate-limit'
import { resetEmailSendState } from '@/lib/email/send'

const fetchMock = vi.fn()
let logs: string[]

function post() {
  return POST(new NextRequest('http://localhost:3000/api/admin/email-request-arrived/sample', { method: 'POST' }))
}

function sentPayload(call = 0): Record<string, unknown> {
  return JSON.parse(fetchMock.mock.calls[call][1].body as string)
}

beforeEach(() => {
  state.access = 'admin'
  state.title = true
  resetRateLimits()
  resetEmailSendState()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue(Response.json({ id: 'resend-id' }))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('RESEND_API_KEY', 're_test_key_never_real')
  vi.stubEnv('EMAIL_REPLY_TO', '')
  logs = []
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { logs.push(args.map(String).join(' ')) })
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('POST /api/admin/email-request-arrived/sample', () => {
  it('sends the email with a real title to the administrator only', async () => {
    const response = await post()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ success: true, status: 'sent', message: 'Exemple envoyé à votre adresse, avec « Sirāt ».' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const payload = sentPayload()
    expect(payload.to).toEqual([ADMIN_ADDRESS])
    expect(payload.subject).toBe('Ta demande est arrivée : Sirāt (exemple)')
    expect(payload.tags).toEqual([{ name: 'kind', value: 'request-arrived' }])
    expect(payload.headers).toBeUndefined()
    expect(payload.html).toContain('Salut Lionel,')
    expect(payload.html).toContain('https://leon.direct/films?fiche=0b9c7c1e-1111-4a5b-9c2d-aaaaaaaaaaaa')
    expect(payload.text).toContain('Bonne nouvelle : le film que tu as demandé est arrivé sur LEON.')
    expect(logs.join('\n')).not.toContain(ADMIN_ADDRESS)
  })

  it('refuses anyone but an administrator, before anything is sent', async () => {
    state.access = 'user'
    expect((await post()).status).toBe(403)
    state.access = 'anonymous'
    expect((await post()).status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('5 test emails an hour at most', async () => {
    for (let i = 0; i < 5; i++) expect((await post()).status).toBe(200)
    const sixth = await post()
    expect(sixth.status).toBe(429)
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it('no Resend key, a refusal, an empty catalogue: said clearly', async () => {
    vi.stubEnv('RESEND_API_KEY', '')
    expect(await (await post()).json()).toMatchObject({ status: 'not_configured' })

    vi.stubEnv('RESEND_API_KEY', 're_test_key_never_real')
    fetchMock.mockResolvedValueOnce(Response.json({ name: 'restricted_api_key' }, { status: 401 }))
    const refused = await post()
    expect(refused.status).toBe(502)
    expect(await refused.json()).toMatchObject({ status: 'refused', reason: 'unauthorized' })

    state.title = false
    const empty = await post()
    expect(empty.status).toBe(503)
    expect(await empty.json()).toMatchObject({ status: 'no_title' })
  })
})
