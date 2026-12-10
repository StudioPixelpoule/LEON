/**
 * The timer and the database side of « Ta demande est arrivée »
 * (COURRIELS-3). Supabase and Resend are simulated: nothing is read, written
 * or sent for real.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

interface Call {
  table: string
  steps: Array<[string, unknown[]]>
}

const db = vi.hoisted(() => ({
  calls: [] as Call[],
  /** What every request answers */
  answer: { data: [] as unknown[], error: null as { code: string; message?: string } | null },
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    from(table: string) {
      const call: Call = { table, steps: [] }
      db.calls.push(call)
      const chain: Record<string, unknown> = {}
      for (const method of ['select', 'update', 'eq', 'is', 'or', 'not', 'in', 'order', 'like', 'limit']) {
        chain[method] = (...args: unknown[]) => {
          call.steps.push([method, args])
          return chain
        }
      }
      chain.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve({ data: db.answer.data, error: db.answer.error }).then(resolve, reject)
      return chain
    },
    auth: { admin: { getUserById: async () => ({ data: { user: null }, error: { status: 404, name: 'AuthApiError' } }) } },
  }),
}))

import {
  checkRequestsOnce,
  loadRequestPerson,
  resetRequestArrivedState,
  startRequestArrivedTimer,
} from '@/lib/email/request-arrived-scheduler'
import { RequestSetupMissing, createSupabaseArrivalStore, isMissingNotifyColumn } from '@/lib/email/request-arrived-store'
import type { ArrivalDeps } from '@/lib/email/request-arrived'

let warnings: string[]

beforeEach(() => {
  db.calls = []
  db.answer = { data: [], error: null }
  warnings = []
  resetRequestArrivedState()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { warnings.push(args.map(String).join(' ')) })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  if (globalThis.__leonRequestArrivedTimer) {
    clearInterval(globalThis.__leonRequestArrivedTimer)
    globalThis.__leonRequestArrivedTimer = undefined
  }
})

describe('the timer', () => {
  it('stays off without LEON_BACKGROUND_JOBS=on: no check, no read, no email', async () => {
    vi.useFakeTimers()
    for (const value of [undefined, '', 'off', 'true', 'ON']) {
      vi.stubEnv('LEON_BACKGROUND_JOBS', value)
      expect(startRequestArrivedTimer()).toBe(false)
    }
    expect(globalThis.__leonRequestArrivedTimer).toBeUndefined()
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect(db.calls).toEqual([])
  })

  it('starts once with LEON_BACKGROUND_JOBS=on and checks every five minutes', async () => {
    vi.useFakeTimers()
    vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
    expect(startRequestArrivedTimer()).toBe(true)
    expect(startRequestArrivedTimer()).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    const first = db.calls.length
    expect(first).toBeGreaterThan(0)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(db.calls.length).toBeGreaterThan(first)
  })
})

describe('before the migration', () => {
  it('does nothing and warns once', async () => {
    db.answer = { data: [], error: { code: '42703', message: 'column media_requests.notify_status does not exist' } }
    expect(await checkRequestsOnce()).toBeNull()
    expect(await checkRequestsOnce()).toBeNull()
    const missing = warnings.filter((line) => line.includes('20261211_media_requests_notify'))
    expect(missing).toHaveLength(1)
    // Only reads were tried: nothing written
    expect(db.calls.every((call) => !call.steps.some(([method]) => method === 'update'))).toBe(true)
  })

  it('recognises the missing columns, not another error', () => {
    expect(isMissingNotifyColumn({ code: '42703', message: 'column media_requests.matched_kind does not exist' })).toBe(true)
    expect(isMissingNotifyColumn({ code: 'PGRST204', message: "Could not find the 'notify_status' column" })).toBe(true)
    expect(isMissingNotifyColumn({ code: '42703', message: 'column media.foo does not exist' })).toBe(false)
    expect(isMissingNotifyColumn({ code: '23505' })).toBe(false)
  })
})

describe('the store writes only what is still free', () => {
  it('claim: only an added request with nothing reserved', async () => {
    db.answer = { data: [{ id: 'r-1' }], error: null }
    expect(await createSupabaseArrivalStore().claim('r-1', new Date('2026-12-11T15:00:00Z'))).toBe(true)
    const steps = db.calls[0].steps
    expect(db.calls[0].table).toBe('media_requests')
    expect(steps).toContainEqual(['update', [{ notify_status: 'sending', notify_claimed_at: '2026-12-11T15:00:00.000Z' }]])
    expect(steps).toContainEqual(['eq', ['status', 'added']])
    expect(steps).toContainEqual(['is', ['notify_status', null]])

    db.answer = { data: [], error: null }
    expect(await createSupabaseArrivalStore().claim('r-1', new Date())).toBe(false)
  })

  it('markFound: only a request still pending', async () => {
    db.answer = { data: [], error: null }
    expect(await createSupabaseArrivalStore().markFound('r-1', { kind: 'film', id: 'f-1' }, new Date())).toBe(false)
    expect(db.calls[0].steps).toContainEqual(['eq', ['status', 'pending']])
  })

  it('a missing column becomes RequestSetupMissing', async () => {
    db.answer = { data: [], error: { code: 'PGRST204', message: "Could not find the 'notify_status' column" } }
    await expect(createSupabaseArrivalStore().listToNotify()).rejects.toBeInstanceOf(RequestSetupMissing)
  })
})

describe('checks never overlap', () => {
  it('a second check while one runs is skipped', async () => {
    let release: () => void = () => {}
    const slow = new Promise<void>((resolve) => { release = resolve })
    const deps = (): ArrivalDeps => ({
      now: () => new Date(),
      store: {
        listPending: async () => { await slow; return [] },
        listToNotify: async () => [],
        markFound: async () => false,
        setMatch: async () => {},
        claim: async () => false,
        release: async () => {},
        finish: async () => {},
      },
      catalogue: { candidates: async () => ({ films: [], series: [] }), title: async () => null },
      loadPerson: async () => ({ status: 'missing' }),
      send: async () => ({ status: 'sent', id: 'x' }),
      markBusy: () => {},
    })
    const first = checkRequestsOnce(deps)
    expect(await checkRequestsOnce(deps)).toBeNull()
    release()
    expect(await first).toMatchObject({ found: 0, sent: 0 })
  })
})

describe('loadRequestPerson', () => {
  it('a deleted account is « missing »', async () => {
    expect(await loadRequestPerson('gone')).toEqual({ status: 'missing' })
  })
})
