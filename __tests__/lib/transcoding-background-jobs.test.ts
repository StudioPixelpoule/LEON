/**
 * The conversion service is created on the first import of
 * lib/transcoding-service, often by a mere read of the admin screens (and by
 * GitHub's end-to-end tests, which read the production database). Its
 * background work starts only with LEON_BACKGROUND_JOBS=on (SÉCURITÉ-TESTS):
 * clean-up of interrupted conversions, synchronisation of is_transcoded and
 * filling of available_at at start-up and every 5 minutes, automatic save and
 * resume of the queue, start of the folder watch.
 *
 * Everything around the service is simulated: no file, no database, no FFmpeg.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { TranscodeJob } from '@/lib/transcoding/types'

const calls = vi.hoisted(() => ({
  loadState: 0,
  saveState: 0,
  cleanupInProgress: 0,
  syncTranscodedStatus: 0,
  availabilityBackfill: 0,
  watcherStarts: 0,
  conversions: 0,
  mkdir: 0,
  saved: null as null | { queue: unknown[]; completedJobs: unknown[]; failedJobs: unknown[]; isPaused: boolean },
}))

vi.mock('fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('fs/promises')>()),
  mkdir: async () => { calls.mkdir++ },
  rm: async () => undefined,
}))

vi.mock('@/lib/transcoding/state-manager', () => ({
  loadQueueState: async () => { calls.loadState++; return calls.saved },
  saveQueueState: async () => { calls.saveState++ },
}))

vi.mock('@/lib/transcoding/media-scanner', () => ({
  scanMediaDirectory: async () => [],
  getOutputDir: (filepath: string) => `/transcoded/${filepath.split('/').pop()}`,
  isAlreadyTranscoded: async () => false,
  findCompletedTranscodedDir: async () => null,
  findExistingTranscodedDir: () => null,
}))

vi.mock('@/lib/transcoding/cleanup-service', () => ({
  cleanupInProgress: async () => { calls.cleanupInProgress++; return 0 },
  cleanupIncomplete: async () => ({ cleaned: [], kept: [] }),
}))

vi.mock('@/lib/transcoding/db-sync', () => ({
  markAsTranscoded: async () => true,
  markAsNoLongerTranscoded: async () => true,
  syncTranscodedStatus: async () => { calls.syncTranscodedStatus++; return 0 },
}))

vi.mock('@/lib/availability-backfill', () => ({
  startAvailabilityBackfill: async () => { calls.availabilityBackfill++ },
}))

vi.mock('@/lib/transcoding/transcoded-lister', () => ({
  listTranscoded: async () => [],
  invalidateTranscodedCache: () => undefined,
}))

vi.mock('@/lib/transcoding/disk-usage', () => ({
  createDiskUsageTracker: () => ({ getDiskUsage: () => '0 B' }),
}))

vi.mock('@/lib/playback-activity', () => ({
  getPlaybackActivityTracker: () => ({ isBusy: () => false }),
}))

vi.mock('@/lib/file-watcher', () => ({
  default: { isActive: () => false, start: async () => { calls.watcherStarts++ } },
}))

vi.mock('@/lib/transcoding/ffmpeg-executor', () => ({
  transcodeFile: async () => { calls.conversions++; await new Promise<void>(() => undefined) },
}))

function job(id: string): TranscodeJob {
  return {
    id,
    filepath: `/films/${id}.mkv`,
    filename: `${id}.mkv`,
    outputDir: `/transcoded/${id}`,
    status: 'pending',
    progress: 0,
    priority: 0,
  }
}

/** Lets every pending promise chain run, without moving the clock. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise<void>(resolve => setImmediate(resolve))
  }
}

async function createService(options?: { backgroundJobs?: boolean }) {
  const { TranscodingService } = await import('@/lib/transcoding/transcoding-service')
  const service = new TranscodingService(options)
  await settle()
  return service
}

describe('TranscodingService background work (SÉCURITÉ-TESTS)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] })
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    for (const key of Object.keys(calls) as (keyof typeof calls)[]) {
      if (key !== 'saved') (calls[key] as number) = 0
    }
    // A queue was saved before the restart: the NAS would resume it
    calls.saved = { queue: [job('film-a')], completedJobs: [], failedJobs: [], isPaused: false }
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('starts nothing by default: the saved queue is only read', async () => {
    vi.stubEnv('LEON_BACKGROUND_JOBS', undefined)
    const service = await createService()
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    await settle()

    expect(calls.loadState).toBe(1)
    expect(service.getQueue().map(entry => entry.id)).toEqual(['film-a'])
    expect(calls).toMatchObject({
      mkdir: 0,
      cleanupInProgress: 0,
      syncTranscodedStatus: 0,
      availabilityBackfill: 0,
      saveState: 0,
      watcherStarts: 0,
      conversions: 0,
    })
    expect(vi.getTimerCount()).toBe(0)
    expect((await service.getStats()).isRunning).toBe(false)
  })

  it('starts its work with LEON_BACKGROUND_JOBS « on » (the Docker image)', async () => {
    vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
    const service = await createService()

    // At start-up: clean-up, state, synchronisation, filling of available_at
    expect(calls).toMatchObject({ cleanupInProgress: 1, loadState: 1, syncTranscodedStatus: 1, availabilityBackfill: 1 })
    // Automatic save and 5-minute synchronisation, plus the delayed resume and watcher
    expect(vi.getTimerCount()).toBe(4)

    // The saved queue resumes after 5 s, the folder watch starts after 10 s
    await vi.advanceTimersByTimeAsync(5_000)
    await settle()
    expect((await service.getStats()).isRunning).toBe(true)
    expect(calls.conversions).toBe(1)
    await vi.advanceTimersByTimeAsync(5_000)
    await vi.waitFor(() => expect(calls.watcherStarts).toBe(1))

    // Every 5 minutes: synchronisation and filling again
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await settle()
    expect(calls.syncTranscodedStatus).toBe(2)
    expect(calls.availabilityBackfill).toBe(2)
    expect(calls.saveState).toBeGreaterThan(0)
  })

  it('can be told explicitly, whatever the environment', async () => {
    vi.stubEnv('LEON_BACKGROUND_JOBS', undefined)
    await createService({ backgroundJobs: true })
    expect(calls.cleanupInProgress).toBe(1)

    vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
    await createService({ backgroundJobs: false })
    expect(calls.cleanupInProgress).toBe(1)
  })
})
