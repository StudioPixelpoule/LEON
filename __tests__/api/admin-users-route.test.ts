/**
 * Admin account route (ADMIN-5): preview and deletion of an account, and
 * cancellation of an invitation. Supabase is simulated: no account is read,
 * deleted or changed by these tests.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER_ADMIN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ACTIVE_ID = '11111111-1111-4111-8111-111111111111'
const PENDING_ID = '22222222-2222-4222-8222-222222222222'
const UNKNOWN_ID = '99999999-9999-4999-8999-999999999999'

const ADDRESSES = {
  [ADMIN_ID]: 'admin@example.test',
  [OTHER_ADMIN_ID]: 'autre.admin@example.test',
  [ACTIVE_ID]: 'lea.active@example.test',
  [PENDING_ID]: 'camille.invitee@example.test',
} as Record<string, string>

const state = vi.hoisted(() => ({
  access: 'admin' as 'admin' | 'user' | 'anonymous',
  /** Everything the route asked of Supabase, in order */
  calls: [] as string[],
  counts: {} as Record<string, number>,
  requestsError: null as { message: string } | null,
  deleteError: null as { message: string; code?: string } | null,
}))

/** Count query (select with head: true), or delete of the film requests */
function table(name: string) {
  let mode: 'count' | 'delete' = 'count'
  const builder = {
    select: () => { mode = 'count'; return builder },
    delete: () => { mode = 'delete'; return builder },
    eq: (column: string, value: unknown) => {
      state.calls.push(`${mode}:${name}:${column}=${String(value)}`)
      return builder
    },
    then: <T>(resolve: (value: unknown) => T) => {
      if (mode === 'delete') {
        return Promise.resolve(state.requestsError
          ? { error: state.requestsError, count: null }
          : { error: null, count: state.counts[name] ?? 0 }).then(resolve)
      }
      return Promise.resolve({ error: null, count: state.counts[name] ?? 0 }).then(resolve)
    },
  }
  return builder
}

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    auth: {
      admin: {
        getUserById: async (id: string) => {
          state.calls.push(`getUserById:${id}`)
          const email = ADDRESSES[id]
          if (!email) return { data: { user: null }, error: { message: 'User not found', status: 404 } }
          const activated = id !== PENDING_ID
          return {
            data: {
              user: {
                id,
                email,
                user_metadata: { display_name: id === PENDING_ID ? 'Camille' : 'Léa' },
                email_confirmed_at: activated ? '2026-10-01T10:00:00Z' : null,
                last_sign_in_at: activated ? '2026-12-01T10:00:00Z' : null,
                invited_at: '2026-09-30T10:00:00Z',
              },
            },
            error: null,
          }
        },
        deleteUser: async (id: string) => {
          state.calls.push(`deleteUser:${id}`)
          return { data: null, error: state.deleteError }
        },
      },
    },
    from: (name: string) => table(name),
  }),
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => {
    if (state.access === 'admin') return { user: { id: ADMIN_ID, email: 'admin@example.test' }, error: null }
    if (state.access === 'user') return { user: null, error: 'Accès réservé aux administrateurs', status: 403 }
    return { user: null, error: 'Non authentifié - Token manquant', status: 401 }
  },
  isAdminUser: (user: { email: string }) => ['admin@example.test', 'autre.admin@example.test'].includes(user.email),
  authErrorResponse: (message: string, status = 401) =>
    Response.json({ error: message, authenticated: false }, { status }),
}))

import { GET, DELETE } from '@/app/api/admin/users/[id]/route'

const BASE = 'http://localhost:3000/api/admin/users'

function preview(id: string) {
  return GET(new NextRequest(`${BASE}/${id}`), { params: { id } })
}

function remove(id: string, mode?: 'invitation') {
  const query = mode ? `?mode=${mode}` : ''
  return DELETE(new NextRequest(`${BASE}/${id}${query}`, { method: 'DELETE' }), { params: { id } })
}

function deletions() {
  return state.calls.filter((call) => call.startsWith('delete:') || call.startsWith('deleteUser:'))
}

let logged: string[] = []

