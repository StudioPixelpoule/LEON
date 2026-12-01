/**
 * Playback activity tracker: busy right after a media is served, idle after
 * the busy window, idle at startup.
 */

import { describe, it, expect } from 'vitest'
import {
  getPlaybackActivityTracker,
  PLAYBACK_BUSY_WINDOW_MS,
  PlaybackActivityTracker,
} from '@/lib/playback-activity'

function createTracker(): { tracker: PlaybackActivityTracker; advance: (ms: number) => void } {
  let now = 1_000_000
  const tracker = new PlaybackActivityTracker(() => now)
  return { tracker, advance: (ms: number) => { now += ms } }
}

describe('PlaybackActivityTracker', () => {
  it('is idle at startup', () => {
    const { tracker } = createTracker()
    expect(tracker.isBusy()).toBe(false)
  })

  it('is busy right after a media is served', () => {
    const { tracker } = createTracker()
    tracker.markMediaServed()
    expect(tracker.isBusy()).toBe(true)
  })

  it('stays busy until the end of the window', () => {
    const { tracker, advance } = createTracker()
    tracker.markMediaServed()
    advance(PLAYBACK_BUSY_WINDOW_MS - 1)
    expect(tracker.isBusy()).toBe(true)
  })

  it('is idle 3 minutes after the last media served', () => {
    const { tracker, advance } = createTracker()
    tracker.markMediaServed()
    advance(3 * 60 * 1000)
    expect(tracker.isBusy()).toBe(false)
  })

  it('each media served restarts the window', () => {
    const { tracker, advance } = createTracker()
    tracker.markMediaServed()
    advance(PLAYBACK_BUSY_WINDOW_MS - 1)
    tracker.markMediaServed()
    advance(PLAYBACK_BUSY_WINDOW_MS - 1)
    expect(tracker.isBusy()).toBe(true)
  })

  it('shares one tracker per process', () => {
    expect(getPlaybackActivityTracker()).toBe(getPlaybackActivityTracker())
  })
})
