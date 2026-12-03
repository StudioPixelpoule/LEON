/**
 * Completeness of a transcoded directory.
 *
 * One rule, shared by the incomplete-transcode cleanup and the media scanner,
 * so that neither relies on a segment count (with 6-second segments, a finished
 * short video has fewer than ten of them):
 *
 * - the video playlist (video.m3u8, else stream_0.m3u8, else playlist.m3u8)
 *   ends with #EXT-X-ENDLIST and every segment it references is on disk;
 * - every audio playlist present (audio_N.m3u8, new format) passes the same check.
 *
 * Works for both layouts (old: playlist.m3u8 / stream_0.m3u8 + segmentN.ts;
 * new: video.m3u8 + video_segmentN.ts + audio_N.m3u8 + audio_N_segmentN.ts)
 * and for any segment duration. Read-only: it never writes nor deletes.
 */

import { readdir, readFile, stat } from 'fs/promises'
import path from 'path'

/** Video playlist names, in the order they are looked for. */
export const VIDEO_PLAYLIST_CANDIDATES = ['video.m3u8', 'stream_0.m3u8', 'playlist.m3u8'] as const

/** Audio playlists of the new format: audio_0.m3u8, audio_1.m3u8, ... */
const AUDIO_PLAYLIST_PATTERN = /^audio_\d+\.m3u8$/

const END_LIST_TAG = '#EXT-X-ENDLIST'

export interface ParsedMediaPlaylist {
  /** True when the playlist carries #EXT-X-ENDLIST (FFmpeg writes it last). */
  ended: boolean
  /** Segment URIs, in playlist order. */
  segments: string[]
}

export interface CompletenessResult {
  complete: boolean
  /** Why the directory is (in)complete, for the logs. */
  reason: string
}

/**
 * Parse an HLS media playlist: every non-empty line that is not a tag or a
 * comment is a segment URI. Pure.
 */
export function parseMediaPlaylist(content: string): ParsedMediaPlaylist {
  let ended = false
  const segments: string[] = []

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '') continue
    if (line.startsWith('#')) {
      if (line === END_LIST_TAG) ended = true
      continue
    }
    segments.push(line)
  }

  return { ended, segments }
}

/**
 * Check one media playlist of a transcoded directory.
 * @param filesInDir names of the regular files directly in `dir`
 */
async function checkPlaylist(
  dir: string,
  playlistName: string,
  filesInDir: ReadonlySet<string>
): Promise<CompletenessResult> {
  let content: string
  try {
    content = await readFile(path.join(dir, playlistName), 'utf-8')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { complete: false, reason: `${playlistName} unreadable (${message})` }
  }

  const { ended, segments } = parseMediaPlaylist(content)
  if (!ended) {
    return { complete: false, reason: `${playlistName} has no ${END_LIST_TAG}` }
  }
  if (segments.length === 0) {
    return { complete: false, reason: `${playlistName} references no segment` }
  }

  const root = path.resolve(dir)
  for (const uri of segments) {
    // FFmpeg writes bare file names; anything else is resolved and must stay
    // inside the directory (a remote or escaping URI is not a local segment).
    if (!uri.includes('/') && !uri.includes('\\')) {
      if (!filesInDir.has(uri)) {
        return { complete: false, reason: `${playlistName}: segment ${uri} missing` }
      }
      continue
    }

    const resolved = path.resolve(root, uri)
    if (!resolved.startsWith(root + path.sep)) {
      return { complete: false, reason: `${playlistName}: segment ${uri} is outside the directory` }
    }
    try {
      const info = await stat(resolved)
      if (!info.isFile()) {
        return { complete: false, reason: `${playlistName}: segment ${uri} is not a file` }
      }
    } catch {
      return { complete: false, reason: `${playlistName}: segment ${uri} missing` }
    }
  }

  return { complete: true, reason: `${playlistName}: ${segments.length} segments` }
}

/**
 * Tell whether a transcoded directory holds a finished conversion (see the
 * module comment for the rule). Markers (.done, .transcoding) are not looked
 * at: callers decide what they mean.
 */
export async function checkTranscodeCompleteness(dir: string): Promise<CompletenessResult> {
  let files: Set<string>
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    files = new Set(entries.filter(entry => entry.isFile()).map(entry => entry.name))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { complete: false, reason: `directory unreadable (${message})` }
  }

  const videoPlaylist = VIDEO_PLAYLIST_CANDIDATES.find(name => files.has(name))
  if (!videoPlaylist) {
    return { complete: false, reason: 'no video playlist' }
  }

  const playlists = [
    videoPlaylist,
    ...Array.from(files).filter(name => AUDIO_PLAYLIST_PATTERN.test(name)).sort(),
  ]

  const details: string[] = []
  for (const playlist of playlists) {
    const result = await checkPlaylist(dir, playlist, files)
    if (!result.complete) return result
    details.push(result.reason)
  }

  return { complete: true, reason: details.join(', ') }
}
