/**
 * Playback side of the activity tracker (lib/server-activity.ts).
 *
 * The media routes record each segment, playlist or stream served here, and
 * the transcoder freezes FFmpeg while somebody watches
 * (lib/transcoding/playback-suspension.ts). `isBusy()` reports playback
 * only: an upload in progress keeps LEON from being updated, it does not
 * pause the conversions. The health probe reads the whole tracker instead.
 *
 * One number in memory: no disk write, no log, no user or media information.
 */

import { ACTIVITY_BUSY_WINDOW_MS, ActivityTracker, getActivityTracker } from './server-activity'

/** Playback is under way when a media was served within this window */
export const PLAYBACK_BUSY_WINDOW_MS = ACTIVITY_BUSY_WINDOW_MS

export class PlaybackActivityTracker {
  constructor(private readonly activity: ActivityTracker = getActivityTracker()) {}

  /** Call when a media segment, playlist or stream is served to a signed-in user */
  markMediaServed(): void {
    this.activity.record('playback')
  }

  /** True when a media was served within PLAYBACK_BUSY_WINDOW_MS. False at startup. */
  isBusy(): boolean {
    return this.activity.isBusy('playback')
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __leonPlaybackActivityTracker: PlaybackActivityTracker | undefined
}

/** One playback tracker per process, over the shared activity tracker */
export function getPlaybackActivityTracker(): PlaybackActivityTracker {
  globalThis.__leonPlaybackActivityTracker ??= new PlaybackActivityTracker()
  return globalThis.__leonPlaybackActivityTracker
}
