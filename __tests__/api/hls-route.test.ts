/**
 * HLS route (GET): serving pre-transcoded playlists and segments.
 *
 * Runs against a temporary transcoded directory filled with fake segments.
 * Every disk call made by the route goes through counting wrappers, so the
 * tests can assert how much work one segment request costs.
 */

import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { NextRequest } from 'next/server'

const env = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('fs')
  const { tmpdir } = await import('os')
  const { join } = await import('path')
  const root = mkdtempSync(join(tmpdir(), 'leon-hls-test-'))
  const transcodedDir = join(root, 'transcoded')
  const mediaDir = join(root, 'media')
  // Read at import time by lib/path-validator.ts (allowed roots)
  process.env.MEDIA_ROOT = mediaDir
  process.env.TRANSCODED_DIR = transcodedDir
  return {
    root,
    transcodedDir,
    mediaDir,
    signedIn: true,
    /** Names of the disk calls made since the last reset, in order. */
    diskCalls: [] as string[],
    /** File handles opened and not yet closed. */
    openHandles: 0,
    /** When set, the next attempts to open a file fail with this system error code. */
    openErrorCode: null as string | null,
  }
})

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>()
  const existsSync: typeof actual.existsSync = (target) => {
    env.diskCalls.push('existsSync')
    return actual.existsSync(target)
  }
  return { ...actual, default: { ...actual, existsSync }, existsSync }
})

vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>()
  type FileHandle = Awaited<ReturnType<typeof actual.open>>

  const countHandle = (handle: FileHandle): FileHandle =>
    new Proxy(handle, {
      get(target, property) {
        const value: unknown = Reflect.get(target, property, target)
        if (typeof value !== 'function') return value
        return (...args: unknown[]) => {
          if (property === 'stat' || property === 'read' || property === 'close') {
            env.diskCalls.push(`handle.${property}`)
          }
          if (property === 'close') env.openHandles--
          return Reflect.apply(value, target, args) as unknown
        }
      },
    })

  const stat = ((...args: Parameters<typeof actual.stat>) => {
    env.diskCalls.push('stat')
    return actual.stat(...args)
  }) as typeof actual.stat
  const readFile = ((...args: Parameters<typeof actual.readFile>) => {
    env.diskCalls.push('readFile')
    return actual.readFile(...args)
  }) as typeof actual.readFile
  const open = (async (...args: Parameters<typeof actual.open>) => {
    env.diskCalls.push('open')
    if (env.openErrorCode) {
      throw Object.assign(new Error(`${env.openErrorCode}: simulated failure`), { code: env.openErrorCode })
    }
    const handle = await actual.open(...args)
    env.openHandles++
    return countHandle(handle)
  }) as typeof actual.open

  return { ...actual, default: { ...actual, stat, readFile, open }, stat, readFile, open }
})

// The real module starts the transcoding service; the route only needs the directory.
vi.mock('@/lib/transcoding-service', () => ({ TRANSCODED_DIR: env.transcodedDir }))

