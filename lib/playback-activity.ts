/**
 * In-memory playback activity tracker.
 *
 * Records the instant the last media segment or stream was served, so the
 * health probe can tell whether somebody is watching. Watchtower asks before
 * updating the container (see scripts/pre-update.sh) and postpones the update
 * while LEON is busy.
 *
 * One number in memory: no disk write, no log, no user or media information.
 * Transcoding does not count as activity (see DECISIONS.md).
 */

/** LEON is busy when a media was served within this window. */
export const PLAYBACK_BUSY_WINDOW_MS = 3 * 60 * 1000

export class PlaybackActivityTracker {
  private lastServedAt: number | null = null

  constructor(private readonly now: () => number = Date.now) {}

  /** Call when a media segment, playlist or stream is served to a signed-in user. */
  markMediaServed(): void {
    this.lastServedAt = this.now()
  }

  /** True when a media was served within PLAYBACK_BUSY_WINDOW_MS. False at startup. */
  isBusy(): boolean {
    if (this.lastServedAt === null) return false
    return this.now() - this.lastServedAt < PLAYBACK_BUSY_WINDOW_MS
  }
}

declare global {
  var __leonPlaybackActivityTracker: PlaybackActivityTracker | undefined
}

/** One tracker per process, shared by every route bundle. */
export function getPlaybackActivityTracker(): PlaybackActivityTracker {
  if (!globalThis.__leonPlaybackActivityTracker) {
    globalThis.__leonPlaybackActivityTracker = new PlaybackActivityTracker()
  }
  return globalThis.__leonPlaybackActivityTracker
}
