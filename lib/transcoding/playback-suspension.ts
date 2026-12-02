/**
 * Suspends the running conversion while somebody is watching.
 *
 * On the NAS, FFmpeg and playback compete for the CPU, the GPU and the disks.
 * While playback is in progress the FFmpeg process is frozen (SIGSTOP), and it
 * is released (SIGCONT) once nobody is watching: it resumes exactly where it
 * was. No new conversion starts while somebody is watching either.
 *
 * This module only decides and signals. It knows nothing about jobs, files or
 * users, and every dependency (playback state, clock, timers, log) can be
 * replaced, so the whole logic is testable without a real process or clock.
 *
 * FFmpeg is launched through `nice` and `ionice`. Both replace themselves with
 * the command they run (exec), so the pid Node holds is FFmpeg's own pid and
 * the signals sent here reach FFmpeg directly.
 */

/** How often the playback state is checked while a conversion is tracked. */
export const PLAYBACK_CHECK_INTERVAL_MS = 2000

/** Minimal view of a child process: what this module actually uses. */
export interface SuspendableProcess {
  kill(signal?: NodeJS.Signals): boolean
  once(event: 'close', listener: () => void): unknown
}

export interface PlaybackSuspensionOptions {
  /** True while somebody is watching. */
  isBusy: () => boolean
  /** Clock, replaceable in tests. */
  now?: () => number
  /** Repeating timer, replaceable in tests. Returns a function that stops it. */
  startTimer?: (callback: () => void, intervalMs: number) => () => void
  /** Wait used while a start is held back, replaceable in tests. */
  sleep?: (ms: number) => Promise<void>
  log?: (message: string) => void
}

interface TrackedProcess {
  process: SuspendableProcess
  /** Clock value when the process was frozen, null while it runs. */
  suspendedSince: number | null
  /** Time spent frozen during earlier suspensions of this process. */
  suspendedTotalMs: number
}