vi.mock('@/lib/api-auth', () => ({
  requireAuth: async () => (
    env.signedIn
      ? { user: { id: 'user-a', email: 'user-a@example.test' }, error: null }
      : { user: null, error: 'Non authentifié', status: 401 }
  ),
  requireAdmin: async () => ({ user: null, error: 'Non authentifié', status: 401 }),
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

import { mkdirSync, writeFileSync, rmSync, unlinkSync, renameSync, readdirSync } from 'fs'
import path from 'path'
import * as hlsRoute from '@/app/api/hls/route'
import { resetPreTranscodedCaches } from '@/lib/hls/pre-transcoded'

const { GET } = hlsRoute

const MOVIE_PATH = path.join(env.mediaDir, 'films', 'Big Movie (2020).mkv')
const MOVIE_DIR = path.join(env.transcodedDir, 'Big Movie (2020)')
const EPISODE_PATH = path.join(env.mediaDir, 'series', 'Show', 'Show S01E02.mkv')
const EPISODE_DIR = path.join(env.transcodedDir, 'series', 'Show S01E02')
const SECRET_PATH = path.join(env.transcodedDir, 'secret.ts')

/** Larger than one read chunk, so the stream is delivered in several pieces. */
const VIDEO_SEGMENT_0 = Buffer.alloc(700_000, 7)
const VIDEO_SEGMENT_1 = Buffer.from('video-segment-1')
const EPISODE_SEGMENT_0 = Buffer.from('episode-segment-0')

const MASTER_PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-VERSION:3',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Français",LANGUAGE="fr",DEFAULT=YES,AUTOSELECT=YES,URI="audio_0.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,URI="audio_1.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=5000000,CODECS="avc1.640028,mp4a.40.2",AUDIO="audio"',
  'video.m3u8',
  '',
].join('\n')

const variantPlaylist = (prefix: string, count: number): string => [
  '#EXTM3U',
  '#EXT-X-VERSION:3',
  '#EXT-X-TARGETDURATION:2',
  '#EXT-X-MEDIA-SEQUENCE:0',
  '#EXT-X-PLAYLIST-TYPE:VOD',
  ...Array.from({ length: count }, (_, index) => ['#EXTINF:2.000000,', `${prefix}${index}.ts`]).flat(),
  '#EXT-X-ENDLIST',
  '',
].join('\n')

function writeFixtures(): void {
  rmSync(env.root, { recursive: true, force: true })
  mkdirSync(path.dirname(MOVIE_PATH), { recursive: true })
  mkdirSync(path.dirname(EPISODE_PATH), { recursive: true })
  mkdirSync(MOVIE_DIR, { recursive: true })
  mkdirSync(EPISODE_DIR, { recursive: true })
  // The source files exist on the NAS but must never be read during playback
  writeFileSync(MOVIE_PATH, 'source movie')
  writeFileSync(EPISODE_PATH, 'source episode')

  writeFileSync(path.join(MOVIE_DIR, '.done'), 'done')
  writeFileSync(path.join(MOVIE_DIR, 'playlist.m3u8'), MASTER_PLAYLIST)
  writeFileSync(path.join(MOVIE_DIR, 'video.m3u8'), variantPlaylist('video_segment', 3))
  writeFileSync(path.join(MOVIE_DIR, 'audio_0.m3u8'), variantPlaylist('audio_0_segment', 2))
  writeFileSync(path.join(MOVIE_DIR, 'video_segment0.ts'), VIDEO_SEGMENT_0)
  writeFileSync(path.join(MOVIE_DIR, 'video_segment1.ts'), VIDEO_SEGMENT_1)
  writeFileSync(path.join(MOVIE_DIR, 'video_segment2.ts'), 'video-segment-2')
  writeFileSync(path.join(MOVIE_DIR, 'audio_0_segment0.ts'), 'audio-segment-0')
  writeFileSync(path.join(MOVIE_DIR, 'audio_0_segment1.ts'), 'audio-segment-1')
  writeFileSync(path.join(MOVIE_DIR, 'notes.txt'), 'not a segment')

  writeFileSync(path.join(EPISODE_DIR, '.done'), 'done')
  writeFileSync(path.join(EPISODE_DIR, 'playlist.m3u8'), MASTER_PLAYLIST)
  writeFileSync(path.join(EPISODE_DIR, 'video.m3u8'), variantPlaylist('video_segment', 1))
  writeFileSync(path.join(EPISODE_DIR, 'video_segment0.ts'), EPISODE_SEGMENT_0)

  // A file outside any media folder: the target of path traversal attempts
  writeFileSync(SECRET_PATH, 'secret outside the media folder')
}

interface RequestOptions {
  segment?: string
  variant?: string
  signal?: AbortSignal
}

function hlsRequest(filePath: string, options: RequestOptions = {}): NextRequest {
  const url = new URL('http://localhost/api/hls')
  url.searchParams.set('path', filePath)
  if (options.segment !== undefined) url.searchParams.set('segment', options.segment)
  if (options.variant !== undefined) url.searchParams.set('variant', options.variant)
  return new NextRequest(url, { signal: options.signal })
}

/** Builds the URL by hand, for values that must reach the server still encoded. */
function rawRequest(filePath: string, rawQuery: string): NextRequest {
  return new NextRequest(`http://localhost/api/hls?path=${encodeURIComponent(filePath)}&${rawQuery}`)
}

const api = (filePath: string, parameter: 'segment' | 'variant', file: string): string =>
  `/api/hls?path=${encodeURIComponent(filePath)}&${parameter}=${file}`

async function bodyBytes(response: Response): Promise<Buffer> {
  return Buffer.from(await response.arrayBuffer())
}

const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

const logLineCount = (): number =>
  logSpy.mock.calls.length + warnSpy.mock.calls.length + errorSpy.mock.calls.length

function resetCounters(): void {
  env.diskCalls.length = 0
  logSpy.mockClear()
  warnSpy.mockClear()
  errorSpy.mockClear()
}

beforeEach(() => {
  env.signedIn = true
  writeFixtures()
  resetPreTranscodedCaches()
  resetCounters()
  env.openHandles = 0
  env.openErrorCode = null
})

afterAll(() => {
  rmSync(env.root, { recursive: true, force: true })
})

describe('GET /api/hls: authentication', () => {
  it('answers 401 without touching the disk when nobody is signed in', async () => {
    env.signedIn = false
    const response = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment0.ts' }))
    expect(response.status).toBe(401)
    expect(env.diskCalls).toEqual([])
  })
})

describe('/api/hls: methods', () => {
  // DELETE (old live-transcoding cache in /tmp/leon-hls) was retired
  it('only answers GET', () => {
    expect(Object.keys(hlsRoute).filter((name) => /^[A-Z]+$/.test(name))).toEqual(['GET'])
  })
})

describe('GET /api/hls: segments', () => {
  it('serves a movie segment with its content and headers', async () => {
    const response = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment0.ts' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('video/mp2t')
    expect(response.headers.get('Content-Length')).toBe(String(VIDEO_SEGMENT_0.length))
    expect(response.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable')
    expect(response.headers.get('X-Pre-Transcoded')).toBe('true')
    expect((await bodyBytes(response)).equals(VIDEO_SEGMENT_0)).toBe(true)
    expect(env.openHandles).toBe(0)
  })

  it('serves an episode segment from the series/ subfolder', async () => {
    const response = await GET(hlsRequest(EPISODE_PATH, { segment: 'video_segment0.ts' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Length')).toBe(String(EPISODE_SEGMENT_0.length))
    expect((await bodyBytes(response)).equals(EPISODE_SEGMENT_0)).toBe(true)
  })

  it('serves an empty segment as an empty 200', async () => {
    writeFileSync(path.join(MOVIE_DIR, 'video_segment9.ts'), '')
    const response = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment9.ts' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Length')).toBe('0')
    expect((await bodyBytes(response)).length).toBe(0)
    expect(env.openHandles).toBe(0)
  })

  it('never reads the source file, never probes the folder again and logs nothing once the folder is known', async () => {
    // First request resolves the transcoded folder and keeps it in memory
    await bodyBytes(await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' })))
    resetCounters()

    const response = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment0.ts' }))
    await bodyBytes(response)

    const reads = env.diskCalls.filter((call) => call === 'handle.read')
    expect(env.diskCalls).toEqual(['open', 'handle.stat', ...reads, 'handle.close'])
    expect(reads.length).toBeGreaterThan(1)
    expect(logLineCount()).toBe(0)
  })

  it('resolves the folder with one probe for a movie and two for an episode, then none', async () => {
    await bodyBytes(await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' })))
    expect(env.diskCalls.filter((call) => call === 'existsSync')).toHaveLength(1)
    resetCounters()

    await bodyBytes(await GET(hlsRequest(EPISODE_PATH, { segment: 'video_segment0.ts' })))
    expect(env.diskCalls.filter((call) => call === 'existsSync')).toHaveLength(2)
    resetCounters()

    await bodyBytes(await GET(hlsRequest(EPISODE_PATH, { segment: 'video_segment0.ts' })))
    expect(env.diskCalls.filter((call) => call === 'existsSync')).toHaveLength(0)
    expect(logLineCount()).toBe(0)
  })

  it('releases the file when the client gives up before reading', async () => {
    const response = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment0.ts' }))
    expect(env.openHandles).toBe(1)

    await response.body?.cancel()

    expect(env.openHandles).toBe(0)
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('releases the file when the client gives up in the middle of a segment', async () => {
    const response = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment0.ts' }))
    const reader = response.body?.getReader()
    const first = await reader?.read()
    expect(first?.done).toBe(false)
    expect(first?.value?.length).toBeLessThan(VIDEO_SEGMENT_0.length)

    await reader?.cancel()

    expect(env.openHandles).toBe(0)
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('releases the file when the request is aborted', async () => {
    const controller = new AbortController()
    const response = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment0.ts', signal: controller.signal }))
    expect(response.status).toBe(200)
    expect(env.openHandles).toBe(1)

    controller.abort()
    await vi.waitFor(() => expect(env.openHandles).toBe(0))
    expect(errorSpy).not.toHaveBeenCalled()
  })
})

describe('GET /api/hls: transcoded folder kept in memory', () => {
  const probes = (): number => env.diskCalls.filter((call) => call === 'existsSync').length

  it('looks the folder up again after ten minutes', async () => {
    const now = vi.spyOn(Date, 'now')
    try {
      now.mockReturnValue(1_000_000)
      await bodyBytes(await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' })))
      resetCounters()

      now.mockReturnValue(1_000_000 + 10 * 60 * 1000 - 1)
      await bodyBytes(await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' })))
      expect(probes()).toBe(0)

      now.mockReturnValue(1_000_000 + 10 * 60 * 1000)
      await bodyBytes(await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' })))
      expect(probes()).toBe(1)
    } finally {
      now.mockRestore()
    }
  })

  it('keeps at most 200 folders and forgets the oldest first', async () => {
    const sourceOf = (index: number): string => path.join(env.mediaDir, 'films', `Film ${index}.mkv`)
    for (let index = 0; index < 200; index++) {
      const dir = path.join(env.transcodedDir, `Film ${index}`)
      mkdirSync(dir)
      writeFileSync(path.join(dir, 'video_segment0.ts'), 'x')
    }

    // The movie is the oldest entry, then 199 other films fill the memory
    await bodyBytes(await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' })))
    for (let index = 0; index < 199; index++) {
      await bodyBytes(await GET(hlsRequest(sourceOf(index), { segment: 'video_segment0.ts' })))
    }
    resetCounters()
    await bodyBytes(await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' })))
    expect(probes()).toBe(0)

    // One more film pushes the oldest entry (the movie) out, and only that one
    await bodyBytes(await GET(hlsRequest(sourceOf(199), { segment: 'video_segment0.ts' })))
    resetCounters()
    await bodyBytes(await GET(hlsRequest(sourceOf(0), { segment: 'video_segment0.ts' })))
    expect(probes()).toBe(0)
    await bodyBytes(await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' })))
    expect(probes()).toBe(1)
  })

  it('does not keep a media that has no transcoded folder', async () => {
    const unknown = path.join(env.mediaDir, 'films', 'Unknown.mkv')
    await GET(hlsRequest(unknown, { segment: 'video_segment0.ts' }))
    resetCounters()
    await GET(hlsRequest(unknown, { segment: 'video_segment0.ts' }))
    expect(probes()).toBe(2)
  })
})

describe('GET /api/hls: refused segment names', () => {
  const refused: Array<[string, string]> = [
    ['parent folder', '../secret.ts'],
    ['parent folder twice', '../../secret.ts'],
    ['subfolder', 'a/b.ts'],
    ['backslash', '..\\secret.ts'],
    ['absolute path', SECRET_PATH],
    ['encoded dots still encoded after decoding', '%2e%2e%2fsecret.ts'],
    ['dots only', '...ts'],
    ['hidden file', '.ts'],
    ['other extension', 'notes.txt'],
    ['playlist', 'video.m3u8'],
    ['upper-case extension', 'video_segment0.TS'],
    ['double extension', 'video_segment0.ts.txt'],
    ['null byte', 'video_segment0.ts\0.txt'],
    ['line break', 'video_segment0.ts\n'],
    ['space', 'video segment0.ts'],
    ['empty', ''],
  ]

  it.each(refused)('answers 400 without reading the disk: %s', async (_label, segment) => {
    const response = await GET(hlsRequest(MOVIE_PATH, { segment }))

    expect(response.status).toBe(400)
    expect(env.diskCalls).toEqual([])
    expect(warnSpy).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['percent-encoded parent folder', 'segment=%2e%2e%2fsecret.ts'],
    ['percent-encoded slash', 'segment=..%2Fsecret.ts'],
    ['double-encoded parent folder', 'segment=%252e%252e%252fsecret.ts'],
    ['overlong UTF-8 dots', 'segment=%c0%ae%c0%ae%2fsecret.ts'],
  ])('answers 400 without reading the disk: %s', async (_label, rawQuery) => {
    const response = await GET(rawRequest(MOVIE_PATH, rawQuery))

    expect(response.status).toBe(400)
    expect(env.diskCalls).toEqual([])
  })

  it('never returns the content of a file outside the transcoded folder', async () => {
    const response = await GET(hlsRequest(MOVIE_PATH, { segment: '../secret.ts' }))
    expect(await response.text()).not.toContain('secret outside the media folder')
  })
})

describe('GET /api/hls: missing segment', () => {
  it('answers 404, never cached and without Retry-After: the segment will not appear', async () => {
    const response = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment99.ts' }))

    expect(response.status).toBe(404)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('Retry-After')).toBeNull()
    expect(response.headers.get('Content-Type')).toBe('application/json')
    expect(await response.json()).toEqual({
      error: 'Segment introuvable',
      segment: 'video_segment99.ts',
    })
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(env.openHandles).toBe(0)
  })

  it('forgets the folder kept in memory, so a moved folder is found again', async () => {
    await bodyBytes(await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' })))

    // The transcoded folder moves under series/ while its location is in memory
    const movedDir = path.join(env.transcodedDir, 'series', 'Big Movie (2020)')
    renameSync(MOVIE_DIR, movedDir)

    const missing = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' }))
    expect(missing.status).toBe(404)

    const found = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' }))
    expect(found.status).toBe(200)
    expect((await bodyBytes(found)).equals(VIDEO_SEGMENT_1)).toBe(true)
  })

  it('drops the validated playlist kept in memory', async () => {
    const before = await GET(hlsRequest(MOVIE_PATH, { variant: 'video.m3u8' }))
    expect(before.headers.get('X-Pre-Transcoded')).toBe('true')

    unlinkSync(path.join(MOVIE_DIR, 'video_segment2.ts'))
    // Still served from memory: the playlist was validated a moment ago
    const cached = await GET(hlsRequest(MOVIE_PATH, { variant: 'video.m3u8' }))
    expect(cached.headers.get('X-Pre-Transcoded')).toBe('true')

    const missing = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment2.ts' }))
    expect(missing.status).toBe(404)

    const after = await GET(hlsRequest(MOVIE_PATH, { variant: 'video.m3u8' }))
    expect(after.headers.get('X-Pre-Transcoded')).toBe('partial')
    expect(after.headers.get('Cache-Control')).toBe('no-cache')
    expect(await after.text()).toBe([
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:2',
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXTINF:2.000000,',
      api(MOVIE_PATH, 'segment', 'video_segment0.ts'),
      '#EXTINF:2.000000,',
      api(MOVIE_PATH, 'segment', 'video_segment1.ts'),
      '#EXT-X-ENDLIST',
    ].join('\n'))
  })

  it.each([
    ['too many open files', 'EMFILE'],
    ['disk input/output error', 'EIO'],
  ])('answers 503 for a read failure that may pass: %s', async (_label, code) => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    env.openErrorCode = code

    const response = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' }))

    expect(response.status).toBe(503)
    expect(response.headers.get('Retry-After')).toBe('3')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({
      error: 'Segment momentanément indisponible',
      segment: 'video_segment1.ts',
    })
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(env.openHandles).toBe(0)

    // The failure has passed: the same segment is served again
    env.openErrorCode = null
    const recovered = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' }))
    expect(recovered.status).toBe(200)
    expect((await bodyBytes(recovered)).equals(VIDEO_SEGMENT_1)).toBe(true)
    errorSpy.mockRestore()
  })

  it('answers 404 for a media that has no transcoded folder', async () => {
    const response = await GET(hlsRequest(path.join(env.mediaDir, 'films', 'Unknown.mkv'), { segment: 'video_segment0.ts' }))
    expect(response.status).toBe(404)
  })
})

describe('GET /api/hls: playlists', () => {
  it('rewrites the master playlist exactly as before', async () => {
    const response = await GET(hlsRequest(MOVIE_PATH))

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('application/vnd.apple.mpegurl')
    expect(response.headers.get('X-Pre-Transcoded')).toBe('true')
    expect(response.headers.get('X-Seek-Mode')).toBe('instant')
    expect(await response.text()).toBe([
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Français",LANGUAGE="fr",DEFAULT=YES,AUTOSELECT=YES,URI="${api(MOVIE_PATH, 'variant', 'audio_0.m3u8')}"`,
      `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,URI="${api(MOVIE_PATH, 'variant', 'audio_1.m3u8')}"`,
      '#EXT-X-STREAM-INF:BANDWIDTH=5000000,CODECS="avc1.640028,mp4a.40.2",AUDIO="audio"',
      api(MOVIE_PATH, 'variant', 'video.m3u8'),
      '',
    ].join('\n'))
  })

  it('rewrites a variant playlist exactly as before', async () => {
    const response = await GET(hlsRequest(MOVIE_PATH, { variant: 'audio_0.m3u8' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('application/vnd.apple.mpegurl')
    expect(response.headers.get('X-Pre-Transcoded')).toBe('true')
    expect(await response.text()).toBe([
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:2',
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXTINF:2.000000,',
      api(MOVIE_PATH, 'segment', 'audio_0_segment0.ts'),
      '#EXTINF:2.000000,',
      api(MOVIE_PATH, 'segment', 'audio_0_segment1.ts'),
      '#EXT-X-ENDLIST',
      '',
    ].join('\n'))
  })

  it('serves the playlists of an episode from the series/ subfolder', async () => {
    const master = await GET(hlsRequest(EPISODE_PATH))
    expect(master.status).toBe(200)
    expect(await master.text()).toContain(api(EPISODE_PATH, 'variant', 'video.m3u8'))

    const variant = await GET(hlsRequest(EPISODE_PATH, { variant: 'video.m3u8' }))
    expect(variant.status).toBe(200)
    expect(await variant.text()).toContain(api(EPISODE_PATH, 'segment', 'video_segment0.ts'))
  })

  it('answers 404 for a media that is not transcoded', async () => {
    const response = await GET(hlsRequest(path.join(env.mediaDir, 'films', 'Unknown.mkv')))
    expect(response.status).toBe(404)
  })
})

describe('GET /api/hls: playlists after LECTURE-1', () => {
  it('marks playlists as private with the same lifetime', async () => {
    const master = await GET(hlsRequest(MOVIE_PATH))
    expect(master.headers.get('Cache-Control')).toBe('private, max-age=3600')

    const variant = await GET(hlsRequest(MOVIE_PATH, { variant: 'video.m3u8' }))
    expect(variant.headers.get('Cache-Control')).toBe('private, max-age=3600')
  })

  it('never reads the source file and logs nothing on success', async () => {
    await GET(hlsRequest(MOVIE_PATH))
    await GET(hlsRequest(MOVIE_PATH, { variant: 'video.m3u8' }))

    expect(env.diskCalls).not.toContain('stat')
    expect(logLineCount()).toBe(0)
  })

  it('still serves a media whose source file is gone', async () => {
    unlinkSync(MOVIE_PATH)

    expect((await GET(hlsRequest(MOVIE_PATH))).status).toBe(200)
    expect((await GET(hlsRequest(MOVIE_PATH, { variant: 'video.m3u8' }))).status).toBe(200)
    const segment = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment1.ts' }))
    expect(segment.status).toBe(200)
    await bodyBytes(segment)
  })

  it('keeps a truncated variant out of the browser cache and logs the anomaly', async () => {
    unlinkSync(path.join(MOVIE_DIR, 'video_segment1.ts'))
    const response = await GET(hlsRequest(MOVIE_PATH, { variant: 'video.m3u8' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-cache')
    expect(response.headers.get('X-Pre-Transcoded')).toBe('partial')
    expect(warnSpy).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['parent folder', '../playlist.m3u8'],
    ['subfolder', 'series/video.m3u8'],
    ['absolute path', path.join(MOVIE_DIR, 'video.m3u8')],
    ['other extension', 'video_segment0.ts'],
    ['hidden file', '.m3u8'],
    ['space', 'video 0.m3u8'],
    ['empty', ''],
  ])('refuses a variant name with 400 without reading the disk: %s', async (_label, variant) => {
    const response = await GET(hlsRequest(MOVIE_PATH, { variant }))

    expect(response.status).toBe(400)
    expect(env.diskCalls).toEqual([])
    expect(warnSpy).toHaveBeenCalledTimes(1)
  })

  it('answers 404 for a variant that does not exist', async () => {
    const response = await GET(hlsRequest(MOVIE_PATH, { variant: 'audio_7.m3u8' }))
    expect(response.status).toBe(404)
  })
})

describe('GET /api/hls: playback never writes the .done marker (SOUS-TITRES-SÛRS)', () => {
  it('serves a finished conversion without .done, and writes nothing in its folder', async () => {
    unlinkSync(path.join(MOVIE_DIR, '.done'))
    const before = readdirSync(MOVIE_DIR).sort()

    expect((await GET(hlsRequest(MOVIE_PATH))).status).toBe(200)
    expect((await GET(hlsRequest(MOVIE_PATH, { variant: 'video.m3u8' }))).status).toBe(200)
    const segment = await GET(hlsRequest(MOVIE_PATH, { segment: 'video_segment0.ts' }))
    await bodyBytes(segment)

    expect(readdirSync(MOVIE_DIR).sort()).toEqual(before)
    expect(before).not.toContain('.done')
  })

  it('serves a partial conversion without .done, and writes no marker', async () => {
    unlinkSync(path.join(MOVIE_DIR, '.done'))
    writeFileSync(path.join(MOVIE_DIR, 'video.m3u8'), variantPlaylist('video_segment', 3).replace('#EXT-X-ENDLIST\n', ''))

    expect((await GET(hlsRequest(MOVIE_PATH))).status).toBe(200)
    expect(readdirSync(MOVIE_DIR)).not.toContain('.done')
  })
})
