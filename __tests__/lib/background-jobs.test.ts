/**
 * The one switch of LEON's background work (SÉCURITÉ-TESTS), and what the
 * server starts at boot (instrumentation.ts): off by default, on only with
 * LEON_BACKGROUND_JOBS=on, which only the Docker image of the NAS sets.
 *
 * The folder watch and the digest timer are simulated: nothing is read from
 * the disk or the database.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  BACKGROUND_JOBS_ACTIVE_MESSAGE,
  BACKGROUND_JOBS_INACTIVE_MESSAGE,
  announceBackgroundJobs,
  backgroundJobsEnabled,
} from '@/lib/background-jobs'

const boot = vi.hoisted(() => ({
  watcherStarts: 0,
  digestStarts: 0,
}))

vi.mock('@/sentry.server.config', () => ({}))

vi.mock('@/lib/file-watcher', () => ({
  default: {
    isActive: () => false,
    start: async () => { boot.watcherStarts++ },
  },
}))

vi.mock('@/lib/email/scheduler', () => ({
  startDigestScheduler: () => { boot.digestStarts++ },
}))

describe('the background jobs switch', () => {
  it('is off by default', () => {
    expect(backgroundJobsEnabled({})).toBe(false)
  })

  it('is on only with LEON_BACKGROUND_JOBS exactly « on »', () => {
    expect(backgroundJobsEnabled({ LEON_BACKGROUND_JOBS: 'on' })).toBe(true)
    for (const value of ['', 'off', 'ON', 'true', '1', 'yes', ' on']) {
      expect(backgroundJobsEnabled({ LEON_BACKGROUND_JOBS: value })).toBe(false)
    }
  })

  it('says once whether it is on, in words the end-to-end workflow looks for', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    expect(announceBackgroundJobs({})).toBe(false)
    expect(announceBackgroundJobs({ LEON_BACKGROUND_JOBS: 'on' })).toBe(true)
    expect(log.mock.calls.map((call) => call[0])).toEqual([
      BACKGROUND_JOBS_INACTIVE_MESSAGE,
      BACKGROUND_JOBS_ACTIVE_MESSAGE,
    ])
    // .github/workflows/e2e-tests.yml greps this exact phrase
    expect(BACKGROUND_JOBS_INACTIVE_MESSAGE).toContain('Background jobs inactive')
    log.mockRestore()
  })
})

describe('the server boot (instrumentation.ts)', () => {
  let logs: string[]

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    boot.watcherStarts = 0
    boot.digestStarts = 0
    logs = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { logs.push(args.map(String).join(' ')) })
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  async function bootServer(): Promise<void> {
    const { register } = await import('@/instrumentation')
    await register()
    // The folder watch starts 5 s after the boot: give it far more
    await vi.advanceTimersByTimeAsync(60_000)
  }

  it('starts neither the folder watch nor the digest timer by default', async () => {
    vi.stubEnv('LEON_BACKGROUND_JOBS', undefined)
    await bootServer()
    expect(boot.watcherStarts).toBe(0)
    expect(boot.digestStarts).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    expect(logs).toEqual([BACKGROUND_JOBS_INACTIVE_MESSAGE])
  })

  it('starts nothing either with EMAIL_DIGEST_SCHEDULER « on » alone', async () => {
    vi.stubEnv('LEON_BACKGROUND_JOBS', undefined)
    vi.stubEnv('EMAIL_DIGEST_SCHEDULER', 'on')
    await bootServer()
    expect(boot.watcherStarts).toBe(0)
    expect(boot.digestStarts).toBe(0)
  })

  it('starts the folder watch after 5 s and asks for the digest timer with the switch « on »', async () => {
    vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
    const { register } = await import('@/instrumentation')
    await register()
    expect(boot.digestStarts).toBe(1)
    expect(boot.watcherStarts).toBe(0)
    await vi.advanceTimersByTimeAsync(5_000)
    // The timer loads the watcher module before starting it
    await vi.waitFor(() => expect(boot.watcherStarts).toBe(1))
    expect(logs[0]).toBe(BACKGROUND_JOBS_ACTIVE_MESSAGE)
  })
})
