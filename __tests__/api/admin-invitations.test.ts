/**
 * Admin invitation route. Supabase is mocked: no email leaves and no account
 * is created by these tests.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PENDING_ID = '11111111-1111-4111-8111-111111111111'
const ACTIVE_ID = '22222222-2222-4222-8222-222222222222'
const NEW_ID = '33333333-3333-4333-8333-333333333333'

const NEW_ADDRESS = 'nouvelle.personne@example.test'
const PENDING_ADDRESS = 'en.attente@example.test'
const ACTIVE_ADDRESS = 'deja.active@example.test'
const ADMIN_ADDRESS = 'admin@example.test'

type Access = 'admin' | 'user' | 'anonymous'

const state = vi.hoisted(() => ({
  access: 'admin' as 'admin' | 'user' | 'anonymous',
  invites: [] as Array<{ email: string; options: unknown }>,
  inviteError: null as { code?: string; status?: number; message: string } | null,
  inviteThrows: false,
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    auth: {
      admin: {
        inviteUserByEmail: async (email: string, options?: unknown) => {
          if (state.inviteThrows) throw new Error(`network failure for ${email}`)
          if (state.inviteError) return { data: { user: null }, error: state.inviteError }
          if (email === ACTIVE_ADDRESS) {
            return {
              data: { user: null },
              error: { code: 'email_exists', status: 422, message: `A user with ${email} has already been registered` },
            }
          }
          state.invites.push({ email, options })
          return { data: { user: { id: NEW_ID, email } }, error: null }
        },
        getUserById: async (id: string) => {
          if (id === PENDING_ID) {
            return { data: { user: { id, email: PENDING_ADDRESS, invited_at: '2026-12-01T10:00:00Z' } }, error: null }
          }
          if (id === ACTIVE_ID) {
            return {
              data: { user: { id, email: ACTIVE_ADDRESS, email_confirmed_at: '2026-11-01T10:00:00Z' } },
              error: null,
            }
          }
          return { data: { user: null }, error: { code: 'user_not_found', status: 404, message: 'User not found' } }
        },
      },
    },
  }),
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

import { POST } from '@/app/api/admin/invitations/route'
import { resetRateLimits } from '@/lib/rate-limit'

function post(body: unknown) {
  return POST(new NextRequest('http://localhost:3000/api/admin/invitations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }))
}

function setAccess(access: Access) {
  state.access = access
}

describe('admin invitation route', () => {
  let logged: string

  beforeEach(() => {
    state.access = 'admin'
    state.invites = []
    state.inviteError = null
    state.inviteThrows = false
    resetRateLimits()

    logged = ''
    const record = (...args: unknown[]) => {
      logged += args.map(arg => (arg instanceof Error ? `${arg.name} ${arg.message}` : JSON.stringify(arg))).join(' ') + '\n'
    }
    vi.spyOn(console, 'log').mockImplementation(record)
    vi.spyOn(console, 'warn').mockImplementation(record)
    vi.spyOn(console, 'error').mockImplementation(record)
  })

  it('invites a new person with the first name as display name', async () => {
    const response = await post({ email: `  ${NEW_ADDRESS.toUpperCase()} `, firstName: ' Camille ' })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true, message: 'Invitation envoyée.' })
    // Normalised address, same metadata as the former sign-up form, no redirectTo
    expect(state.invites).toEqual([{ email: NEW_ADDRESS, options: { data: { display_name: 'Camille' } } }])
  })

  it('falls back to the local part of the address when no first name is given', async () => {
    const response = await post({ email: NEW_ADDRESS })

    expect(response.status).toBe(200)
    expect(state.invites).toEqual([{ email: NEW_ADDRESS, options: { data: { display_name: 'nouvelle.personne' } } }])
  })

  it.each([
    ['missing', {}],
    ['empty', { email: '   ' }],
    ['not an address', { email: 'pas-une-adresse' }],
    ['with a space', { email: 'a b@example.test' }],
    ['not a string', { email: 42 }],
    ['too long', { email: `${'a'.repeat(250)}@example.test` }],
  ])('refuses an invalid address (%s)', async (_label, body) => {
    const response = await post(body)

    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('invalid_email')
    expect(state.invites).toEqual([])
  })

  it('refuses a body that is not JSON', async () => {
    const response = await post('not json')

    expect(response.status).toBe(400)
    expect(state.invites).toEqual([])
  })

  it('refuses a first name that is too long', async () => {
    const response = await post({ email: NEW_ADDRESS, firstName: 'x'.repeat(51) })

    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('invalid_first_name')
    expect(state.invites).toEqual([])
  })

  it('says so and sends nothing when the address already has an active account', async () => {
    const response = await post({ email: ACTIVE_ADDRESS, firstName: 'Camille' })

    expect(response.status).toBe(409)
    const body = await response.json()
    expect(body.code).toBe('already_active')
    expect(body.error).toBe('Cette adresse a déjà un compte actif. Aucune invitation n\'a été envoyée.')
    expect(state.invites).toEqual([])
  })

  it('sends the invitation again to someone who has not accepted it', async () => {
    const response = await post({ userId: PENDING_ID })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true, message: 'Invitation renvoyée.' })
    // The address comes from the account, and the stored metadata is left alone
    expect(state.invites).toEqual([{ email: PENDING_ADDRESS, options: undefined }])
  })

  it('does not send again to an account that is already active', async () => {
    const response = await post({ userId: ACTIVE_ID })

    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('already_active')
    expect(state.invites).toEqual([])
  })

  it('answers 404 when the person to send again to does not exist', async () => {
    const response = await post({ userId: '99999999-9999-4999-8999-999999999999' })

    expect(response.status).toBe(404)
    expect(state.invites).toEqual([])
  })

  it('refuses a malformed user id', async () => {
    const response = await post({ userId: 'not-a-uuid', email: NEW_ADDRESS })

    expect(response.status).toBe(400)
    expect(state.invites).toEqual([])
  })

  it('refuses a signed-in user who is not an administrator', async () => {
    setAccess('user')
    const response = await post({ email: NEW_ADDRESS })

    expect(response.status).toBe(403)
    expect(state.invites).toEqual([])
  })

  it('refuses a caller who is not signed in', async () => {
    setAccess('anonymous')
    const response = await post({ email: NEW_ADDRESS })

    expect(response.status).toBe(401)
    expect((await response.json()).authenticated).toBe(false)
    expect(state.invites).toEqual([])
  })

  it('limits the number of invitations per administrator', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await post({ email: `personne${i}@example.test` })).status).toBe(200)
    }
    const response = await post({ email: NEW_ADDRESS })

    expect(response.status).toBe(429)
    expect((await response.json()).code).toBe('rate_limited')
    expect(state.invites).toHaveLength(10)
  })

  it('relays the Supabase email rate limit', async () => {
    state.inviteError = { code: 'over_email_send_rate_limit', status: 429, message: 'email rate limit exceeded' }
    const response = await post({ email: NEW_ADDRESS })

    expect(response.status).toBe(429)
  })

  it('answers 502 when Supabase refuses for another reason', async () => {
    state.inviteError = { code: 'unexpected_failure', status: 500, message: `could not send to ${NEW_ADDRESS}` }
    const response = await post({ email: NEW_ADDRESS })

    expect(response.status).toBe(502)
    expect(JSON.stringify(await response.json())).not.toContain('could not send')
  })

  it('answers 500 without details when the call throws', async () => {
    state.inviteThrows = true
    const response = await post({ email: NEW_ADDRESS })

    expect(response.status).toBe(500)
    expect(JSON.stringify(await response.json())).not.toContain('network failure')
  })

  it('never writes an email address in the logs', async () => {
    await post({ email: NEW_ADDRESS, firstName: 'Camille' })
    await post({ email: ACTIVE_ADDRESS })
    await post({ userId: PENDING_ID })
    await post({ userId: ACTIVE_ID })
    await post({ email: 'pas-une-adresse' })
    state.inviteError = { code: 'unexpected_failure', status: 500, message: `could not send to ${NEW_ADDRESS}` }
    await post({ email: NEW_ADDRESS })
    state.inviteError = null
    state.inviteThrows = true
    await post({ email: NEW_ADDRESS })
    state.inviteThrows = false
    setAccess('user')
    await post({ email: NEW_ADDRESS })

    // Something was logged, so the check below is not vacuous
    expect(logged).toContain('[ADMIN] invitation')
    expect(logged).not.toContain('@')
    for (const address of [NEW_ADDRESS, PENDING_ADDRESS, ACTIVE_ADDRESS, ADMIN_ADDRESS]) {
      expect(logged).not.toContain(address.split('@')[0])
    }
    expect(logged).not.toContain('Camille')
  })
})
