/**
 * Routes of the "Paramètres" page: GET /api/account, PUT /api/account/name,
 * PUT /api/account/digest. The session (requireAuth) and the database
 * (createSupabaseAdmin) are simulated; every write is recorded, so that the
 * tests can check it targets the session's account and nothing else.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const SESSION_USER = { id: 'member-1', email: 'marie@example.test', displayName: 'marie' }
const OTHER_ID = 'someone-else'

interface Write {
  table: string
  action: string
  payload: unknown
  options?: unknown
}

const state = vi.hoisted(() => ({
  signedIn: true,
  writes: [] as Write[],
  metadataUpdates: [] as Array<{ id: string; attributes: unknown }>,
  profileRows: [] as Array<{ id: string; display_name: string | null }>,
  accountMetadata: {} as Record<string, unknown>,
  preferenceRow: null as { weekly_digest: boolean; unsubscribe_token: string } | null,
  failProfile: false,
  failMetadata: false,
  preferencesError: null as { code: string; message?: string } | null,
}))

vi.mock('@/lib/api-auth', () => ({
  requireAuth: async () =>
    state.signedIn
      ? { user: SESSION_USER, error: null }
      : { user: null, error: 'Non authentifié - Token manquant', status: 401 },
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

/** A query builder that answers what the routes and lib/email/* ask */
function query(table: string) {
  const filters: Array<[string, unknown]> = []
  let pendingUpsert: Write | null = null

  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      filters.push([column, value])
      return builder
    },
    in: async (_column: string, ids: string[]) => ({
      data: state.profileRows.filter((row) => ids.includes(row.id)),
      error: null,
    }),
    maybeSingle: async () => {
      if (state.preferencesError) return { data: null, error: state.preferencesError }
      return { data: state.preferenceRow, error: null }
    },
    upsert: (payload: Record<string, unknown>, options?: unknown) => {
      pendingUpsert = { table, action: 'upsert', payload, options }
      state.writes.push(pendingUpsert)
      if (table === 'profiles') {
        return Promise.resolve({ error: state.failProfile ? { code: '500' } : null })
      }
      return builder
    },
    single: async () => {
      if (state.preferencesError) return { data: null, error: state.preferencesError }
      const payload = (pendingUpsert?.payload ?? {}) as { weekly_digest?: boolean }
      state.preferenceRow = { weekly_digest: payload.weekly_digest ?? true, unsubscribe_token: 'a'.repeat(64) }
      return { data: { weekly_digest: state.preferenceRow.weekly_digest }, error: null }
    },
  }
  return builder
}

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    from: (table: string) => query(table),
    auth: {
      admin: {
        updateUserById: async (id: string, attributes: unknown) => {
          state.metadataUpdates.push({ id, attributes })
          return state.failMetadata ? { data: null, error: { name: 'AuthApiError', code: 'unexpected_failure' } } : { data: {}, error: null }
        },
        getUserById: async (id: string) => ({ data: { user: { id, user_metadata: state.accountMetadata } }, error: null }),
      },
    },
  }),
}))

import { GET } from '@/app/api/account/route'
import { PUT as putName } from '@/app/api/account/name/route'
import { PUT as putDigest } from '@/app/api/account/digest/route'