describe('admin account route', () => {
  beforeEach(() => {
    state.access = 'admin'
    state.calls = []
    state.counts = { favorites: 3, playback_positions: 2, watch_history: 14, media_requests: 1 }
    state.requestsError = null
    state.deleteError = null
    logged = []
    for (const method of ['log', 'warn', 'error', 'info'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '))
      })
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('refusals', () => {
    it('refuses without a session, before reading anything', async () => {
      state.access = 'anonymous'
      expect((await preview(ACTIVE_ID)).status).toBe(401)
      expect((await remove(ACTIVE_ID)).status).toBe(401)
      expect(state.calls).toEqual([])
    })

    it('refuses a signed-in non-administrator', async () => {
      state.access = 'user'
      expect((await preview(ACTIVE_ID)).status).toBe(403)
      expect((await remove(ACTIVE_ID)).status).toBe(403)
      expect(state.calls).toEqual([])
    })

    it('refuses an id that is not a UUID', async () => {
      for (const id of ['abc', `${ACTIVE_ID}x`, '../admin', '']) {
        const response = await remove(id)
        expect(response.status).toBe(400)
        expect((await response.json()).code).toBe('invalid_id')
      }
      expect(state.calls).toEqual([])
    })

    it('refuses the administrator\'s own account, with a clear message', async () => {
      const response = await remove(ADMIN_ID)
      expect(response.status).toBe(403)
      const body = await response.json()
      expect(body).toMatchObject({ success: false, code: 'self' })
      expect(body.error).toBe('Vous ne pouvez pas supprimer votre propre compte.')
      expect((await preview(ADMIN_ID)).status).toBe(403)
      expect(deletions()).toEqual([])
    })

    it('refuses the account of another administrator (address in ADMIN_EMAILS)', async () => {
      const response = await remove(OTHER_ADMIN_ID)
      expect(response.status).toBe(403)
      expect((await response.json()).code).toBe('administrator')
      expect((await preview(OTHER_ADMIN_ID)).status).toBe(403)
      expect(deletions()).toEqual([])
    })

    it('answers 404 for an unknown account, without deleting anything', async () => {
      expect((await remove(UNKNOWN_ID)).status).toBe(404)
      expect(deletions()).toEqual([])
    })
  })

  describe('preview', () => {
    it('counts what would be erased and changes nothing', async () => {
      const response = await preview(ACTIVE_ID)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        success: true,
        preview: { name: 'Léa', activated: true, favorites: 3, positions: 2, history: 14, requests: 1 },
      })
      expect(deletions()).toEqual([])
      // Every count is filtered on the account
      for (const name of ['favorites', 'playback_positions', 'watch_history', 'media_requests']) {
        expect(state.calls).toContain(`count:${name}:user_id=${ACTIVE_ID}`)
      }
    })

    it('says an invited account was never activated', async () => {
      const body = await (await preview(PENDING_ID)).json()
      expect(body.preview).toMatchObject({ name: 'Camille', activated: false })
    })
  })

  describe('deletion', () => {
    it('erases the film requests first, then the account', async () => {
      const response = await remove(ACTIVE_ID)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ success: true, message: 'Le compte de Léa est supprimé.' })
      expect(deletions()).toEqual([`delete:media_requests:user_id=${ACTIVE_ID}`, `deleteUser:${ACTIVE_ID}`])
    })

    it('says clearly when the account could not be deleted after its requests were erased', async () => {
      state.deleteError = { message: 'Database error deleting user', code: 'unexpected_failure' }
      const response = await remove(ACTIVE_ID)
      expect(response.status).toBe(502)
      const body = await response.json()
      expect(body.code).toBe('account_failed')
      expect(body.error).toMatch(/demandes de films de cette personne ont été effacées, mais son compte n'a pas pu être supprimé/)
      expect(deletions()).toEqual([`delete:media_requests:user_id=${ACTIVE_ID}`, `deleteUser:${ACTIVE_ID}`])
      expect(logged.some((line) => line.includes('AFTER its film requests were erased') && line.includes(ACTIVE_ID))).toBe(true)
    })

    it('keeps the account when its film requests could not be erased', async () => {
      state.requestsError = { message: 'permission denied' }
      const response = await remove(ACTIVE_ID)
      expect(response.status).toBe(500)
      expect((await response.json()).code).toBe('requests_failed')
      expect(deletions()).toEqual([`delete:media_requests:user_id=${ACTIVE_ID}`])
    })
  })

  describe('cancelling an invitation', () => {
    it('cancels an invitation never accepted', async () => {
      const response = await remove(PENDING_ID, 'invitation')
      expect(response.status).toBe(200)
      expect((await response.json()).message).toBe('L\'invitation de Camille est annulée.')
      expect(deletions()).toEqual([`delete:media_requests:user_id=${PENDING_ID}`, `deleteUser:${PENDING_ID}`])
    })

    it('refuses to cancel the invitation of an account already activated', async () => {
      const response = await remove(ACTIVE_ID, 'invitation')
      expect(response.status).toBe(409)
      expect((await response.json()).code).toBe('already_active')
      expect(deletions()).toEqual([])
    })
  })

  it('never writes an address in the logs', async () => {
    state.access = 'admin'
    await remove(ADMIN_ID)
    await remove(OTHER_ADMIN_ID)
    await remove(ACTIVE_ID, 'invitation')
    await preview(ACTIVE_ID)
    await remove(ACTIVE_ID)
    await remove(PENDING_ID, 'invitation')
    state.deleteError = { message: 'failure' }
    await remove(ACTIVE_ID)
    state.requestsError = { message: 'failure' }
    await remove(ACTIVE_ID)

    expect(logged.length).toBeGreaterThan(0)
    for (const line of logged) {
      expect(line).not.toMatch(/@/)
      for (const address of Object.values(ADDRESSES)) expect(line).not.toContain(address)
    }
  })
})
