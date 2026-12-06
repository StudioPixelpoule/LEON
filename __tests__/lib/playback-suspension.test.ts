/**
 * Suspension of the conversion while somebody is watching.
 * Processes, clock and timers are simulated: no real process is started.
 */

import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'events'
import {
  PLAYBACK_CHECK_INTERVAL_MS,
  PlaybackSuspensionController,
  speedExcludingSuspension,
} from '@/lib/transcoding/playback-suspension'

class FakeProcess extends EventEmitter {
  alive = true
  kill = vi.fn((signal?: NodeJS.Signals) => {
    void signal
    return this.alive
  })

  exit(): void {
    this.alive = false
    this.emit('close')
  }

  signals(): Array<NodeJS.Signals | undefined> {
    return this.kill.mock.calls.map(call => call[0])
  }
}

interface Harness {
  controller: PlaybackSuspensionController
  setBusy: (busy: boolean) => void
  /** Runs one timer tick, as the real interval would. */
  tick: () => void
  advance: (ms: number) => void
  timerRunning: () => boolean
  logs: string[]
  /** Resolves the pending sleep of waitForClearance. */
  wake: () => Promise<void>
  sleeping: () => boolean
}

function createHarness(): Harness {
  let busy = false
  let clock = 1_000_000
  let timerCallback: (() => void) | null = null
  let pendingSleep: (() => void) | null = null
  const logs: string[] = []

  const controller = new PlaybackSuspensionController({
    isBusy: () => busy,
    now: () => clock,
    startTimer: (callback, intervalMs) => {
      expect(intervalMs).toBe(PLAYBACK_CHECK_INTERVAL_MS)
      timerCallback = callback
      return () => { timerCallback = null }
    },
    sleep: () => new Promise<void>(resolve => { pendingSleep = resolve }),
    log: message => logs.push(message),
  })

  return {
    controller,
    setBusy: value => { busy = value },
    tick: () => { timerCallback?.() },
    advance: ms => { clock += ms },
    timerRunning: () => timerCallback !== null,
    logs,
    wake: async () => {
      const resolve = pendingSleep
      pendingSleep = null
      resolve?.()
      // Let the awaiting loop run up to its next sleep.
      await Promise.resolve()
      await Promise.resolve()
    },
    sleeping: () => pendingSleep !== null,
  }
}