const defaultStartTimer = (callback: () => void, intervalMs: number): (() => void) => {
  const timer = setInterval(callback, intervalMs)
  // Never keeps the server alive on its own.
  timer.unref()
  return () => clearInterval(timer)
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

export class PlaybackSuspensionController {
  private readonly tracked = new Map<string, TrackedProcess>()
  private readonly isBusy: () => boolean
  private readonly now: () => number
  private readonly startTimer: (callback: () => void, intervalMs: number) => () => void
  private readonly sleep: (ms: number) => Promise<void>
  private readonly log: (message: string) => void
  private stopTimer: (() => void) | null = null
  /** Number of conversions currently held back before their start. */
  private heldStarts = 0

  constructor(options: PlaybackSuspensionOptions) {
    this.isBusy = options.isBusy
    this.now = options.now ?? Date.now
    this.startTimer = options.startTimer ?? defaultStartTimer
    this.sleep = options.sleep ?? defaultSleep
    this.log = options.log ?? (message => console.log(message))
  }

  /**
   * Start watching over an FFmpeg process. It is frozen at once if somebody is
   * already watching, and forgotten by itself when it exits.
   */
  track(id: string, process: SuspendableProcess): void {
    const entry: TrackedProcess = { process, suspendedSince: null, suspendedTotalMs: 0 }
    this.tracked.set(id, entry)
    process.once('close', () => {
      // A later process may have been tracked under the same id.
      if (this.tracked.get(id) === entry) this.forget(id)
    })
    if (!this.stopTimer) {
      this.stopTimer = this.startTimer(() => this.check(), PLAYBACK_CHECK_INTERVAL_MS)
    }
    this.check()
  }

  /**
   * One control step: freeze what runs if somebody is watching, release what
   * is frozen if nobody is. Sends a signal only when the state changes.
   */
  check(): void {
    if (this.tracked.size === 0) return
    const busy = this.isBusy()
    let changed = false

    for (const [id, entry] of [...this.tracked]) {
      const frozen = entry.suspendedSince !== null
      if (busy === frozen) continue

      if (!this.signal(entry.process, busy ? 'SIGSTOP' : 'SIGCONT')) {
        // The process is gone: nothing left to suspend or resume.
        this.forget(id)
        continue
      }
      if (busy) {
        entry.suspendedSince = this.now()
      } else {
        this.closeSuspension(entry)
      }
      changed = true
    }

    if (changed) {
      this.log(busy
        ? '[TRANSCODE] Conversion suspended: playback in progress'
        : '[TRANSCODE] Conversion resumed: no playback in progress')
    }
  }

  /**
   * Wait until nobody is watching before a conversion starts.
   * Resolves to false when `shouldContinue` turns false meanwhile (service
   * paused or stopped): the caller must then not start anything.
   */
  async waitForClearance(shouldContinue: () => boolean): Promise<boolean> {
    if (!shouldContinue()) return false
    if (!this.isBusy()) return true

    this.heldStarts++
    this.log('[TRANSCODE] Conversion start held back: playback in progress')
    try {
      for (;;) {
        await this.sleep(PLAYBACK_CHECK_INTERVAL_MS)
        if (!shouldContinue()) return false
        if (!this.isBusy()) {
          this.log('[TRANSCODE] Conversion start released: no playback in progress')
          return true
        }
      }
    } finally {
      this.heldStarts--
    }
  }

  /**
   * Stop watching over a process that is about to be terminated. A frozen
   * process ignores SIGTERM, so it is released first. Returns true when it was
   * frozen.
   */
  release(id: string): boolean {
    const entry = this.tracked.get(id)
    if (!entry) return false
    const wasFrozen = entry.suspendedSince !== null
    if (wasFrozen) this.signal(entry.process, 'SIGCONT')
    this.forget(id)
    return wasFrozen
  }

  /** Release a process if it is frozen, then send it the given signal. */
  terminate(id: string, signal: NodeJS.Signals): void {
    const entry = this.tracked.get(id)
    if (!entry) return
    this.release(id)
    this.signal(entry.process, signal)
  }

  /**
   * Last resort when the server exits: a frozen process would otherwise stay
   * frozen for ever. Processes that are running are left alone.
   */
  terminateSuspended(): void {
    for (const [id, entry] of [...this.tracked]) {
      if (entry.suspendedSince !== null) this.terminate(id, 'SIGTERM')
    }
  }

  /** True while this process is frozen because somebody is watching. */
  isSuspended(id: string): boolean {
    return this.tracked.get(id)?.suspendedSince != null
  }

  /** True while a conversion is frozen, or held back before its start. */
  isHoldingForPlayback(): boolean {
    if (this.heldStarts > 0) return true
    for (const entry of this.tracked.values()) {
      if (entry.suspendedSince !== null) return true
    }
    return false
  }

  /** Total time this process has spent frozen, current suspension included. */
  getSuspendedMs(id: string): number {
    const entry = this.tracked.get(id)
    if (!entry) return 0
    const ongoing = entry.suspendedSince === null ? 0 : this.now() - entry.suspendedSince
    return entry.suspendedTotalMs + Math.max(0, ongoing)
  }

  private closeSuspension(entry: TrackedProcess): void {
    if (entry.suspendedSince === null) return
    entry.suspendedTotalMs += Math.max(0, this.now() - entry.suspendedSince)
    entry.suspendedSince = null
  }

  private forget(id: string): void {
    this.tracked.delete(id)
    if (this.tracked.size === 0 && this.stopTimer) {
      this.stopTimer()
      this.stopTimer = null
    }
  }

  /** False when the signal could not be delivered (process already gone). */
  private signal(process: SuspendableProcess, signal: NodeJS.Signals): boolean {
    try {
      return process.kill(signal)
    } catch {
      return false
    }
  }
}

/**
 * FFmpeg reports an average speed over the wall-clock time since it started,
 * frozen time included. This gives the speed over the time it actually ran, so
 * a long suspension does not inflate the remaining time estimate.
 */
export function speedExcludingSuspension(
  reportedSpeed: number,
  elapsedMs: number,
  suspendedMs: number
): number {
  const activeMs = elapsedMs - suspendedMs
  if (suspendedMs <= 0 || elapsedMs <= 0 || activeMs < 1000) return reportedSpeed
  return reportedSpeed * (elapsedMs / activeMs)
}
