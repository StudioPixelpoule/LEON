/**
 * Email preferences. The database is simulated: nothing is read or written,
 * and the table does not need to exist.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const ACCOUNT = '11111111-1111-4111-8111-111111111111'
const TOKEN = 'c'.repeat(64)
const MISSING_TABLE = { code: 'PGRST205', message: "Could not find the table 'public.email_preferences' in the schema cache" }

interface Call {
  method: string
  args: unknown[]
}

const db = vi.hoisted(() => ({
  calls: [] as Array<{ method: string; args: unknown[] }>,
  /** Answer of the query chain, whatever it is */
  answer: { data: null as unknown, error: null as unknown },
  /** Answer of the upsert, when different */
  upsertError: null as unknown,
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => {
    const chain: Record<string, unknown> = {}
    const record = (method: string) => (...args: unknown[]) => {
      db.calls.push({ method, args })
      return chain
    }
    for (const method of ['from', 'select', 'eq', 'update']) chain[method] = record(method)
    chain.upsert = (...args: unknown[]) => {
      db.calls.push({ method: 'upsert', args })
      return Promise.resolve({ data: null, error: db.upsertError })
    }
    const settle = (method: string) => () => {
      db.calls.push({ method, args: [] })
      return Promise.resolve(db.answer)
    }
    chain.maybeSingle = settle('maybeSingle')
    chain.single = settle('single')
    // update(...).eq(...).select(...) is awaited directly
    chain.then = (resolve: (value: unknown) => unknown) => resolve(db.answer)
    return chain
  },
}))

import {
  ensureEmailPreferences,
  getDigestPreference,
  resetPreferencesWarnings,
  resubscribeWithToken,
  unsubscribeWithToken,
} from '@/lib/email/preferences'

let logs: string[]

beforeEach(() => {
  db.calls = []
  db.answer = { data: null, error: null }
  db.upsertError = null
  resetPreferencesWarnings()
  logs = []
  const record = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
  vi.spyOn(console, 'log').mockImplementation(record)
  vi.spyOn(console, 'warn').mockImplementation(record)
  vi.spyOn(console, 'error').mockImplementation(record)
})

afterEach(() => {
  vi.restoreAllMocks()
})

function methods(): string[] {
  return db.calls.map((call: Call) => call.method)
}

describe('getDigestPreference', () => {
  it('counts a person without a row as subscribed', async () => {
    expect(await getDigestPreference(ACCOUNT)).toEqual({ status: 'ok', value: { subscribed: true, token: null } })
  })

  it('reads an existing choice', async () => {
    db.answer = { data: { weekly_digest: false, unsubscribe_token: TOKEN }, error: null }
    expect(await getDigestPreference(ACCOUNT)).toEqual({ status: 'ok', value: { subscribed: false, token: TOKEN } })
  })

  it('answers "unavailable" while the table is missing, with one warning', async () => {
    db.answer = { data: null, error: MISSING_TABLE }

    expect(await getDigestPreference(ACCOUNT)).toEqual({ status: 'unavailable' })
    expect(await getDigestPreference(ACCOUNT)).toEqual({ status: 'unavailable' })
    expect(logs.filter((line) => line.includes('migration'))).toHaveLength(1)
  })
})

describe('ensureEmailPreferences', () => {
  it('creates the row without touching an existing one, then reads its token', async () => {
    db.answer = { data: { weekly_digest: true, unsubscribe_token: TOKEN }, error: null }

    expect(await ensureEmailPreferences(ACCOUNT)).toEqual({ status: 'ok', value: { subscribed: true, token: TOKEN } })
    const upsert = db.calls.find((call: Call) => call.method === 'upsert')
    expect(upsert?.args).toEqual([{ user_id: ACCOUNT }, { onConflict: 'user_id', ignoreDuplicates: true }])
  })

  it('answers "unavailable" while the table is missing', async () => {
    db.upsertError = { code: '42P01', message: 'relation "public.email_preferences" does not exist' }
    expect(await ensureEmailPreferences(ACCOUNT)).toEqual({ status: 'unavailable' })
  })
})

describe('unsubscribe and resubscribe by token', () => {
  it('never queries the database with a malformed token', async () => {
    for (const token of ['', 'abc', TOKEN.toUpperCase(), `${TOKEN}' or 1=1 --`, undefined, null, 42]) {
      expect(await unsubscribeWithToken(token)).toBe('unknown')
    }
    expect(db.calls).toEqual([])
  })

  it('answers "unknown" for a token that matches no one', async () => {
    db.answer = { data: [], error: null }
    expect(await unsubscribeWithToken(TOKEN)).toBe('unknown')
  })

  it('turns the digest off, then on again, and logs the account only', async () => {
    db.answer = { data: [{ user_id: ACCOUNT }], error: null }

    expect(await unsubscribeWithToken(TOKEN)).toBe('done')
    expect(db.calls.find((call: Call) => call.method === 'update')?.args).toEqual([{ weekly_digest: false }])
    expect(db.calls.find((call: Call) => call.method === 'eq')?.args).toEqual(['unsubscribe_token', TOKEN])

    db.calls = []
    expect(await resubscribeWithToken(TOKEN)).toBe('done')
    expect(db.calls.find((call: Call) => call.method === 'update')?.args).toEqual([{ weekly_digest: true }])

    expect(logs.join('\n')).toContain(`account=${ACCOUNT}`)
    expect(logs.join('\n')).not.toContain(TOKEN)
    expect(methods()).not.toContain('upsert')
  })

  it('answers "unavailable" while the table is missing', async () => {
    db.answer = { data: null, error: MISSING_TABLE }
    expect(await unsubscribeWithToken(TOKEN)).toBe('unavailable')
  })
})