describe('PlaybackSuspensionController', () => {
  it('leaves a conversion alone while nobody is watching', () => {
    const h = createHarness()
    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)
    h.tick()
    h.tick()

    expect(ffmpeg.kill).not.toHaveBeenCalled()
    expect(h.controller.isSuspended('job')).toBe(false)
    expect(h.controller.isHoldingForPlayback()).toBe(false)
    expect(h.logs).toEqual([])
  })

  it('freezes the conversion once when somebody starts watching', () => {
    const h = createHarness()
    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)

    h.setBusy(true)
    h.tick()
    h.tick()
    h.tick()

    expect(ffmpeg.signals()).toEqual(['SIGSTOP'])
    expect(h.controller.isSuspended('job')).toBe(true)
    expect(h.controller.isHoldingForPlayback()).toBe(true)
    expect(h.logs).toEqual(['[TRANSCODE] Conversion suspended: playback in progress'])
  })

  it('releases the conversion once when nobody watches any more', () => {
    const h = createHarness()
    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)
    h.setBusy(true)
    h.tick()

    h.setBusy(false)
    h.tick()
    h.tick()
    h.tick()

    expect(ffmpeg.signals()).toEqual(['SIGSTOP', 'SIGCONT'])
    expect(h.controller.isSuspended('job')).toBe(false)
    expect(h.controller.isHoldingForPlayback()).toBe(false)
    expect(h.logs).toEqual([
      '[TRANSCODE] Conversion suspended: playback in progress',
      '[TRANSCODE] Conversion resumed: no playback in progress',
    ])
  })

  it('handles several playbacks in a row with one signal per change', () => {
    const h = createHarness()
    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)

    for (let playback = 0; playback < 3; playback++) {
      h.setBusy(true)
      h.tick()
      h.tick()
      h.setBusy(false)
      h.tick()
      h.tick()
    }

    expect(ffmpeg.signals()).toEqual(['SIGSTOP', 'SIGCONT', 'SIGSTOP', 'SIGCONT', 'SIGSTOP', 'SIGCONT'])
    expect(h.logs).toHaveLength(6)
  })

  it('freezes at once an FFmpeg that starts while somebody is watching', () => {
    const h = createHarness()
    h.setBusy(true)
    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)

    expect(ffmpeg.signals()).toEqual(['SIGSTOP'])
  })

  it('never logs a title or an identity', () => {
    const h = createHarness()
    h.controller.track('Some Movie (2024).mkv', new FakeProcess())
    h.setBusy(true)
    h.tick()
    h.setBusy(false)
    h.tick()

    expect(h.logs).toHaveLength(2)
    expect(h.logs.join(' ')).not.toContain('Some Movie')
  })

  it('only runs its timer while a conversion is tracked', () => {
    const h = createHarness()
    expect(h.timerRunning()).toBe(false)

    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)
    expect(h.timerRunning()).toBe(true)

    ffmpeg.exit()
    expect(h.timerRunning()).toBe(false)
  })

  describe('conversion that ends or fails during the control', () => {
    it('sends nothing to a conversion that has ended', () => {
      const h = createHarness()
      const ffmpeg = new FakeProcess()
      h.controller.track('job', ffmpeg)
      ffmpeg.exit()

      h.setBusy(true)
      h.tick()
      h.controller.check()

      expect(ffmpeg.kill).not.toHaveBeenCalled()
      expect(h.controller.isHoldingForPlayback()).toBe(false)
    })

    it('forgets a conversion that dies while frozen, without resuming it', () => {
      const h = createHarness()
      const ffmpeg = new FakeProcess()
      h.controller.track('job', ffmpeg)
      h.setBusy(true)
      h.tick()

      ffmpeg.exit()
      expect(h.controller.isSuspended('job')).toBe(false)
      expect(h.controller.isHoldingForPlayback()).toBe(false)

      h.setBusy(false)
      h.controller.check()
      expect(ffmpeg.signals()).toEqual(['SIGSTOP'])
      expect(h.logs).toEqual(['[TRANSCODE] Conversion suspended: playback in progress'])
    })

    it('copes with a signal that cannot be delivered', () => {
      const h = createHarness()
      const ffmpeg = new FakeProcess()
      h.controller.track('job', ffmpeg)
      // Exited, but its close event has not been delivered yet.
      ffmpeg.alive = false

      h.setBusy(true)
      h.tick()

      expect(h.controller.isSuspended('job')).toBe(false)
      expect(h.controller.isHoldingForPlayback()).toBe(false)
      expect(h.logs).toEqual([])
      expect(h.timerRunning()).toBe(false)
    })

    it('copes with a signal that throws', () => {
      const h = createHarness()
      const ffmpeg = new FakeProcess()
      ffmpeg.kill.mockImplementation(() => { throw new Error('ESRCH') })
      h.controller.track('job', ffmpeg)
      h.setBusy(true)

      expect(() => h.tick()).not.toThrow()
      expect(h.controller.isSuspended('job')).toBe(false)
    })

    it('keeps a next pass of the same job apart from the pass that ended', () => {
      const h = createHarness()
      const firstPass = new FakeProcess()
      const secondPass = new FakeProcess()
      h.controller.track('job', firstPass)
      h.controller.track('job', secondPass)
      // The first pass closes after the second one has started.
      firstPass.exit()

      h.setBusy(true)
      h.tick()

      expect(firstPass.kill).not.toHaveBeenCalled()
      expect(secondPass.signals()).toEqual(['SIGSTOP'])
    })
  })

  describe('clean stop', () => {
    it('releases a frozen conversion before terminating it (service stop)', () => {
      const h = createHarness()
      const ffmpeg = new FakeProcess()
      h.controller.track('job', ffmpeg)
      h.setBusy(true)
      h.tick()

      h.controller.terminate('job', 'SIGTERM')

      expect(ffmpeg.signals()).toEqual(['SIGSTOP', 'SIGCONT', 'SIGTERM'])
      expect(h.controller.isHoldingForPlayback()).toBe(false)
    })

    it('terminates a running conversion without an extra signal', () => {
      const h = createHarness()
      const ffmpeg = new FakeProcess()
      h.controller.track('job', ffmpeg)

      h.controller.terminate('job', 'SIGTERM')

      expect(ffmpeg.signals()).toEqual(['SIGTERM'])
    })

    it('releases a frozen conversion that is cancelled, and never freezes it again', () => {
      const h = createHarness()
      const ffmpeg = new FakeProcess()
      h.controller.track('job', ffmpeg)
      h.setBusy(true)
      h.tick()

      // What the service does on cancel and manual pause: release, then kill.
      expect(h.controller.release('job')).toBe(true)
      ffmpeg.kill('SIGTERM')
      // Somebody is still watching while FFmpeg shuts down.
      h.tick()
      h.controller.check()

      expect(ffmpeg.signals()).toEqual(['SIGSTOP', 'SIGCONT', 'SIGTERM'])
      expect(h.controller.isSuspended('job')).toBe(false)
      expect(h.timerRunning()).toBe(false)
    })

    it('does not signal a running conversion that is released', () => {
      const h = createHarness()
      const ffmpeg = new FakeProcess()
      h.controller.track('job', ffmpeg)

      expect(h.controller.release('job')).toBe(false)
      expect(h.controller.release('unknown')).toBe(false)
      expect(ffmpeg.kill).not.toHaveBeenCalled()
    })

    it('on server exit, terminates frozen conversions only', () => {
      const h = createHarness()
      const frozen = new FakeProcess()
      h.controller.track('frozen', frozen)
      h.setBusy(true)
      h.tick()
      h.setBusy(false)
      const running = new FakeProcess()
      h.controller.track('running', running)
      // `frozen` was released by the check done when `running` was tracked.
      expect(frozen.signals()).toEqual(['SIGSTOP', 'SIGCONT'])

      h.setBusy(true)
      h.tick()
      running.exit()
      h.controller.terminateSuspended()

      expect(frozen.signals()).toEqual(['SIGSTOP', 'SIGCONT', 'SIGSTOP', 'SIGCONT', 'SIGTERM'])
      expect(running.signals()).toEqual(['SIGSTOP'])
    })
  })

  describe('start of a new conversion', () => {
    it('starts at once when nobody is watching', async () => {
      const h = createHarness()
      await expect(h.controller.waitForClearance(() => true)).resolves.toBe(true)
      expect(h.sleeping()).toBe(false)
      expect(h.logs).toEqual([])
    })

    it('holds the start back while somebody is watching, then lets it go', async () => {
      const h = createHarness()
      h.setBusy(true)
      let started = false
      const waiting = h.controller.waitForClearance(() => true).then(clear => { started = clear })

      await h.wake()
      await h.wake()
      await h.wake()
      expect(started).toBe(false)
      expect(h.sleeping()).toBe(true)
      expect(h.controller.isHoldingForPlayback()).toBe(true)

      h.setBusy(false)
      await h.wake()
      await waiting

      expect(started).toBe(true)
      expect(h.controller.isHoldingForPlayback()).toBe(false)
      expect(h.logs).toEqual([
        '[TRANSCODE] Conversion start held back: playback in progress',
        '[TRANSCODE] Conversion start released: no playback in progress',
      ])
    })

    it('gives up when the service is paused or stopped while waiting', async () => {
      const h = createHarness()
      h.setBusy(true)
      let running = true
      const waiting = h.controller.waitForClearance(() => running)

      await h.wake()
      running = false
      await h.wake()

      await expect(waiting).resolves.toBe(false)
      expect(h.controller.isHoldingForPlayback()).toBe(false)
    })

    it('does not start anything for a service that is not running', async () => {
      const h = createHarness()
      await expect(h.controller.waitForClearance(() => false)).resolves.toBe(false)
    })
  })

  describe('time spent frozen', () => {
    it('adds up the suspensions of a process, the current one included', () => {
      const h = createHarness()
      h.controller.track('job', new FakeProcess())
      expect(h.controller.getSuspendedMs('job')).toBe(0)

      h.setBusy(true)
      h.tick()
      h.advance(60_000)
      expect(h.controller.getSuspendedMs('job')).toBe(60_000)

      h.setBusy(false)
      h.tick()
      h.advance(30_000)
      expect(h.controller.getSuspendedMs('job')).toBe(60_000)

      h.setBusy(true)
      h.tick()
      h.advance(10_000)
      expect(h.controller.getSuspendedMs('job')).toBe(70_000)
      expect(h.controller.getSuspendedMs('unknown')).toBe(0)
    })
  })
})

