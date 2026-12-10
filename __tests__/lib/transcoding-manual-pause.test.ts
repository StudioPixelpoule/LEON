/**
 * Service controls (ADMIN-3A): the manual pause freezes the conversion instead
 * of killing it, "start" and "resume" answer without waiting for the queue, and
 * definitive failures are kept apart, counted, dismissed or retried.
 *
 * Everything around the service is simulated: no file, no database, no real
 * FFmpeg. The simulated executor behaves like the real one around the pause:
 * analysis first, then it waits for the end of a manual pause, then it starts
 * an "FFmpeg" process that the test ends when it wants.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'events'
import type { FailedJob, TranscodeJob } from '@/lib/transcoding/types'
import type { TranscodeCallbacks } from '@/lib/transcoding/ffmpeg-executor'

// ─── Simulated FFmpeg process ──────────────────────────────────────────────

class FakeProcess extends EventEmitter {
  pid = 4242
  stopped = false
  closed = false
  private pendingTerm = false
  readonly received: NodeJS.Signals[] = []

  kill = (signal: NodeJS.Signals = 'SIGTERM'): boolean => {
    if (this.closed) return false
    this.received.push(signal)
    if (signal === 'SIGSTOP') this.stopped = true
    else if (signal === 'SIGCONT') {
      this.stopped = false
      if (this.pendingTerm) this.close(null)
    } else if (signal === 'SIGKILL') this.close(null)
    // A stopped process only acts on SIGTERM once it is continued.
    else if (this.stopped) this.pendingTerm = true
    else this.close(null)
    return true
  }

  close(code: number | null): void {
    if (this.closed) return
    this.closed = true
    queueMicrotask(() => this.emit('close', code))
  }
}

interface SimulatedRun {
  job: TranscodeJob
  callbacks: TranscodeCallbacks
  /** Ends the analysis (ffprobe, subtitles) of this run. */
  finishAnalysis: () => void
  /** Set once the "FFmpeg" of this run has started. */
  process: FakeProcess | null
}

interface SavedState {
  queue: string[]
  active: string[]
  isRunning: boolean
  isPaused: boolean
  failedJobs: FailedJob[]
}

const env = vi.hoisted(() => ({
  busy: false,
  runs: [] as unknown[],
  saves: [] as unknown[],
  saveCalls: 0,
  failSaveFromCall: Infinity,
  loaded: null as null | { queue: unknown[]; completedJobs: unknown[]; failedJobs: unknown[]; isPaused: boolean },
  /** What FFmpeg printed last, when a simulated run fails. */
  stderr: '',
}))

const runs = (): SimulatedRun[] => env.runs as SimulatedRun[]
const lastSave = (): SavedState => env.saves[env.saves.length - 1] as SavedState

vi.mock('fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('fs/promises')>()),
  mkdir: async () => undefined,
  rm: async () => undefined,
}))

vi.mock('@/lib/transcoding/state-manager', () => ({
  loadQueueState: async () => env.loaded,
  saveQueueState: async (
    _file: string,
    queue: TranscodeJob[],
    _completed: TranscodeJob[],
    active: Map<string, TranscodeJob>,
    isRunning: boolean,
    isPaused: boolean,
    failedJobs: FailedJob[]
  ) => {
    env.saveCalls++
    if (env.saveCalls >= env.failSaveFromCall) throw new Error('disk full')
    env.saves.push({
      queue: queue.map(j => j.id),
      active: [...active.keys()],
      isRunning,
      isPaused,
      failedJobs: failedJobs.map(entry => ({ ...entry })),
    })
  },
}))

vi.mock('@/lib/transcoding/media-scanner', () => ({
  scanMediaDirectory: async () => [],
  getOutputDir: (filepath: string) => `/transcoded/${filepath.split('/').pop()}`,
  isAlreadyTranscoded: async () => false,
  findCompletedTranscodedDir: async () => null,
  findExistingTranscodedDir: () => null,
}))

vi.mock('@/lib/transcoding/cleanup-service', () => ({
  cleanupInProgress: async () => 0,
  cleanupIncomplete: async () => ({ cleaned: [], kept: [] }),
}))

vi.mock('@/lib/transcoding/db-sync', () => ({
  markAsTranscoded: async () => true,
  syncTranscodedStatus: async () => 0,
}))

vi.mock('@/lib/transcoding/transcoded-lister', () => ({
  listTranscoded: async () => [],
  invalidateTranscodedCache: () => undefined,
}))

