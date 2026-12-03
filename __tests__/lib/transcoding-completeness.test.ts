/**
 * Completeness of a transcoded directory, and its two users: the
 * "cleanup-incomplete" admin action and the media scanner (.done creation).
 * Every case runs on real directories under the OS temporary folder.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile, unlink } from 'fs/promises'
import { existsSync } from 'fs'
import os from 'os'
import path from 'path'
import {
  checkTranscodeCompleteness,
  parseMediaPlaylist,
} from '@/lib/transcoding/completeness'
import { cleanupIncomplete } from '@/lib/transcoding/cleanup-service'
import { isAlreadyTranscoded } from '@/lib/transcoding/media-scanner'

// ─── Fixtures ────────────────────────────────────────────────────────────────

interface MediaPlaylistSpec {
  segmentDuration: number
  segments: string[]
  ended?: boolean
}

function mediaPlaylist({ segmentDuration, segments, ended = true }: MediaPlaylistSpec): string {
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${segmentDuration}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
  ]
  for (const segment of segments) {
    lines.push(`#EXTINF:${segmentDuration.toFixed(6)},`, segment)
  }
  if (ended) lines.push('#EXT-X-ENDLIST')
  return lines.join('\n') + '\n'
}

function segmentCount(durationSeconds: number, segmentDuration: number): number {
  return Math.ceil(durationSeconds / segmentDuration)
}

interface NewFormatSpec {
  durationSeconds: number
  segmentDuration?: number
  audioTracks?: number
  videoEnded?: boolean
  /** Audio track whose playlist lacks #EXT-X-ENDLIST. */
  unfinishedAudioTrack?: number
}

/** New layout: video.m3u8 + video_segmentN.ts, audio_N.m3u8 + audio_N_segmentN.ts, master playlist.m3u8. */
async function writeNewFormat(dir: string, spec: NewFormatSpec): Promise<void> {
  const { durationSeconds, segmentDuration = 6, audioTracks = 1, videoEnded = true } = spec
  const count = segmentCount(durationSeconds, segmentDuration)
  await mkdir(dir, { recursive: true })

  const videoSegments = Array.from({ length: count }, (_, i) => `video_segment${i}.ts`)
  for (const segment of videoSegments) await writeFile(path.join(dir, segment), 'ts')
  await writeFile(
    path.join(dir, 'video.m3u8'),
    mediaPlaylist({ segmentDuration, segments: videoSegments, ended: videoEnded })
  )

  for (let track = 0; track < audioTracks; track++) {
    const audioSegments = Array.from({ length: count }, (_, i) => `audio_${track}_segment${i}.ts`)
    for (const segment of audioSegments) await writeFile(path.join(dir, segment), 'ts')
    await writeFile(
      path.join(dir, `audio_${track}.m3u8`),
      mediaPlaylist({ segmentDuration, segments: audioSegments, ended: spec.unfinishedAudioTrack !== track })
    )
  }

  await writeFile(
    path.join(dir, 'playlist.m3u8'),
    '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,AUDIO="audio"\nvideo.m3u8\n'
  )
}

/** Old layout: playlist.m3u8 + segmentN.ts, 2-second segments. */
async function writeOldFormat(dir: string, durationSeconds: number, segmentDuration = 2): Promise<void> {
  await mkdir(dir, { recursive: true })
  const segments = Array.from(
    { length: segmentCount(durationSeconds, segmentDuration) },
    (_, i) => `segment${i}.ts`
  )
  for (const segment of segments) await writeFile(path.join(dir, segment), 'ts')
  await writeFile(path.join(dir, 'playlist.m3u8'), mediaPlaylist({ segmentDuration, segments }))
}

/** Older multi-stream layout: master playlist.m3u8 + stream_0.m3u8 + segmentN.ts. */
async function writeStreamFormat(dir: string, durationSeconds: number): Promise<void> {
  await mkdir(dir, { recursive: true })
  const segments = Array.from({ length: segmentCount(durationSeconds, 2) }, (_, i) => `segment${i}.ts`)
  for (const segment of segments) await writeFile(path.join(dir, segment), 'ts')
  await writeFile(path.join(dir, 'stream_0.m3u8'), mediaPlaylist({ segmentDuration: 2, segments }))
  await writeFile(path.join(dir, 'playlist.m3u8'), '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nstream_0.m3u8\n')
}

let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'leon-completeness-'))
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

// ─── parseMediaPlaylist ──────────────────────────────────────────────────────