describe('PlaybackSuspensionController: manual pause', () => {
  it('freezes a running conversion at once and releases it when lifted', () => {
    const h = createHarness()
    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)

    h.controller.setManualHold(true)
    expect(ffmpeg.signals()).toEqual(['SIGSTOP'])
    expect(h.controller.isManuallyHeld()).toBe(true)
    expect(h.controller.isSuspended('job')).toBe(true)
    expect(h.logs).toContain('[TRANSCODE] Conversion frozen: manual pause')

    h.controller.setManualHold(false)
    expect(ffmpeg.signals()).toEqual(['SIGSTOP', 'SIGCONT'])
    expect(h.controller.isSuspended('job')).toBe(false)
  })

  it('is never released by the end of a playback', () => {
    const h = createHarness()
    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)
    h.controller.setManualHold(true)

    h.setBusy(true)
    h.tick()
    h.setBusy(false)
    h.tick()
    h.tick()

    expect(ffmpeg.signals()).toEqual(['SIGSTOP'])
    expect(h.controller.isSuspended('job')).toBe(true)
  })

  it('lifted while somebody is watching: stays frozen until the playback ends', () => {
    const h = createHarness()
    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)
    h.setBusy(true)
    h.tick()
    h.controller.setManualHold(true)
    h.controller.setManualHold(false)
    expect(ffmpeg.signals()).toEqual(['SIGSTOP'])
    expect(h.controller.isHoldingForPlayback()).toBe(true)

    h.setBusy(false)
    h.tick()
    expect(ffmpeg.signals()).toEqual(['SIGSTOP', 'SIGCONT'])
  })

  it('freezes at once an FFmpeg that starts during the pause', () => {
    const h = createHarness()
    h.controller.setManualHold(true)
    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)
    expect(ffmpeg.signals()).toEqual(['SIGSTOP'])
  })

  it('is reported as a manual pause, not as somebody watching', () => {
    const h = createHarness()
    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)
    h.setBusy(true)
    h.tick()
    expect(h.controller.isHoldingForPlayback()).toBe(true)

    h.controller.setManualHold(true)
    expect(h.controller.isHoldingForPlayback()).toBe(false)
  })

  it('counts the time frozen by the manual pause', () => {
    const h = createHarness()
    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)
    h.controller.setManualHold(true)
    h.advance(45_000)
    h.controller.setManualHold(false)
    expect(h.controller.getSuspendedMs('job')).toBe(45_000)
  })

  it('a frozen conversion is released before being terminated', () => {
    const h = createHarness()
    const ffmpeg = new FakeProcess()
    h.controller.track('job', ffmpeg)
    h.controller.setManualHold(true)
    h.controller.terminate('job', 'SIGKILL')
    expect(ffmpeg.signals()).toEqual(['SIGSTOP', 'SIGCONT', 'SIGKILL'])
  })
})

describe('speedExcludingSuspension', () => {
  it('keeps the reported speed when the conversion was never frozen', () => {
    expect(speedExcludingSuspension(1.2, 600_000, 0)).toBe(1.2)
  })

  it('gives the speed over the time FFmpeg actually ran', () => {
    // 10 minutes of film in 20 minutes of wall clock, 10 of them frozen.
    expect(speedExcludingSuspension(0.5, 1_200_000, 600_000)).toBeCloseTo(1)
  })

  it('keeps the reported speed when almost no time was spent running', () => {
    expect(speedExcludingSuspension(0.01, 600_000, 599_900)).toBe(0.01)
    expect(speedExcludingSuspension(0.5, 0, 0)).toBe(0.5)
  })
})
