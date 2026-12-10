/**
 * Playback activity tracker: busy right after a media is served, idle after
 * the busy window, idle at startup. It is the playback side of the shared
 * activity tracker: an upload makes LEON busy for the updates, not for the
 * transcoder.
 */

import { describe, it, expect } from 'vitest'
import {
  getPlaybackActivityTracker,
  PLAYBACK_BUSY_WINDOW_MS,
  PlaybackActivityTracker,
} from '@/lib/playback-activity'
import { ActivityTracker, getActivityTracker } from '@/lib/server-activity'

function createTracker(): { tracker: PlaybackActivityTracker; activity: ActivityTracker; advance: (ms: number) => void } {
  let now = 1_000_000
  const activity = new ActivityTracker(() => now)
  const tracker = new PlaybackActivityTracker(activity)
  return { tracker, activity, advance: (ms: number) => { now += ms } }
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

  it('records into the activity tracker: the health probe sees playback', () => {
    const { tracker, activity } = createTracker()
    tracker.markMediaServed()
    expect(activity.isBusy()).toBe(true)
  })

  it('ignores uploads: the transcoder keeps running during an upload', () => {
    const { tracker, activity } = createTracker()
    activity.record('upload')
    expect(tracker.isBusy()).toBe(false)
  })

  it('shares one tracker per process, over the shared activity tracker', () => {
    expect(getPlaybackActivityTracker()).toBe(getPlaybackActivityTracker())
    getPlaybackActivityTracker().markMediaServed()
    expect(getActivityTracker().isBusy('playback')).toBe(true)
  })
})