describe('parseMediaPlaylist', () => {
  it('lists segment URIs and sees #EXT-X-ENDLIST', () => {
    const parsed = parseMediaPlaylist(
      mediaPlaylist({ segmentDuration: 6, segments: ['video_segment0.ts', 'video_segment1.ts'] })
    )
    expect(parsed).toEqual({ ended: true, segments: ['video_segment0.ts', 'video_segment1.ts'] })
  })

  it('reports a playlist FFmpeg is still writing', () => {
    const parsed = parseMediaPlaylist(
      mediaPlaylist({ segmentDuration: 6, segments: ['video_segment0.ts'], ended: false })
    )
    expect(parsed.ended).toBe(false)
  })

  it('handles CRLF line endings and blank lines', () => {
    const parsed = parseMediaPlaylist('#EXTM3U\r\n\r\n#EXTINF:2,\r\nsegment0.ts\r\n#EXT-X-ENDLIST\r\n')
    expect(parsed).toEqual({ ended: true, segments: ['segment0.ts'] })
  })
})

// ─── checkTranscodeCompleteness ──────────────────────────────────────────────

describe('checkTranscodeCompleteness', () => {
  it('accepts a 30-second video in 6-second segments (5 segments)', async () => {
    const dir = path.join(root, 'short')
    await writeNewFormat(dir, { durationSeconds: 30 })
    await expect(checkTranscodeCompleteness(dir)).resolves.toMatchObject({ complete: true })
  })

  it('accepts a feature in 2-second segments, old layout', async () => {
    const dir = path.join(root, 'old')
    await writeOldFormat(dir, 120)
    await expect(checkTranscodeCompleteness(dir)).resolves.toMatchObject({ complete: true })
  })

  it('accepts the stream_0.m3u8 layout', async () => {
    const dir = path.join(root, 'stream')
    await writeStreamFormat(dir, 20)
    await expect(checkTranscodeCompleteness(dir)).resolves.toMatchObject({ complete: true })
  })

  it('accepts a single 2-second segment, old layout', async () => {
    const dir = path.join(root, 'tiny')
    await writeOldFormat(dir, 2)
    await expect(checkTranscodeCompleteness(dir)).resolves.toMatchObject({ complete: true })
  })

  it('prefers video.m3u8 over the master playlist.m3u8', async () => {
    const dir = path.join(root, 'new')
    await writeNewFormat(dir, { durationSeconds: 60, audioTracks: 2 })
    const result = await checkTranscodeCompleteness(dir)
    expect(result.complete).toBe(true)
    expect(result.reason).toContain('video.m3u8')
    expect(result.reason).toContain('audio_1.m3u8')
  })

  it('rejects a video playlist without #EXT-X-ENDLIST', async () => {
    const dir = path.join(root, 'unfinished')
    await writeNewFormat(dir, { durationSeconds: 600, videoEnded: false })
    await expect(checkTranscodeCompleteness(dir)).resolves.toMatchObject({ complete: false })
  })

  it('rejects a referenced segment missing from disk', async () => {
    const dir = path.join(root, 'hole')
    await writeOldFormat(dir, 60, 6)
    await unlink(path.join(dir, 'segment4.ts'))
    const result = await checkTranscodeCompleteness(dir)
    expect(result.complete).toBe(false)
    expect(result.reason).toContain('segment4.ts')
  })

  it('rejects an unfinished audio playlist', async () => {
    const dir = path.join(root, 'audio')
    await writeNewFormat(dir, { durationSeconds: 60, audioTracks: 2, unfinishedAudioTrack: 1 })
    const result = await checkTranscodeCompleteness(dir)
    expect(result.complete).toBe(false)
    expect(result.reason).toContain('audio_1.m3u8')
  })

  it('rejects an audio segment missing from disk', async () => {
    const dir = path.join(root, 'audio-hole')
    await writeNewFormat(dir, { durationSeconds: 30 })
    await unlink(path.join(dir, 'audio_0_segment2.ts'))
    await expect(checkTranscodeCompleteness(dir)).resolves.toMatchObject({ complete: false })
  })

  it('rejects a directory with only a master playlist', async () => {
    const dir = path.join(root, 'master-only')
    await mkdir(dir)
    await writeFile(path.join(dir, 'playlist.m3u8'), '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nvideo.m3u8\n')
    await expect(checkTranscodeCompleteness(dir)).resolves.toMatchObject({ complete: false })
  })

  it('rejects an ended playlist that references no segment', async () => {
    const dir = path.join(root, 'empty-list')
    await mkdir(dir)
    await writeFile(path.join(dir, 'video.m3u8'), '#EXTM3U\n#EXT-X-ENDLIST\n')
    await expect(checkTranscodeCompleteness(dir)).resolves.toMatchObject({ complete: false })
  })

  it('rejects a segment URI that leaves the directory', async () => {
    const dir = path.join(root, 'escape')
    await mkdir(dir)
    await writeFile(path.join(root, 'outside.ts'), 'ts')
    await writeFile(
      path.join(dir, 'video.m3u8'),
      mediaPlaylist({ segmentDuration: 6, segments: ['../outside.ts'] })
    )
    await expect(checkTranscodeCompleteness(dir)).resolves.toMatchObject({ complete: false })
  })

  it('rejects a directory without playlist, or one that does not exist', async () => {
    const dir = path.join(root, 'bare')
    await mkdir(dir)
    await writeFile(path.join(dir, 'video_segment0.ts'), 'ts')
    await expect(checkTranscodeCompleteness(dir)).resolves.toMatchObject({ complete: false })
    await expect(checkTranscodeCompleteness(path.join(root, 'nope'))).resolves.toMatchObject({ complete: false })
  })
})

