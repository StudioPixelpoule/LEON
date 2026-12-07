/**
 * GET /api/media-requests, admin answer (read-only addition of ADMIN-4B):
 * each request carries the display name of the person and whether the
 * account is a test account (address starting with `e2e-`), never the
 * address itself. A non-administrator still reads only their own requests.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const state = vi.hoisted(() => ({
  admin: true,
  filters: [] as string[],
  writes: [] as string[],
  rows: [] as Array<Record<string, unknown>>,
  users: {} as Record<string, { email: string; user_metadata?: Record<string, unknown> } | 'fails'>,
}))

function query(table: string) {
  const builder = {
    select: () => builder,
    order: () => builder,
    eq: (column: string, value: unknown) => { state.filters.push(`${column}=${String(value)}`); return builder },
    insert: () => { state.writes.push(table); return builder },
    update: () => { state.writes.push(table); return builder },
    delete: () => { state.writes.push(table); return builder },
    then: <T>(resolve: (value: unknown) => T) => Promise.resolve({ data: state.rows, error: null }).then(resolve),
  }
  return builder
}

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    auth: {
      admin: {
        getUserById: async (id: string) => {
          const user = state.users[id]
          if (user === 'fails') throw new Error('lookup failed')
          return { data: { user: user ? { id, ...user } : null } }
        },
      },
    },
    from: (table: string) => query(table),
  }),
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => state.admin
    ? { user: { id: 'admin-id', email: 'admin@example.test' }, error: null }
    : { user: null, error: 'Accès réservé aux administrateurs', status: 403 },
  requireAuth: async () => ({ user: { id: 'marie', email: 'marie@example.test' }, error: null }),
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

import { GET } from '@/app/api/media-requests/route'

function call(search = '') {
  return GET(new NextRequest(`http://localhost:3000/api/media-requests${search}`))
}

describe('GET /api/media-requests', () => {
  beforeEach(() => {
    state.admin = true
    state.filters = []
    state.writes = []
    state.rows = [
      { id: 'r1', user_id: 'marie', title: 'Dune', status: 'pending' },
      { id: 'r2', user_id: 'e2e', title: 'Film de test', status: 'pending' },
      { id: 'r3', user_id: 'lionel', title: 'Heat', status: 'added' },
      { id: 'r4', user_id: 'gone', title: 'Le Parrain', status: 'rejected' },
    ]
    state.users = {
      marie: { email: 'marie@example.test', user_metadata: { display_name: 'Marie' } },
      e2e: { email: 'E2E-user@example.test' },
      lionel: { email: 'lionel@example.test' },
      gone: 'fails',
    }
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('gives the administrator every request, with the name and the test-account flag, without addresses', async () => {
    const response = await call()
    expect(response.status).toBe(200)
    const body = await response.json()

    expect(body.requests.map((r: Record<string, unknown>) => [r.id, r.user_name, r.user_is_test])).toEqual([
      ['r1', 'Marie', false],
      ['r2', 'E2E-user', true],
      ['r3', 'lionel', false],
      ['r4', 'Inconnu', false],
    ])
    expect(JSON.stringify(body)).not.toContain('@example.test')
    expect(state.filters).toEqual([])
    expect(state.writes).toEqual([])
  })

  it('still filters by status when asked', async () => {
    await call('?status=pending')
    expect(state.filters).toEqual(['status=pending'])
  })

  it('gives a non-administrator only their own requests, unchanged', async () => {
    state.admin = false
    const body = await (await call()).json()
    expect(state.filters).toEqual(['user_id=marie'])
    expect(body.requests[0]).not.toHaveProperty('user_is_test')
    expect(body.requests[0]).not.toHaveProperty('user_name')
  })
})
