/**
 * In-memory activity tracker: is somebody using LEON right now?
 *
 * Three sources of activity, each remembered as the instant of its last event:
 * - playback: a media segment, playlist or stream served to a signed-in user;
 * - upload: an upload opened (or resumed), a chunk received, an upload
 *   completed (MISE-À-JOUR-1);
 * - email: the Friday digest leaving, one event per email (COURRIELS-2b).
 *
 * The public health probe (/api/health) reports LEON as busy while any
 * source was active within ACTIVITY_BUSY_WINDOW_MS. Watchtower asks before
 * updating the container (scripts/pre-update.sh) and postpones the update
 * while LEON is busy: a restart would cut the viewer, the upload or the digest.
 *
 * Only playback suspends the transcoder (lib/transcoding/playback-suspension.ts
 * reads the playback source alone). Transcoding is never activity: a cut
 * conversion only loses its time (see DECISIONS.md).
 *
 * One number per source in memory: no disk write, no log, nothing about who
 * is active nor on which media or file.
 */

/** A source is active for this long after its last event: 3 minutes */
export const ACTIVITY_BUSY_WINDOW_MS = 3 * 60 * 1000

export type ActivitySource = 'playback' | 'upload' | 'email'

export class ActivityTracker {
  private readonly lastActivityAt: Record<ActivitySource, number | null> = {
    playback: null,
    upload: null,
    email: null,
  }

  constructor(private readonly now: () => number = Date.now) {}

  /** Call on each event of `source`: restarts its busy window */
  record(source: ActivitySource): void {
    this.lastActivityAt[source] = this.now()
  }

  /**
   * True when `source` (or, without one, any source) had an event within
   * ACTIVITY_BUSY_WINDOW_MS. False at startup.
   */
  isBusy(source?: ActivitySource): boolean {
    if (source) return this.isRecent(this.lastActivityAt[source])
    return Object.values(this.lastActivityAt).some((at) => this.isRecent(at))
  }

  private isRecent(at: number | null): boolean {
    return at !== null && this.now() - at < ACTIVITY_BUSY_WINDOW_MS
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __leonActivityTracker: ActivityTracker | undefined
}

/** One tracker per process, shared by every route bundle */
export function getActivityTracker(): ActivityTracker {
  globalThis.__leonActivityTracker ??= new ActivityTracker()
  return globalThis.__leonActivityTracker
}