// ─── cleanupIncomplete ───────────────────────────────────────────────────────

describe('cleanupIncomplete', () => {
  const run = (activeDirs: string[] = []) => {
    const active = new Set(activeDirs.map(dir => path.resolve(dir)))
    return cleanupIncomplete({
      transcodedDir: root,
      isActiveOutputDir: dir => active.has(path.resolve(dir)),
    })
  }

  it('never touches the directory of the conversion in progress', async () => {
    const dir = path.join(root, 'Running Film')
    await writeNewFormat(dir, { durationSeconds: 600, videoEnded: false })
    await writeFile(path.join(dir, '.transcoding'), 'now')

    const result = await run([dir])

    expect(result).toEqual({ cleaned: [], kept: ['Running Film'] })
    expect(existsSync(path.join(dir, '.transcoding'))).toBe(true)
    expect(existsSync(path.join(dir, 'video_segment0.ts'))).toBe(true)
    expect(existsSync(path.join(dir, '.done'))).toBe(false)
  })

  it('protects an active job even before its .transcoding is written', async () => {
    const dir = path.join(root, 'series', 'Show S01E01')
    await mkdir(dir, { recursive: true })

    const result = await run([dir])

    expect(result).toEqual({ cleaned: [], kept: ['series/Show S01E01'] })
    expect(existsSync(dir)).toBe(true)
  })

  it('logs why an active directory is kept', async () => {
    const dir = path.join(root, 'Running Film')
    await mkdir(dir)
    await run([dir])
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('conversion in progress'))
  })

  it('removes an orphan .transcoding directory (crash leftover)', async () => {
    const dir = path.join(root, 'Crashed Film')
    await writeNewFormat(dir, { durationSeconds: 60 })
    await writeFile(path.join(dir, '.transcoding'), 'old')

    const result = await run()

    expect(result).toEqual({ cleaned: ['Crashed Film'], kept: [] })
    expect(existsSync(dir)).toBe(false)
  })

  it.each([
    ['2-second segments, old layout', (dir: string) => writeOldFormat(dir, 90)],
    ['6-second segments, new layout', (dir: string) => writeNewFormat(dir, { durationSeconds: 5400, audioTracks: 2 })],
    ['a 30-second video in 6-second segments', (dir: string) => writeNewFormat(dir, { durationSeconds: 30 })],
    ['a 30-second video in 2-second segments', (dir: string) => writeOldFormat(dir, 30)],
  ])('keeps a complete directory without .done and marks it: %s', async (_label, write) => {
    const dir = path.join(root, 'Finished')
    await write(dir)

    const result = await run()

    expect(result).toEqual({ cleaned: [], kept: ['Finished'] })
    expect(existsSync(path.join(dir, '.done'))).toBe(true)
  })

  it('removes a directory whose video playlist has no #EXT-X-ENDLIST', async () => {
    const dir = path.join(root, 'Unfinished')
    await writeNewFormat(dir, { durationSeconds: 600, videoEnded: false })

    const result = await run()

    expect(result).toEqual({ cleaned: ['Unfinished'], kept: [] })
    expect(existsSync(dir)).toBe(false)
  })

  it('removes a directory with a referenced segment missing', async () => {
    const dir = path.join(root, 'Hole')
    await writeOldFormat(dir, 60)
    await unlink(path.join(dir, 'segment10.ts'))

    const result = await run()

    expect(result).toEqual({ cleaned: ['Hole'], kept: [] })
    expect(existsSync(dir)).toBe(false)
  })

  it('removes a directory with an unfinished audio playlist', async () => {
    const dir = path.join(root, 'Audio')
    await writeNewFormat(dir, { durationSeconds: 120, audioTracks: 2, unfinishedAudioTrack: 0 })

    const result = await run()

    expect(result).toEqual({ cleaned: ['Audio'], kept: [] })
    expect(existsSync(dir)).toBe(false)
  })

  it('keeps a directory with .done without reading it', async () => {
    const dir = path.join(root, 'Done')
    await mkdir(dir)
    await writeFile(path.join(dir, '.done'), 'yes')
    // Unreadable as a playlist: reading it would throw EISDIR.
    await mkdir(path.join(dir, 'video.m3u8'))

    const result = await run()

    expect(result).toEqual({ cleaned: [], kept: ['Done'] })
    expect(existsSync(path.join(dir, 'video.m3u8'))).toBe(true)
  })

  it('applies the same rules to series episodes and skips the series folder itself', async () => {
    const seriesDir = path.join(root, 'series')
    await writeNewFormat(path.join(seriesDir, 'Show S01E01'), { durationSeconds: 30 })
    await writeNewFormat(path.join(seriesDir, 'Show S01E02'), { durationSeconds: 1500, videoEnded: false })
    await writeNewFormat(path.join(seriesDir, 'Show S01E03'), { durationSeconds: 1500, videoEnded: false })
    await writeFile(path.join(seriesDir, 'Show S01E03', '.transcoding'), 'now')
    await mkdir(path.join(seriesDir, 'Show S01E04'))
    await writeFile(path.join(seriesDir, 'Show S01E04', '.transcoding'), 'old')
    await mkdir(path.join(seriesDir, 'Show S01E05'))
    await writeFile(path.join(seriesDir, 'Show S01E05', '.done'), 'yes')

    const result = await run([path.join(seriesDir, 'Show S01E03')])

    expect(result.cleaned.sort()).toEqual(['series/Show S01E02', 'series/Show S01E04'])
    expect(result.kept.sort()).toEqual(['series/Show S01E01', 'series/Show S01E03', 'series/Show S01E05'])
    expect(existsSync(path.join(seriesDir, 'Show S01E01', '.done'))).toBe(true)
    expect(existsSync(path.join(seriesDir, 'Show S01E03'))).toBe(true)
    expect(existsSync(seriesDir)).toBe(true)
  })

  it('asks about activity when each directory is examined', async () => {
    await mkdir(path.join(root, 'A'))
    await mkdir(path.join(root, 'B'))
    const seen: string[] = []

    await cleanupIncomplete({
      transcodedDir: root,
      isActiveOutputDir: dir => {
        seen.push(path.basename(dir))
        return true
      },
    })

    expect(seen.sort()).toEqual(['A', 'B'])
  })

  it('returns empty lists when the transcoded folder does not exist', async () => {
    const result = await cleanupIncomplete({
      transcodedDir: path.join(root, 'missing'),
      isActiveOutputDir: () => false,
    })
    expect(result).toEqual({ cleaned: [], kept: [] })
  })
})

