/**
 * Playback routes with accented file names (NFC or NFD).
 *
 * Every disk call made by the routes goes to a simulated disk that compares
 * names exactly, like Linux does. A Mac disk treats NFC and NFD names as the
 * same file and would let these tests pass with wrong code; the simulated
 * disk proves the same thing on a Mac and on Linux.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const env = vi.hoisted(() => {
  // Read at import time by lib/path-validator.ts and lib/transcoded-dir.ts
  process.env.MEDIA_ROOT = '/leon/media'
  process.env.TRANSCODED_DIR = '/leon/transcoded'
  return {
    /** Files of the simulated disk, by exact path. */
    files: new Map<string, Buffer>(),
    /** Names of the disk calls made since the last reset, in order. */
    diskCalls: [] as string[],
  }
})

/** Exact comparison: a file, or a folder that holds at least one file. */
function existsOnDisk(target: string): boolean {
  if (env.files.has(target)) return true
  const prefix = `${target}/`
  for (const file of env.files.keys()) {
    if (file.startsWith(prefix)) return true
  }
  return false
}

function missing(target: string): Error {
  return Object.assign(new Error(`ENOENT: no such file or directory, open '${target}'`), { code: 'ENOENT' })
}

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>()
  const existsSync = (target: import('fs').PathLike): boolean => {
    env.diskCalls.push('existsSync')
    return existsOnDisk(String(target))
  }
  return { ...actual, default: { ...actual, existsSync }, existsSync }
})

vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>()

  const readFile = async (target: unknown, encoding?: unknown): Promise<string | Buffer> => {
    env.diskCalls.push('readFile')
    const content = env.files.get(String(target))
    if (!content) throw missing(String(target))
    return encoding ? content.toString('utf-8') : content
  }
  const writeFile = async (target: unknown, content: unknown): Promise<void> => {
    env.diskCalls.push('writeFile')
    env.files.set(String(target), Buffer.from(String(content)))
  }
  const readdir = async (): Promise<string[]> => {
    env.diskCalls.push('readdir')
    return []
  }
  const open = async (target: unknown) => {
    env.diskCalls.push('open')
    const content = env.files.get(String(target))
    if (!content) throw missing(String(target))
    return {
      stat: async () => {
        env.diskCalls.push('handle.stat')
        return { isFile: () => true, size: content.length }
      },
      read: async (buffer: Buffer, offset: number, length: number, position: number) => {
        env.diskCalls.push('handle.read')
        const bytesRead = content.copy(buffer, offset, position, Math.min(content.length, position + length))
        return { bytesRead, buffer }
      },
      close: async () => {
        env.diskCalls.push('handle.close')
      },
    }
  }

  const mocked = { ...actual, readFile, writeFile, readdir, open }
  return { ...mocked, default: mocked }
})