vi.mock('@/lib/transcoding/disk-usage', () => ({
  createDiskUsageTracker: () => ({ getDiskUsage: () => '0 B' }),
}))

vi.mock('@/lib/playback-activity', () => ({
  getPlaybackActivityTracker: () => ({ isBusy: () => env.busy }),
}))

vi.mock('@/lib/file-watcher', () => ({
  default: { isActive: () => true, start: async () => undefined },
}))

vi.mock('@/lib/transcoding/ffmpeg-executor', () => ({
  transcodeFile: async (job: TranscodeJob, callbacks: TranscodeCallbacks): Promise<void> => {
    let finishAnalysis: () => void = () => undefined
    const analysis = new Promise<void>(resolve => { finishAnalysis = resolve })
    const run: SimulatedRun = { job, callbacks, finishAnalysis, process: null }
    env.runs.push(run)

    await analysis
    // As the real executor does before every FFmpeg pass.
    await callbacks.waitWhilePaused?.()
    if (callbacks.isAborted?.()) throw new Error('aborted')

    const process = new FakeProcess()
    run.process = process
    callbacks.setActiveProcess(job.id, process as never)
    const { FFmpegExitError } = await import('@/lib/transcoding/errors')
    await new Promise<void>((resolve, reject) => {
      process.once('close', (code: number | null) => {
        if (code === 0) resolve()
        else reject(new FFmpegExitError('Single-pass multi-output', code, env.stderr))
      })
    })
  },
}))

// ─── Helpers ───────────────────────────────────────────────────────────────

type Service = import('@/lib/transcoding/transcoding-service').TranscodingService

/** Lets every pending promise chain run, without moving the clock. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise<void>(resolve => setImmediate(resolve))
  }
}

/** Moves the clock by one playback check (2 s). */
async function playbackCheck(): Promise<void> {
  await vi.advanceTimersByTimeAsync(2000)
  await settle()
}

function job(id: string, extra: Partial<TranscodeJob> = {}): TranscodeJob {
  return {
    id,
    filepath: `/films/${id}.mkv`,
    filename: `${id}.mkv`,
    outputDir: `/transcoded/${id}`,
    status: 'pending',
    progress: 0,
    priority: 0,
    ...extra,
  }
}

async function createService(): Promise<Service> {
  const { TranscodingService } = await import('@/lib/transcoding/transcoding-service')
  // The service as it runs on the NAS, background work included (SÉCURITÉ-TESTS)
  const service = new TranscodingService({ backgroundJobs: true })
  await settle()
  return service
}

/** A service with one job per id in its queue. */
async function serviceWithQueue(...ids: string[]): Promise<Service> {
  const service = await createService()
  for (const id of ids) await service.addToQueue(`/films/${id}.mkv`)
  return service
}

/** Starts the service and brings the first job up to a running FFmpeg. */
async function startAndRun(service: Service): Promise<SimulatedRun> {
  await service.start()
  await settle()
  const run = runs()[runs().length - 1]
  run.finishAnalysis()
  await settle()
  expect(run.process).not.toBeNull()
  return run
}

// ─── Tests ─────────────────────────────────────────────────────────────────