// ─── isAlreadyTranscoded (media scanner) ─────────────────────────────────────

describe('isAlreadyTranscoded', () => {
  it.each([
    ['a 30-second video in 6-second segments', (dir: string) => writeNewFormat(dir, { durationSeconds: 30 })],
    ['a 30-second video in 2-second segments', (dir: string) => writeOldFormat(dir, 30)],
    ['a feature in 6-second segments', (dir: string) => writeNewFormat(dir, { durationSeconds: 7200, audioTracks: 2 })],
    ['the stream_0.m3u8 layout', (dir: string) => writeStreamFormat(dir, 40)],
  ])('marks a complete directory without .done: %s', async (_label, write) => {
    const dir = path.join(root, 'series', 'Episode')
    await write(dir)

    await expect(isAlreadyTranscoded(dir)).resolves.toBe(true)
    expect(existsSync(path.join(dir, '.done'))).toBe(true)
  })

  it.each([
    ['no #EXT-X-ENDLIST', async (dir: string) => writeNewFormat(dir, { durationSeconds: 60, videoEnded: false })],
    ['a missing segment', async (dir: string) => {
      await writeOldFormat(dir, 60)
      await unlink(path.join(dir, 'segment3.ts'))
    }],
    ['an unfinished audio playlist', async (dir: string) =>
      writeNewFormat(dir, { durationSeconds: 60, audioTracks: 2, unfinishedAudioTrack: 1 })],
  ])('reports an incomplete directory as not transcoded: %s', async (_label, write) => {
    const dir = path.join(root, 'Film')
    await write(dir)

    await expect(isAlreadyTranscoded(dir)).resolves.toBe(false)
    expect(existsSync(path.join(dir, '.done'))).toBe(false)
    expect(existsSync(dir)).toBe(true)
  })

  it('reports a directory with .transcoding as not transcoded, without marking it', async () => {
    const dir = path.join(root, 'Film')
    await writeNewFormat(dir, { durationSeconds: 30 })
    await writeFile(path.join(dir, '.transcoding'), 'now')

    await expect(isAlreadyTranscoded(dir)).resolves.toBe(false)
    expect(existsSync(path.join(dir, '.done'))).toBe(false)
  })

  it('trusts .done without reading the directory', async () => {
    const dir = path.join(root, 'Film')
    await mkdir(dir)
    await writeFile(path.join(dir, '.done'), 'yes')
    await expect(isAlreadyTranscoded(dir)).resolves.toBe(true)
  })
})
