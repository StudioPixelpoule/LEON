/**
 * Where the player's duration comes from.
 *
 * - HLS.js playback (pre-transcoded files): the media playlist. A finished
 *   playlist (#EXT-X-ENDLIST) carries its total duration, no request to the
 *   server is needed. An incomplete transcode is served truncated and ended,
 *   so its duration is the part that can really be played.
 * - Direct playback (/api/stream) and native HLS (Safari): the video element,
 *   once it has read the metadata.
 *
 * 0 means "not known yet" everywhere in the player.
 */

export const UNKNOWN_DURATION = 0

export type DurationSource = 'playlist' | 'element'

export interface DurationReport {
  from: DurationSource
  /** Seconds. Anything that is not a positive finite number means unknown. */
  seconds: number
}

/** The two fields of an HLS.js LevelDetails that give a playlist its duration. */
export interface PlaylistDetails {
  live: boolean
  totalduration: number
}

function toKnownDuration(seconds: number): number {
  return typeof seconds === 'number' && isFinite(seconds) && seconds > 0 ? seconds : UNKNOWN_DURATION
}

/**
 * Total duration of a media playlist loaded by HLS.js (LEVEL_LOADED,
 * `data.details`). A playlist that is still growing has no total duration.
 */
export function playlistDuration(details: PlaylistDetails): number {
  if (details.live) return UNKNOWN_DURATION
  return toKnownDuration(details.totalduration)
}

/** Duration read on a video element: NaN before metadata, Infinity for a stream. */
export function mediaElementDuration(seconds: number): number {
  return toKnownDuration(seconds)
}

/**
 * The duration to keep after a new report.
 * The playlist is the reference: a valid playlist duration always wins.
 * The video element only fills in while nothing is known, which is the
 * normal case for direct playback and native HLS.
 * An unusable report never erases a known duration.
 */
export function nextDuration(current: number, report: DurationReport): number {
  const reported = toKnownDuration(report.seconds)
  if (reported === UNKNOWN_DURATION) return current
  if (report.from === 'playlist') return reported
  return current > 0 ? current : reported
}