function put(path: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

let logs: string[] = []

beforeEach(() => {
  state.signedIn = true
  state.writes = []
  state.metadataUpdates = []
  state.profileRows = []
  state.accountMetadata = {}
  state.preferenceRow = null
  state.failProfile = false
  state.failMetadata = false
  state.preferencesError = null
  logs = []
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('GET /api/account', () => {
  it('refuses a visitor without a session', async () => {
    state.signedIn = false
    const response = await GET(new NextRequest('http://localhost:3000/api/account'))
    expect(response.status).toBe(401)
  })

  it('answers the name of the profile, the address of the session and the digest preference', async () => {
    state.profileRows = [{ id: SESSION_USER.id, display_name: 'Marie' }, { id: OTHER_ID, display_name: 'Autre' }]
    state.preferenceRow = { weekly_digest: false, unsubscribe_token: 'b'.repeat(64) }

    const response = await GET(new NextRequest(`http://localhost:3000/api/account?userId=${OTHER_ID}`))
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ displayName: 'Marie', email: SESSION_USER.email, weeklyDigest: false })
  })

  it('falls back on the name of the account, and counts an account without a row as subscribed', async () => {
    state.accountMetadata = { display_name: 'Marie (compte)' }
    const body = await (await GET(new NextRequest('http://localhost:3000/api/account'))).json()
    expect(body).toEqual({ displayName: 'Marie (compte)', email: SESSION_USER.email, weeklyDigest: true })
  })

  it('gives null for the digest when the preferences cannot be read', async () => {
    state.preferencesError = { code: '500' }
    const body = await (await GET(new NextRequest('http://localhost:3000/api/account'))).json()
    expect(body.weeklyDigest).toBeNull()
  })
})

describe('PUT /api/account/name', () => {
  it('refuses a visitor without a session and writes nothing', async () => {
    state.signedIn = false
    const response = await putName(put('/api/account/name', { displayName: 'Marie' }))
    expect(response.status).toBe(401)
    expect(state.writes).toEqual([])
    expect(state.metadataUpdates).toEqual([])
  })

  it('writes the cleaned name for the session account only, in the profile and the account', async () => {
    const response = await putName(
      put('/api/account/name', { displayName: '  Marie   Curie  ', userId: OTHER_ID, id: OTHER_ID })
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ displayName: 'Marie Curie' })
    expect(state.writes).toEqual([
      { table: 'profiles', action: 'upsert', payload: { id: SESSION_USER.id, display_name: 'Marie Curie' }, options: { onConflict: 'id' } },
    ])
    expect(state.metadataUpdates).toEqual([
      { id: SESSION_USER.id, attributes: { user_metadata: { display_name: 'Marie Curie' } } },
    ])
    // The name is never logged
    expect(logs.join('\n')).not.toContain('Marie')
  })

  it.each([
    ['an empty name', ''],
    ['spaces only', '    '],
    ['a missing name', undefined],
    ['a number', 42],
  ])('refuses %s without writing', async (_label, displayName) => {
    const response = await putName(put('/api/account/name', { displayName }))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Saisissez un nom.', code: 'invalid_name' })
    expect(state.writes).toEqual([])
    expect(state.metadataUpdates).toEqual([])
  })

  it('refuses a name longer than 40 characters, and accepts 40', async () => {
    const tooLong = await putName(put('/api/account/name', { displayName: 'a'.repeat(41) }))
    expect(tooLong.status).toBe(400)
    expect((await tooLong.json()).error).toBe('Le nom ne peut pas dépasser 40 caractères.')
    expect(state.writes).toEqual([])

    const justRight = await putName(put('/api/account/name', { displayName: 'é'.repeat(40) }))
    expect(justRight.status).toBe(200)
  })

  it('refuses a body that is not JSON', async () => {
    const response = await putName(put('/api/account/name', 'not json'))
    expect(response.status).toBe(400)
  })

  it('answers 503 in French when the profile cannot be written', async () => {
    state.failProfile = true
    const response = await putName(put('/api/account/name', { displayName: 'Marie' }))
    expect(response.status).toBe(503)
    expect((await response.json()).error).toBe('Le service est indisponible pour le moment. Réessayez plus tard.')
    expect(state.metadataUpdates).toEqual([])
  })

  it('answers 503 when the account cannot be updated', async () => {
    state.failMetadata = true
    const response = await putName(put('/api/account/name', { displayName: 'Marie' }))
    expect(response.status).toBe(503)
  })
})

describe('PUT /api/account/digest', () => {
  it('refuses a visitor without a session and writes nothing', async () => {
    state.signedIn = false
    const response = await putDigest(put('/api/account/digest', { subscribed: false }))
    expect(response.status).toBe(401)
    expect(state.writes).toEqual([])
  })

  it('turns the digest off, then on, for the session account, creating its row', async () => {
    const off = await putDigest(put('/api/account/digest', { subscribed: false, user_id: OTHER_ID }))
    expect(off.status).toBe(200)
    expect(await off.json()).toEqual({ weeklyDigest: false })

    const on = await putDigest(put('/api/account/digest', { subscribed: true }))
    expect(await on.json()).toEqual({ weeklyDigest: true })

    // Only weekly_digest and the session's id: the token is never in the payload
    expect(state.writes).toEqual([
      { table: 'email_preferences', action: 'upsert', payload: { user_id: SESSION_USER.id, weekly_digest: false }, options: { onConflict: 'user_id' } },
      { table: 'email_preferences', action: 'upsert', payload: { user_id: SESSION_USER.id, weekly_digest: true }, options: { onConflict: 'user_id' } },
    ])
    expect(logs.some((line) => line.includes(`unsubscribed from the Friday digest (settings): account=${SESSION_USER.id}`))).toBe(true)
  })

  it.each([
    ['a missing value', {}],
    ['a string', { subscribed: 'false' }],
    ['null', { subscribed: null }],
  ])('refuses %s without writing', async (_label, body) => {
    const response = await putDigest(put('/api/account/digest', body))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Demande invalide.', code: 'invalid_request' })
    expect(state.writes).toEqual([])
  })

  it('answers 503 in French when the preferences cannot be written', async () => {
    state.preferencesError = { code: '42P01' }
    const response = await putDigest(put('/api/account/digest', { subscribed: false }))
    expect(response.status).toBe(503)
    expect((await response.json()).error).toBe('Le service est indisponible pour le moment. Réessayez plus tard.')
  })
})