vi.mock('@/lib/api-auth', () => ({
  requireAuth: async () => ({ user: { id: 'user-a', email: 'user-a@example.test' }, error: null }),
  requireAdmin: async () => ({ user: null, error: 'Non authentifié', status: 401 }),
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

import { GET as hlsGet } from '@/app/api/hls/route'
import { GET as hlsSubtitlesGet } from '@/app/api/hls/subtitles/route'
import { GET as mediaInfoGet } from '@/app/api/media-info/route'
import { GET as externalSubtitlesGet } from '@/app/api/subtitles/external/route'
import { resetPreTranscodedCaches } from '@/lib/hls/pre-transcoded'

// Written with escapes so that no editor can silently change the form
const E_GRAVE_NFC = 'è' // "è" as one character
const E_GRAVE_NFD = 'è' // "e" followed by a combining grave accent

const KIKI_NFC = `/leon/media/films/Kiki la petite sorci${E_GRAVE_NFC}re.mkv`
const KIKI_NFD = `/leon/media/films/Kiki la petite sorci${E_GRAVE_NFD}re.mkv`
/** Named by the transcoder from the NFD name: the combining accent became "_". */
const KIKI_DIR_FROM_NFD = '/leon/transcoded/Kiki la petite sorcie_re'
/** Named by the transcoder from the NFC name: the accent was kept. */
const KIKI_DIR_FROM_NFC = `/leon/transcoded/Kiki la petite sorci${E_GRAVE_NFC}re`

const EPISODE_NFC = `/leon/media/series/Les Cit${E_GRAVE_NFC}s/Les Cit${E_GRAVE_NFC}s S01E02.mkv`
const EPISODE_NFD = `/leon/media/series/Les Cit${E_GRAVE_NFD}s/Les Cit${E_GRAVE_NFD}s S01E02.mkv`
const EPISODE_DIR_FROM_NFD = '/leon/transcoded/series/Les Cite_s S01E02'

const SEGMENT_0 = Buffer.alloc(600_000, 3)
const SEGMENT_1 = Buffer.from('segment-1')

const MASTER_PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=5000000',
  'video.m3u8',
  '',
].join('\n')

const VIDEO_PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-TARGETDURATION:2',
  '#EXTINF:2.000000,',
  'video_segment0.ts',
  '#EXTINF:2.000000,',
  'video_segment1.ts',
  '#EXT-X-ENDLIST',
  '',
].join('\n')

const VTT = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nBonjour\n'

/** Put a finished transcode on the simulated disk. */
function addTranscode(dir: string): void {
  env.files.set(`${dir}/.done`, Buffer.from('done'))
  env.files.set(`${dir}/playlist.m3u8`, Buffer.from(MASTER_PLAYLIST))
  env.files.set(`${dir}/video.m3u8`, Buffer.from(VIDEO_PLAYLIST))
  env.files.set(`${dir}/video_segment0.ts`, SEGMENT_0)
  env.files.set(`${dir}/video_segment1.ts`, SEGMENT_1)
  env.files.set(`${dir}/audio_info.json`, Buffer.from(JSON.stringify([{ language: 'fre', file: 'audio_0.m3u8' }])))
  env.files.set(`${dir}/subtitles.json`, Buffer.from(JSON.stringify([{ language: 'fre', file: 'sub_fre_0.vtt' }])))
  env.files.set(`${dir}/sub_fre_0.vtt`, Buffer.from(VTT))
}

function request(route: string, parameters: Record<string, string>): NextRequest {
  const url = new URL(`http://localhost${route}`)
  for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, value)
  return new NextRequest(url)
}

async function bodyBytes(response: Response): Promise<Buffer> {
  return Buffer.from(await response.arrayBuffer())
}

const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

function resetCounters(): void {
  env.diskCalls.length = 0
  logSpy.mockClear()
  warnSpy.mockClear()
  errorSpy.mockClear()
}

beforeEach(() => {
  env.files.clear()
  resetPreTranscodedCaches()
  resetCounters()
})

/** Both forms of the path the browser may send for the same film. */
const BOTH_FORMS: Array<[string, string]> = [
  ['requested in NFD', KIKI_NFD],
  ['requested in NFC', KIKI_NFC],
]

describe('simulated disk', () => {
  it('tells the two forms of a name apart', () => {
    env.files.set(KIKI_NFD, Buffer.from('source'))
    expect(existsOnDisk(KIKI_NFD)).toBe(true)
    expect(existsOnDisk(KIKI_NFC)).toBe(false)
  })
})

