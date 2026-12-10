/**
 * Who receives the Friday digest, and the timer's guards (COURRIELS-2b).
 * Nothing is read from LEON's database, nothing is sent.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// The real database client is never created here
vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => { throw new Error('no database in this test') },
}))
import { isDigestRecipient } from '@/lib/email/recipients'
import { DigestSetupMissing } from '@/lib/email/edition-store'
import { checkDigestOnce, resetDigestSchedulerState, startDigestScheduler } from '@/lib/email/scheduler'
import type { DigestSendDeps } from '@/lib/email/edition-send'
import { MemoryDigestStore } from './memory-digest-store'

const NOW = new Date('2026-12-11T22:00:00Z')

describe('isDigestRecipient', () => {
  const account = { id: 'u', email: 'personne@example.test', email_confirmed_at: '2026-10-01T10:00:00Z' }

  it('takes confirmed accounts and accounts that signed in', () => {
    expect(isDigestRecipient(account, NOW)).toBe(true)
    expect(isDigestRecipient({ ...account, email_confirmed_at: null, last_sign_in_at: '2026-10-01T10:00:00Z' }, NOW)).toBe(true)
  })

  it('leaves out invitations still waiting, banned accounts and test accounts', () => {
    expect(isDigestRecipient({ ...account, email_confirmed_at: null, invited_at: '2026-12-01T10:00:00Z' }, NOW)).toBe(false)
    expect(isDigestRecipient({ ...account, banned_until: '2027-01-01T00:00:00Z' }, NOW)).toBe(false)
    expect(isDigestRecipient({ ...account, banned_until: '2026-01-01T00:00:00Z' }, NOW)).toBe(true)
    expect(isDigestRecipient({ ...account, email: 'e2e-user@example.test' }, NOW)).toBe(false)
    expect(isDigestRecipient({ ...account, email: null }, NOW)).toBe(false)
  })
})

describe('the timer', () => {
  let logs: string[]

  beforeEach(() => {
    resetDigestSchedulerState()
    logs = []
    const record = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
    vi.spyOn(console, 'log').mockImplementation(record)
    vi.spyOn(console, 'warn').mockImplementation(record)
    vi.spyOn(console, 'error').mockImplementation(record)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  function depsWith(store: MemoryDigestStore): DigestSendDeps {
    return {
      now: () => NOW,
      store,
      loadCatalogue: async () => ({ films: [], series: [], episodes: [] }),
      loadRecipients: async () => [],
      preference: async () => ({ status: 'unavailable' }),
      send: async () => { throw new Error('no email in this test') },
      markBusy: () => {},
    }
  }

  it('does nothing and warns once while the migration is not applied', async () => {
    const store = new MemoryDigestStore()
    store.getEdition = async () => { throw new DigestSetupMissing() }
    expect(await checkDigestOnce(depsWith(store))).toBeNull()
    expect(await checkDigestOnce(depsWith(store))).toBeNull()
    expect(logs.filter((line) => line.includes('migration 20261210_email_digest_editions'))).toHaveLength(1)
  })

  it('never runs two checks at once in one process', async () => {
    const store = new MemoryDigestStore()
    const [first, second] = await Promise.all([checkDigestOnce(depsWith(store)), checkDigestOnce(depsWith(store))])
    expect([first, second]).toContainEqual(null)
    expect([first, second]).toContainEqual({ kind: 'nothing_new' })
  })

  it('stays off unless EMAIL_DIGEST_SCHEDULER is « on » (only the Docker image sets it)', () => {
    vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
    vi.stubEnv('EMAIL_DIGEST_SCHEDULER', '')
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
    startDigestScheduler()
    expect(setIntervalSpy).not.toHaveBeenCalled()
    expect(logs.join('\n')).toContain('digest timer off')
  })

  // SÉCURITÉ-TESTS: the timer is background work, it needs both switches
  describe('with the switch of all background work', () => {
    afterEach(() => {
      if (globalThis.__leonDigestTimer) clearInterval(globalThis.__leonDigestTimer)
      globalThis.__leonDigestTimer = undefined
      vi.useRealTimers()
    })

    it('stays off by default, even with EMAIL_DIGEST_SCHEDULER « on »', () => {
      vi.stubEnv('LEON_BACKGROUND_JOBS', undefined)
      vi.stubEnv('EMAIL_DIGEST_SCHEDULER', 'on')
      const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
      startDigestScheduler()
      expect(setIntervalSpy).not.toHaveBeenCalled()
      expect(logs.join('\n')).toContain('digest timer off (LEON_BACKGROUND_JOBS and EMAIL_DIGEST_SCHEDULER must both be "on")')
    })

    it('starts with both switches « on » (the Docker image)', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearInterval'] })
      vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
      vi.stubEnv('EMAIL_DIGEST_SCHEDULER', 'on')
      startDigestScheduler()
      expect(globalThis.__leonDigestTimer).toBeDefined()
      expect(vi.getTimerCount()).toBe(2)
      expect(logs.join('\n')).toContain('digest timer on')
    })
  })
})
