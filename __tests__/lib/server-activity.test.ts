/**
 * Activity tracker (MISE-À-JOUR-1): busy after a playback or an upload event,
 * idle 3 minutes after the last one, idle at startup. A simulated clock.
 */

import { describe, it, expect } from 'vitest'
import { ACTIVITY_BUSY_WINDOW_MS, ActivityTracker, getActivityTracker } from '@/lib/server-activity'

const THREE_MINUTES = 3 * 60 * 1000

function createTracker(): { tracker: ActivityTracker; advance: (ms: number) => void } {
  let now = 1_000_000
  const tracker = new ActivityTracker(() => now)
  return { tracker, advance: (ms: number) => { now += ms } }
}

describe('ActivityTracker', () => {
  it('uses a 3 minute window, as for playback', () => {
    expect(ACTIVITY_BUSY_WINDOW_MS).toBe(THREE_MINUTES)
  })

  it('is idle at startup, for every source', () => {
    const { tracker } = createTracker()
    expect(tracker.isBusy()).toBe(false)
    expect(tracker.isBusy('playback')).toBe(false)
    expect(tracker.isBusy('upload')).toBe(false)
  })

  it('is busy right after an upload chunk', () => {
    const { tracker } = createTracker()
    tracker.record('upload')
    expect(tracker.isBusy()).toBe(true)
    expect(tracker.isBusy('upload')).toBe(true)
  })

  it('an upload is not a playback', () => {
    const { tracker } = createTracker()
    tracker.record('upload')
    expect(tracker.isBusy('playback')).toBe(false)
  })

  it('stays busy until the end of the window, then is idle 3 minutes after the last chunk', () => {
    const { tracker, advance } = createTracker()
    tracker.record('upload')
    advance(THREE_MINUTES - 1)
    expect(tracker.isBusy()).toBe(true)
    advance(1)
    expect(tracker.isBusy()).toBe(false)
  })

  it('each chunk restarts the window', () => {
    const { tracker, advance } = createTracker()
    tracker.record('upload')
    advance(THREE_MINUTES - 1)
    tracker.record('upload')
    advance(THREE_MINUTES - 1)
    expect(tracker.isBusy()).toBe(true)
  })

  it('combines playback and upload: busy while either is recent', () => {
    const { tracker, advance } = createTracker()
    tracker.record('playback')
    advance(2 * 60 * 1000)
    tracker.record('upload')

    // 3 minutes after the playback, 1 minute after the upload
    advance(60 * 1000)
    expect(tracker.isBusy('playback')).toBe(false)
    expect(tracker.isBusy('upload')).toBe(true)
    expect(tracker.isBusy()).toBe(true)

    // 3 minutes after the upload: idle
    advance(2 * 60 * 1000)
    expect(tracker.isBusy()).toBe(false)
  })

  it('combines upload then playback the same way', () => {
    const { tracker, advance } = createTracker()
    tracker.record('upload')
    advance(2 * 60 * 1000)
    tracker.record('playback')
    advance(60 * 1000)
    expect(tracker.isBusy('upload')).toBe(false)
    expect(tracker.isBusy()).toBe(true)
    advance(2 * 60 * 1000)
    expect(tracker.isBusy()).toBe(false)
  })

  it('shares one tracker per process', () => {
    expect(getActivityTracker()).toBe(getActivityTracker())
  })
})