describe('GET /api/hls: film stored in NFD, folder named with "_" (the Kiki case)', () => {
  beforeEach(() => {
    env.files.set(KIKI_NFD, Buffer.from('source'))
    addTranscode(KIKI_DIR_FROM_NFD)
  })

  it.each(BOTH_FORMS)('serves the master playlist, %s', async (_label, requested) => {
    const response = await hlsGet(request('/api/hls', { path: requested }))

    expect(response.status).toBe(200)
    expect(await response.text()).toContain(`/api/hls?path=${encodeURIComponent(requested)}&variant=video.m3u8`)
  })

  it.each(BOTH_FORMS)('serves the complete video playlist, %s', async (_label, requested) => {
    const response = await hlsGet(request('/api/hls', { path: requested, variant: 'video.m3u8' }))
    const text = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('X-Pre-Transcoded')).toBe('true')
    expect(text).toContain(`/api/hls?path=${encodeURIComponent(requested)}&segment=video_segment0.ts`)
    expect(text).toContain(`/api/hls?path=${encodeURIComponent(requested)}&segment=video_segment1.ts`)
  })

  it.each(BOTH_FORMS)('serves a segment, %s', async (_label, requested) => {
    const response = await hlsGet(request('/api/hls', { path: requested, segment: 'video_segment0.ts' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Length')).toBe(String(SEGMENT_0.length))
    expect((await bodyBytes(response)).equals(SEGMENT_0)).toBe(true)
  })

  it.each(BOTH_FORMS)('never looks at the source file, %s', async (_label, requested) => {
    env.files.delete(KIKI_NFD)

    expect((await hlsGet(request('/api/hls', { path: requested }))).status).toBe(200)
    const segment = await hlsGet(request('/api/hls', { path: requested, segment: 'video_segment1.ts' }))
    expect(segment.status).toBe(200)
    expect((await bodyBytes(segment)).equals(SEGMENT_1)).toBe(true)
  })

  it.each(BOTH_FORMS)('makes no extra disk access for a segment once the film is known, %s', async (_label, requested) => {
    // First request finds the transcoded folder and keeps it in memory
    await bodyBytes(await hlsGet(request('/api/hls', { path: requested, segment: 'video_segment1.ts' })))
    resetCounters()

    const response = await hlsGet(request('/api/hls', { path: requested, segment: 'video_segment0.ts' }))
    await bodyBytes(response)

    // Exactly what a film without accent costs: open, size, the reads, close
    const reads = env.diskCalls.filter((call) => call === 'handle.read')
    expect(response.status).toBe(200)
    expect(env.diskCalls).toEqual(['open', 'handle.stat', ...reads, 'handle.close'])
    expect(reads.length).toBeGreaterThan(1)
    expect(logSpy.mock.calls.length + warnSpy.mock.calls.length + errorSpy.mock.calls.length).toBe(0)
  })

  it('finds the folder with one probe in NFD (the form stored in the database), three in NFC', async () => {
    await bodyBytes(await hlsGet(request('/api/hls', { path: KIKI_NFD, segment: 'video_segment1.ts' })))
    expect(env.diskCalls.filter((call) => call === 'existsSync')).toHaveLength(1)
    resetCounters()

    await bodyBytes(await hlsGet(request('/api/hls', { path: KIKI_NFC, segment: 'video_segment1.ts' })))
    expect(env.diskCalls.filter((call) => call === 'existsSync')).toHaveLength(3)
  })
})

describe('GET /api/hls: film stored in NFC, folder named with the composed accent', () => {
  beforeEach(() => {
    env.files.set(KIKI_NFC, Buffer.from('source'))
    addTranscode(KIKI_DIR_FROM_NFC)
  })

  it.each(BOTH_FORMS)('serves the playlists and a segment, %s', async (_label, requested) => {
    expect((await hlsGet(request('/api/hls', { path: requested }))).status).toBe(200)
    expect((await hlsGet(request('/api/hls', { path: requested, variant: 'video.m3u8' }))).status).toBe(200)

    const segment = await hlsGet(request('/api/hls', { path: requested, segment: 'video_segment1.ts' }))
    expect(segment.status).toBe(200)
    expect((await bodyBytes(segment)).equals(SEGMENT_1)).toBe(true)
  })

  it('costs one probe, then none, when requested in NFC: as before', async () => {
    await bodyBytes(await hlsGet(request('/api/hls', { path: KIKI_NFC, segment: 'video_segment1.ts' })))
    expect(env.diskCalls.filter((call) => call === 'existsSync')).toHaveLength(1)
    resetCounters()

    await bodyBytes(await hlsGet(request('/api/hls', { path: KIKI_NFC, segment: 'video_segment1.ts' })))
    expect(env.diskCalls.filter((call) => call === 'existsSync')).toHaveLength(0)
  })
})

describe('GET /api/hls: episode in series/', () => {
  it.each([
    ['requested in NFD', EPISODE_NFD],
    ['requested in NFC', EPISODE_NFC],
  ])('serves the playlist and a segment, %s', async (_label, requested) => {
    addTranscode(EPISODE_DIR_FROM_NFD)

    expect((await hlsGet(request('/api/hls', { path: requested }))).status).toBe(200)
    const segment = await hlsGet(request('/api/hls', { path: requested, segment: 'video_segment1.ts' }))
    expect(segment.status).toBe(200)
    expect((await bodyBytes(segment)).equals(SEGMENT_1)).toBe(true)
  })
})

describe('GET /api/hls: no folder under any form', () => {
  it.each(BOTH_FORMS)('answers 404 for the playlist and for a segment, %s', async (_label, requested) => {
    env.files.set(KIKI_NFD, Buffer.from('source'))

    expect((await hlsGet(request('/api/hls', { path: requested }))).status).toBe(404)
    expect((await hlsGet(request('/api/hls', { path: requested, segment: 'video_segment0.ts' }))).status).toBe(404)
  })
})

describe('GET /api/hls: attempts to leave the media folders', () => {
  it.each([
    ['parent folder, NFC', `/leon/media/films/../../transcoded/Kiki la petite sorci${E_GRAVE_NFC}re.mkv`],
    ['parent folder, NFD', `/leon/media/films/../../transcoded/Kiki la petite sorci${E_GRAVE_NFD}re.mkv`],
    ['outside the allowed folders, NFC', `/etc/Kiki la petite sorci${E_GRAVE_NFC}re.mkv`],
    ['outside the allowed folders, NFD', `/etc/Kiki la petite sorci${E_GRAVE_NFD}re.mkv`],
  ])('answers 400 without touching the disk: %s', async (_label, attempt) => {
    addTranscode(KIKI_DIR_FROM_NFD)

    const queries: Array<Record<string, string>> = [{ path: attempt }, { path: attempt, segment: 'video_segment0.ts' }]
    for (const parameters of queries) {
      const response = await hlsGet(request('/api/hls', parameters))
      expect(response.status).toBe(400)
    }
    expect(env.diskCalls).toEqual([])
  })
})

describe('GET /api/hls/subtitles', () => {
  it.each(BOTH_FORMS)('serves a subtitle file of the Kiki case, %s', async (_label, requested) => {
    addTranscode(KIKI_DIR_FROM_NFD)
    const response = await hlsSubtitlesGet(request('/api/hls/subtitles', { path: requested, file: 'sub_fre_0.vtt' }))

    expect(response.status).toBe(200)
    expect(await response.text()).toBe(VTT)
  })

  it.each(BOTH_FORMS)('serves a subtitle file from a folder with the composed accent, %s', async (_label, requested) => {
    addTranscode(KIKI_DIR_FROM_NFC)
    const response = await hlsSubtitlesGet(request('/api/hls/subtitles', { path: requested, file: 'sub_fre_0.vtt' }))

    expect(response.status).toBe(200)
  })

  it('still ignores a transcode that is not finished', async () => {
    addTranscode(KIKI_DIR_FROM_NFD)
    env.files.delete(`${KIKI_DIR_FROM_NFD}/.done`)
    const response = await hlsSubtitlesGet(request('/api/hls/subtitles', { path: KIKI_NFD, file: 'sub_fre_0.vtt' }))

    expect(response.status).toBe(404)
  })

  it.each([
    ['parent folder as media', '/leon/media/films/..', 'secret.vtt'],
    ['parent folder as file', KIKI_NFD, '../secret.vtt'],
  ])('never reads outside the transcoded folder: %s', async (_label, mediaPath, file) => {
    addTranscode(KIKI_DIR_FROM_NFD)
    env.files.set('/leon/.done', Buffer.from('done'))
    env.files.set('/leon/secret.vtt', Buffer.from('secret'))
    env.files.set('/leon/transcoded/secret.vtt', Buffer.from('secret'))
    const response = await hlsSubtitlesGet(request('/api/hls/subtitles', { path: mediaPath, file }))

    expect(response.status).toBeGreaterThanOrEqual(400)
    expect(env.diskCalls).not.toContain('readFile')
  })

  it.each([
    ['system file', '/etc/passwd'],
    ['outside the media roots', '/home/user/film.mkv'],
  ])('refuses a path outside the allowed folders (%s), without touching the disk', async (_label, mediaPath) => {
    const response = await hlsSubtitlesGet(request('/api/hls/subtitles', { path: mediaPath, file: 'sub_fre_0.vtt' }))
    const body: { error?: string } = await response.json()

    expect(response.status).toBe(400)
    expect(body.error).toBeTruthy()
    expect(env.diskCalls).toEqual([])
  })

  it.each([
    'secret.vtt',
    'sub_fre_0.srt',
    'sub_fre_x.vtt',
    'sub_fre_0.vtt.bak',
    'sub_.vtt',
    'sub_fre_0',
    'dir/sub_fre_0.vtt',
    'sub_fre/../0.vtt',
    'sub_fr e_0.vtt',
  ])('refuses a file name the transcoder never writes: %s', async (file) => {
    addTranscode(KIKI_DIR_FROM_NFD)
    env.files.set(`${KIKI_DIR_FROM_NFD}/${file}`, Buffer.from('secret'))
    const response = await hlsSubtitlesGet(request('/api/hls/subtitles', { path: KIKI_NFD, file }))

    expect(response.status).toBe(400)
    expect(env.diskCalls).not.toContain('readFile')
  })

  it.each(['sub_eng_12.vtt', 'sub_und_0.vtt', 'sub_pt-BR_3.vtt'])('serves a file name the transcoder writes: %s', async (file) => {
    addTranscode(KIKI_DIR_FROM_NFD)
    env.files.set(`${KIKI_DIR_FROM_NFD}/${file}`, Buffer.from(VTT))
    const response = await hlsSubtitlesGet(request('/api/hls/subtitles', { path: KIKI_NFD, file }))

    expect(response.status).toBe(200)
  })

  it('is cached privately, like the playlists', async () => {
    addTranscode(KIKI_DIR_FROM_NFD)
    const response = await hlsSubtitlesGet(request('/api/hls/subtitles', { path: KIKI_NFD, file: 'sub_fre_0.vtt' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, max-age=3600')
  })
})

describe('GET /api/media-info', () => {
  it.each(BOTH_FORMS)('reads the tracks of the Kiki case from its transcoded folder, %s', async (_label, requested) => {
    env.files.set(KIKI_NFD, Buffer.from('source'))
    addTranscode(KIKI_DIR_FROM_NFD)
    const response = await mediaInfoGet(request('/api/media-info', { path: requested }))
    const body: { isPreTranscoded: boolean; preTranscodedDir: string; audioTracks: unknown[]; subtitleTracks: Array<{ vttFile?: string }> } = await response.json()

    expect(response.status).toBe(200)
    expect(body.isPreTranscoded).toBe(true)
    expect(body.preTranscodedDir).toBe(KIKI_DIR_FROM_NFD)
    expect(body.audioTracks).toHaveLength(1)
    expect(body.subtitleTracks[0]?.vttFile).toBe('sub_fre_0.vtt')
  })

  it.each(BOTH_FORMS)('reads the tracks from a folder with the composed accent, %s', async (_label, requested) => {
    env.files.set(KIKI_NFC, Buffer.from('source'))
    addTranscode(KIKI_DIR_FROM_NFC)
    const response = await mediaInfoGet(request('/api/media-info', { path: requested }))
    const body: { isPreTranscoded: boolean; preTranscodedDir: string } = await response.json()

    expect(body.isPreTranscoded).toBe(true)
    expect(body.preTranscodedDir).toBe(KIKI_DIR_FROM_NFC)
  })
})

describe('GET /api/subtitles/external', () => {
  const SRT = '1\n00:00:01,000 --> 00:00:02,000\nBonjour\n'
  const SRT_NFD = `/leon/media/films/Kiki la petite sorci${E_GRAVE_NFD}re.fr.srt`
  const SRT_NFC = `/leon/media/films/Kiki la petite sorci${E_GRAVE_NFC}re.fr.srt`

  it.each(BOTH_FORMS)('finds a subtitle file stored in NFD, %s', async (_label, requested) => {
    env.files.set(SRT_NFD, Buffer.from(SRT))
    const response = await externalSubtitlesGet(request('/api/subtitles/external', { path: requested }))

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nBonjour\n')
  })

  it.each(BOTH_FORMS)('finds a subtitle file stored in NFC, %s', async (_label, requested) => {
    env.files.set(SRT_NFC, Buffer.from(SRT))
    const response = await externalSubtitlesGet(request('/api/subtitles/external', { path: requested }))

    expect(response.status).toBe(200)
  })

  it.each(BOTH_FORMS)('answers 404 when no form exists, %s', async (_label, requested) => {
    const response = await externalSubtitlesGet(request('/api/subtitles/external', { path: requested }))
    expect(response.status).toBe(404)
  })

  it.each([
    ['media outside the allowed folders, NFD', { path: `/etc/sorci${E_GRAVE_NFD}re.mkv` }, 400],
    ['media through a parent folder, NFC', { path: `/leon/media/../etc/sorci${E_GRAVE_NFC}re.mkv` }, 400],
    ['language through a parent folder', { path: KIKI_NFD, lang: '/../../../../etc/secret' }, 404],
  ])('never reads outside the media folders: %s', async (_label, parameters, status) => {
    env.files.set('/etc/secret.srt', Buffer.from('secret'))
    env.files.set(`/etc/sorci${E_GRAVE_NFD}re.srt`, Buffer.from('secret'))
    env.files.set(`/etc/sorci${E_GRAVE_NFC}re.srt`, Buffer.from('secret'))
    const response = await externalSubtitlesGet(request('/api/subtitles/external', parameters))

    expect(response.status).toBe(status)
    expect(env.diskCalls).not.toContain('readFile')
  })
})