describe('TranscodingService controls (ADMIN-3A)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] })
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    env.busy = false
    env.runs = []
    env.saves = []
    env.saveCalls = 0
    env.failSaveFromCall = Infinity
    env.loaded = null
    env.stderr = ''
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('manual pause by freezing', () => {
    it('pause then resume: the same FFmpeg carries on, nothing is queued again', async () => {
      const service = await serviceWithQueue('film-a')
      const run = await startAndRun(service)

      await service.pause()
      expect(run.process?.received).toEqual(['SIGSTOP'])
      let stats = await service.getStats()
      expect(stats.isPaused).toBe(true)
      expect(stats.pauseReason).toBe('manual')
      expect(stats.suspendedForPlayback).toBe(false)
      expect(stats.activeCount).toBe(1)
      expect(stats.pendingFiles).toBe(0)
      expect(lastSave().isPaused).toBe(true)

      await service.resume()
      expect(run.process?.received).toEqual(['SIGSTOP', 'SIGCONT'])
      stats = await service.getStats()
      expect(stats.isPaused).toBe(false)
      expect(stats.pauseReason).toBeNull()

      run.process?.close(0)
      await settle()
      expect(runs()).toHaveLength(1)
      expect(service.getCompletedJobs().map(j => j.id)).toEqual([run.job.id])
      expect(service.getCompletedJobs()[0].status).toBe('completed')
    })

    it('a playback that starts then ends during the pause leaves the conversion frozen', async () => {
      const service = await serviceWithQueue('film-a')
      const run = await startAndRun(service)
      await service.pause()

      env.busy = true
      await playbackCheck()
      env.busy = false
      await playbackCheck()
      await playbackCheck()

      expect(run.process?.received).toEqual(['SIGSTOP'])
      const stats = await service.getStats()
      expect(stats.pauseReason).toBe('manual')
      expect(stats.suspendedForPlayback).toBe(false)

      await service.resume()
      expect(run.process?.received).toEqual(['SIGSTOP', 'SIGCONT'])
    })

    it('resume during a playback: stays frozen until the playback ends', async () => {
      const service = await serviceWithQueue('film-a')
      const run = await startAndRun(service)

      env.busy = true
      await playbackCheck()
      expect(run.process?.received).toEqual(['SIGSTOP'])

      await service.pause()
      await service.resume()
      expect(run.process?.received).toEqual(['SIGSTOP'])
      let stats = await service.getStats()
      expect(stats.isPaused).toBe(false)
      expect(stats.pauseReason).toBe('playback')
      expect(stats.suspendedForPlayback).toBe(true)

      env.busy = false
      await playbackCheck()
      expect(run.process?.received).toEqual(['SIGSTOP', 'SIGCONT'])
      stats = await service.getStats()
      expect(stats.pauseReason).toBeNull()
    })

    it('paused during the analysis: no FFmpeg starts while the pause lasts', async () => {
      const service = await serviceWithQueue('film-a')
      await service.start()
      await settle()
      const run = runs()[0]

      await service.pause()
      run.finishAnalysis()
      await settle()
      await vi.advanceTimersByTimeAsync(60_000)
      await settle()
      expect(run.process).toBeNull()

      await service.resume()
      await settle()
      expect(run.process).not.toBeNull()
      expect(run.process?.received).toEqual([])
      expect(runs()).toHaveLength(1)
    })

    it('no new conversion starts during the pause', async () => {
      const service = await serviceWithQueue('film-a', 'film-b')
      const first = await startAndRun(service)

      await service.pause()
      // The pause landed just as FFmpeg was finishing.
      first.process?.close(0)
      await settle()
      await vi.advanceTimersByTimeAsync(60_000)
      await settle()

      expect(runs()).toHaveLength(1)
      let stats = await service.getStats()
      expect(stats.pendingFiles).toBe(1)
      expect(stats.activeCount).toBe(0)
      expect(stats.pauseReason).toBe('manual')

      await service.resume()
      await settle()
      expect(runs()).toHaveLength(2)
      expect(runs()[1].job.filename).toBe('film-b.mkv')
      stats = await service.getStats()
      expect(stats.activeCount).toBe(1)
    })

    it('stop on a frozen conversion: released, then killed, job back in the queue', async () => {
      const service = await serviceWithQueue('film-a')
      const run = await startAndRun(service)
      await service.pause()

      await service.stop()
      await settle()

      expect(run.process?.received).toEqual(['SIGSTOP', 'SIGCONT', 'SIGKILL'])
      const stats = await service.getStats()
      expect(stats.isRunning).toBe(false)
      expect(stats.isPaused).toBe(false)
      expect(stats.activeCount).toBe(0)
      expect(stats.pendingFiles).toBe(1)
      expect(stats.failedFiles).toBe(0)
      expect(runs()).toHaveLength(1)
    })

    it('stop while paused during the analysis: the job never starts FFmpeg', async () => {
      const service = await serviceWithQueue('film-a')
      await service.start()
      await settle()
      const run = runs()[0]
      await service.pause()
      run.finishAnalysis()
      await settle()

      await service.stop()
      await settle()
      expect(run.process).toBeNull()
      expect((await service.getStats()).pendingFiles).toBe(1)
    })

    it('cancel of a frozen conversion releases it before terminating it', async () => {
      const service = await serviceWithQueue('film-a')
      const run = await startAndRun(service)
      await service.pause()

      await service.cancelJob(run.job.id)
      await settle()
      expect(run.process?.received).toEqual(['SIGSTOP', 'SIGCONT', 'SIGTERM'])
      expect(run.process?.closed).toBe(true)
    })

    it('after a restart while paused: stays paused, then restarts the job on resume', async () => {
      env.loaded = { queue: [job('film-a')], completedJobs: [], failedJobs: [], isPaused: true }
      const service = await createService()
      await vi.advanceTimersByTimeAsync(15_000)
      await settle()

      expect(runs()).toHaveLength(0)
      const stats = await service.getStats()
      expect(stats.isPaused).toBe(true)
      expect(stats.pauseReason).toBe('manual')

      await service.resume()
      await settle()
      expect(runs()).toHaveLength(1)
      expect(runs()[0].job.id).toBe('film-a')
    })
  })

  describe('immediate answer', () => {
    it('start answers while the first job is still being converted', async () => {
      const service = await serviceWithQueue('film-a', 'film-b')
      let answered = false
      void service.start().then(() => { answered = true })
      await settle()

      expect(answered).toBe(true)
      expect(runs()).toHaveLength(1)
      expect(runs()[0].process).toBeNull()
    })

    it('resume answers without waiting for the queue', async () => {
      const service = await serviceWithQueue('film-a', 'film-b')
      const run = await startAndRun(service)
      await service.pause()

      let answered = false
      void service.resume().then(() => { answered = true })
      await settle()
      expect(answered).toBe(true)
      expect(run.process?.closed).toBe(false)
    })

    it('an error in the background queue is logged, never left unhandled', async () => {
      const service = await serviceWithQueue('film-a')
      // The save made by start() succeeds, the one made when the job starts fails.
      env.failSaveFromCall = env.saveCalls + 2
      await service.start()
      await settle()

      expect(console.error).toHaveBeenCalledWith('[TRANSCODE] Queue processing failed:', expect.any(Error))
    })

    it('a second start or resume never runs two conversions at once', async () => {
      const service = await serviceWithQueue('film-a', 'film-b')
      const run = await startAndRun(service)
      await service.pause()
      await service.resume()
      await service.start()
      await service.pause()
      await service.start()
      await settle()

      expect(runs()).toHaveLength(1)
      run.process?.close(0)
      await settle()
      expect(runs()).toHaveLength(2)
      expect((await service.getStats()).activeCount).toBe(1)
    })

    it('pause and resume while a start is held back by a playback: still one conversion', async () => {
      const service = await serviceWithQueue('film-a', 'film-b')
      env.busy = true
      await service.start()
      await settle()
      expect(runs()).toHaveLength(0)

      await service.pause()
      await service.resume()
      await settle()
      env.busy = false
      await playbackCheck()
      await playbackCheck()

      expect(runs()).toHaveLength(1)
      expect((await service.getStats()).activeCount).toBe(1)
    })
  })

  describe('definitive failures', () => {
    const entry = (id: string, name = id): FailedJob => ({
      id,
      filepath: `/films/${name}.mkv`,
      filename: `${name}.mkv`,
      title: name,
      failedAt: '2026-12-06T10:00:00.000Z',
      reason: 'Invalid data found when processing input',
    })
    const done = (id: string) => job(id, { status: 'completed', progress: 100 })

    /** Fails the latest run (analysis, then FFmpeg exits with code 1). */
    async function failLatestRun(): Promise<void> {
      const run = runs()[runs().length - 1]
      run.finishAnalysis()
      await settle()
      run.process?.close(1)
      await settle()
    }

    it('a job that fails for good enters the list, counts and is saved', async () => {
      env.stderr = 'frame= 120 fps=30\n\n[matroska] EBML header parsing failed\nsrc.mkv: Invalid data found when processing input\nConversion failed!\n'
      const service = await serviceWithQueue('Film.Name.2025')
      await service.start()
      await settle()
      // Three attempts before giving up.
      await failLatestRun()
      await failLatestRun()
      expect((await service.getStats()).failedFiles).toBe(0)
      await failLatestRun()

      expect(runs()).toHaveLength(3)
      const stats = await service.getStats()
      expect(stats.failedFiles).toBe(1)
      const [failure] = service.getFailedJobs()
      expect(failure).toMatchObject({
        filepath: '/films/Film.Name.2025.mkv',
        filename: 'Film.Name.2025.mkv',
        title: 'Film.Name.2025',
        reason: '[matroska] EBML header parsing failed\nsrc.mkv: Invalid data found when processing input\nConversion failed!',
      })
      expect(Date.parse(failure.failedAt)).not.toBeNaN()
      expect(lastSave().failedJobs).toEqual([failure])
      // Not a finished job.
      expect(service.getCompletedJobs()).toEqual([])
    })

    it('survives a restart through the state file', async () => {
      env.stderr = 'Conversion failed!'
      const first = await serviceWithQueue('film-a')
      await first.start()
      await settle()
      await failLatestRun()
      await failLatestRun()
      await failLatestRun()
      const saved = lastSave().failedJobs
      expect(saved).toHaveLength(1)

      env.loaded = { queue: [], completedJobs: [], failedJobs: saved, isPaused: false }
      const restarted = await createService()
      expect((await restarted.getStats()).failedFiles).toBe(1)
      expect(restarted.getFailedJobs()).toEqual(saved)
    })

    it('a later success of the same file takes it off the list', async () => {
      env.loaded = { queue: [job('film-a')], completedJobs: [], failedJobs: [entry('old', 'film-a'), entry('other')], isPaused: false }
      const service = await createService()
      expect((await service.getStats()).failedFiles).toBe(2)

      const run = await startAndRun(service)
      run.process?.close(0)
      await settle()

      expect(service.getFailedJobs().map(f => f.id)).toEqual(['other'])
      expect((await service.getStats()).failedFiles).toBe(1)
      expect(lastSave().failedJobs.map(f => f.id)).toEqual(['other'])
    })

    it('a failed file can still be queued by an add, as before', async () => {
      env.loaded = { queue: [], completedJobs: [], failedJobs: [entry('f1', 'film-a')], isPaused: false }
      const service = await createService()

      const queued = await service.addToQueue('/films/film-a.mkv')
      expect(queued).not.toBeNull()
      expect(service.getQueue().map(j => j.filepath)).toEqual(['/films/film-a.mkv'])
      // Queuing it again does not clear the failure: only a success, dismiss or retry does.
      expect((await service.getStats()).failedFiles).toBe(1)
    })

    it('dismisses one failure, then all the others, and nothing else', async () => {
      env.loaded = {
        queue: [job('queued')],
        completedJobs: [done('ok')],
        failedJobs: [entry('f1'), entry('f2'), entry('f3')],
        isPaused: true,
      }
      const service = await createService()
      expect((await service.getStats()).failedFiles).toBe(3)

      expect(await service.dismissFailed('f2')).toBe(1)
      expect((await service.getStats()).failedFiles).toBe(2)
      expect(service.getFailedJobs().map(f => f.id)).toEqual(['f1', 'f3'])

      expect(await service.dismissFailed()).toBe(2)
      expect((await service.getStats()).failedFiles).toBe(0)
      expect(service.getCompletedJobs().map(j => j.id)).toEqual(['ok'])
      expect(service.getQueue().map(j => j.id)).toEqual(['queued'])
      expect(lastSave().failedJobs).toEqual([])
    })

    it('an unknown id dismisses nothing and saves nothing', async () => {
      env.loaded = { queue: [], completedJobs: [], failedJobs: [entry('f1')], isPaused: true }
      const service = await createService()
      const savesBefore = env.saves.length

      expect(await service.dismissFailed('unknown')).toBe(0)
      expect(env.saves.length).toBe(savesBefore)
      expect((await service.getStats()).failedFiles).toBe(1)
    })

    it('retry queues the file again through the usual add and takes it off the list', async () => {
      env.loaded = { queue: [job('queued')], completedJobs: [], failedJobs: [entry('f1', 'film-x'), entry('f2')], isPaused: true }
      const service = await createService()

      const result = await service.retryFailed('f1')
      expect(result.found).toBe(true)
      expect(result.job?.filepath).toBe('/films/film-x.mkv')
      expect(service.getQueue().map(j => j.filepath)).toEqual(['/films/queued.mkv', '/films/film-x.mkv'])
      expect(service.getFailedJobs().map(f => f.id)).toEqual(['f2'])
      expect(lastSave().failedJobs.map(f => f.id)).toEqual(['f2'])
      // Paused: nothing starts.
      expect(runs()).toHaveLength(0)

      expect(await service.retryFailed('unknown')).toEqual({ found: false, job: null })
    })

    it('a retried file that fails again goes back on the list', async () => {
      env.loaded = { queue: [], completedJobs: [], failedJobs: [entry('f1', 'film-x')], isPaused: false }
      env.stderr = 'still broken'
      const service = await createService()
      await service.retryFailed('f1')
      expect((await service.getStats()).failedFiles).toBe(0)

      await service.start()
      await settle()
      await failLatestRun()
      await failLatestRun()
      await failLatestRun()
      const failures = service.getFailedJobs()
      expect(failures).toHaveLength(1)
      expect(failures[0]).toMatchObject({ filepath: '/films/film-x.mkv', reason: 'still broken' })
    })
  })
})
