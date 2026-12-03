/**
 * Decode path selection and the fallback between paths (TRANSCODAGE-4).
 * Pure logic: no FFmpeg process is started.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  selectVideoPaths,
  runVideoPaths,
  describeFailure,
  isHevcCodec,
  exceedsMaxOutputWidth,
  MAX_OUTPUT_WIDTH,
} from '@/lib/transcoding/video-paths'
import type { VideoPath, VideoPathId } from '@/lib/transcoding/video-paths'
import { FFmpegExitError, TranscodeAbortedError } from '@/lib/transcoding/errors'

const VAAPI_DECODER_ARGS = ['-hwaccel', 'vaapi', '-hwaccel_device', '/dev/dri/renderD128', '-hwaccel_output_format', 'vaapi']

// The paths in use before TRANSCODAGE-4, copied from the former inline code.
const TODAY_HEVC_VAAPI = {
  decoderArgs: ['-init_hw_device', 'vaapi=va:/dev/dri/renderD128', '-filter_hw_device', 'va'],
  videoFilter: 'format=nv12,hwupload',
}
const TODAY_H264_VAAPI = { decoderArgs: VAAPI_DECODER_ARGS, videoFilter: 'format=nv12|vaapi,hwupload' }
const TODAY_NO_VAAPI = { decoderArgs: [], videoFilter: 'format=yuv420p' }

const decodeSide = (p: VideoPath) => ({ decoderArgs: p.decoderArgs, videoFilter: p.videoFilter })

describe('selectVideoPaths', () => {
  it('HEVC + VAAPI: GPU decode first, then today\'s CPU decode', () => {
    for (const codec of ['hevc', 'h265']) {
      const paths = selectVideoPaths({ acceleration: 'vaapi', hardwareDecoderArgs: VAAPI_DECODER_ARGS, sourceCodec: codec })
      expect(paths.map(p => p.id)).toEqual(['vaapi-hevc-gpu-decode', 'vaapi-hevc-cpu-decode'])
      expect(decodeSide(paths[0])).toEqual({
        decoderArgs: [
          '-init_hw_device', 'vaapi=va:/dev/dri/renderD128',
          '-hwaccel', 'vaapi',
          '-hwaccel_device', 'va',
          '-hwaccel_output_format', 'vaapi',
          '-filter_hw_device', 'va',
        ],
        videoFilter: 'scale_vaapi=format=nv12',
      })
      expect(decodeSide(paths[1])).toEqual(TODAY_HEVC_VAAPI)
    }
  })

  it('H.264 (or any non-HEVC codec) + VAAPI: one path, unchanged', () => {
    for (const codec of ['h264', 'mpeg4', 'vp9', 'unknown']) {
      const paths = selectVideoPaths({ acceleration: 'vaapi', hardwareDecoderArgs: VAAPI_DECODER_ARGS, sourceCodec: codec })
      expect(paths).toHaveLength(1)
      expect(decodeSide(paths[0])).toEqual(TODAY_H264_VAAPI)
    }
  })

  it('no VAAPI: one path, unchanged, whatever the codec', () => {
    for (const acceleration of ['videotoolbox', 'qsv', 'none'] as const) {
      for (const codec of ['hevc', 'h264']) {
        const paths = selectVideoPaths({ acceleration, hardwareDecoderArgs: ['-hwaccel', 'x'], sourceCodec: codec })
        expect(paths).toHaveLength(1)
        expect(decodeSide(paths[0])).toEqual(TODAY_NO_VAAPI)
      }
    }
  })

  it('isHevcCodec matches what the former code accepted', () => {
    expect(isHevcCodec('hevc')).toBe(true)
    expect(isHevcCodec('h265')).toBe(true)
    expect(isHevcCodec('h264')).toBe(false)
  })
})

describe('selectVideoPaths: 1080p cap (TRANSCODAGE-3)', () => {
  // Filters validated on the NAS on 2026-12-03 (software-filter excepted).
  // Only the paths that existed before HDR support (TRANSCODAGE-5).
  const CAPPED: Partial<Record<VideoPathId, string>> = {
    'vaapi-hevc-gpu-decode': 'scale_vaapi=w=1920:h=-2:format=nv12',
    'vaapi-hevc-cpu-decode': 'format=nv12,hwupload,scale_vaapi=w=1920:h=-2:format=nv12',
    'vaapi-gpu-decode': 'format=nv12|vaapi,hwupload,scale_vaapi=w=1920:h=-2:format=nv12',
    'software-filter': 'scale=1920:-2,format=yuv420p',
  }
  const TODAY: Partial<Record<VideoPathId, string>> = {
    'vaapi-hevc-gpu-decode': 'scale_vaapi=format=nv12',
    'vaapi-hevc-cpu-decode': 'format=nv12,hwupload',
    'vaapi-gpu-decode': 'format=nv12|vaapi,hwupload',
    'software-filter': 'format=yuv420p',
  }
  const CASES = [
    { acceleration: 'vaapi' as const, sourceCodec: 'hevc', ids: ['vaapi-hevc-gpu-decode', 'vaapi-hevc-cpu-decode'] },
    { acceleration: 'vaapi' as const, sourceCodec: 'h264', ids: ['vaapi-gpu-decode'] },
    { acceleration: 'vaapi' as const, sourceCodec: 'av1', ids: ['vaapi-gpu-decode'] },
    { acceleration: 'none' as const, sourceCodec: 'hevc', ids: ['software-filter'] },
  ]

  const select = (c: typeof CASES[number], sourceWidth?: number) =>
    selectVideoPaths({ acceleration: c.acceleration, hardwareDecoderArgs: VAAPI_DECODER_ARGS, sourceCodec: c.sourceCodec, sourceWidth })

  it('the cap is 1920', () => {
    expect(MAX_OUTPUT_WIDTH).toBe(1920)
  })

  it('width 3840: every path scales down to 1920 wide', () => {
    for (const c of CASES) {
      const paths = select(c, 3840)
      expect(paths.map(p => p.id)).toEqual(c.ids)
      for (const p of paths) {
        expect(p.videoFilter).toBe(CAPPED[p.id])
        expect(p.description).toContain('scaled to 1920 wide')
      }
    }
  })

  it('width 1921: just over the cap, scaled', () => {
    for (const c of CASES) {
      for (const p of select(c, 1921)) expect(p.videoFilter).toBe(CAPPED[p.id])
    }
  })

  it('widths 1920, 1280 and unknown: paths identical to today, filter and decoder included', () => {
    for (const c of CASES) {
      const today = select(c)
      for (const width of [1920, 1280, undefined, NaN, 0]) {
        const paths = select(c, width)
        expect(paths).toEqual(today)
        for (const p of paths) expect(p.videoFilter).toBe(TODAY[p.id])
      }
    }
  })

  it('the cap only changes the filter, never the decoder arguments or the order', () => {
    for (const c of CASES) {
      const capped = select(c, 3840)
      const today = select(c, 1280)
      expect(capped.map(p => [p.id, p.decoderArgs])).toEqual(today.map(p => [p.id, p.decoderArgs]))
    }
  })

  it('exceedsMaxOutputWidth', () => {
    expect(exceedsMaxOutputWidth(3840)).toBe(true)
    expect(exceedsMaxOutputWidth(1921)).toBe(true)
    expect(exceedsMaxOutputWidth(1920)).toBe(false)
    expect(exceedsMaxOutputWidth(undefined)).toBe(false)
    expect(exceedsMaxOutputWidth(Infinity)).toBe(false)
  })
})

describe('describeFailure', () => {
  it('uses the end of FFmpeg\'s output on one line', () => {
    const error = new FFmpegExitError('Single-pass', 1, 'frame=1\n[hevc @ 0x1] Failed setup for format vaapi: hwaccel initialisation returned error.\n')
    expect(describeFailure(error)).toBe('frame=1 [hevc @ 0x1] Failed setup for format vaapi: hwaccel initialisation returned error.')
  })

  it('falls back to the message and keeps only the end of long output', () => {
    expect(describeFailure(new Error('spawn ENOENT'))).toBe('spawn ENOENT')
    const long = describeFailure(new FFmpegExitError('x', 1, 'a'.repeat(500) + 'END'), 50)
    expect(long.endsWith('END')).toBe(true)
    expect(long.length).toBe(51)
  })
})

describe('runVideoPaths', () => {
  const twoPaths = selectVideoPaths({ acceleration: 'vaapi', hardwareDecoderArgs: VAAPI_DECODER_ARGS, sourceCodec: 'hevc' })

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  it('stops at the first path that succeeds', async () => {
    const run = vi.fn().mockResolvedValue(undefined)
    const cleanup = vi.fn()
    const used = await runVideoPaths(twoPaths, { run, cleanupPartialOutput: cleanup, isAborted: () => false })
    expect(used.id).toBe('vaapi-hevc-gpu-decode')
    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith(twoPaths[0], false)
    expect(cleanup).not.toHaveBeenCalled()
  })

  it('first path fails: cleans up, then runs the second path as the last one', async () => {
    const calls: string[] = []
    const run = vi.fn(async (p: VideoPath, isLast: boolean) => {
      calls.push(`run:${p.id}:${isLast}`)
      if (p.id === 'vaapi-hevc-gpu-decode') throw new FFmpegExitError('Single-pass', 1, 'Failed setup for format vaapi')
    })
    const cleanup = vi.fn(async () => { calls.push('cleanup') })
    const used = await runVideoPaths(twoPaths, { run, cleanupPartialOutput: cleanup, isAborted: () => false })
    expect(used.id).toBe('vaapi-hevc-cpu-decode')
    expect(calls).toEqual(['run:vaapi-hevc-gpu-decode:false', 'cleanup', 'run:vaapi-hevc-cpu-decode:true'])
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('Reason: Failed setup for format vaapi'))
  })

  it('interrupted on purpose during the first path: no second attempt', async () => {
    let aborted = false
    const run = vi.fn(async () => {
      aborted = true // the job is cancelled, FFmpeg gets killed
      throw new FFmpegExitError('Single-pass', 255, 'Exiting normally, received signal 15.')
    })
    const cleanup = vi.fn()
    await expect(runVideoPaths(twoPaths, { run, cleanupPartialOutput: cleanup, isAborted: () => aborted }))
      .rejects.toBeInstanceOf(TranscodeAbortedError)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('a TranscodeAbortedError is passed through without a second attempt', async () => {
    const run = vi.fn().mockRejectedValue(new TranscodeAbortedError())
    await expect(runVideoPaths(twoPaths, { run, cleanupPartialOutput: vi.fn(), isAborted: () => true }))
      .rejects.toBeInstanceOf(TranscodeAbortedError)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('the last path\'s error is rethrown as is', async () => {
    const lastError = new FFmpegExitError('Vidéo (séquentiel)', 1, 'boom')
    const run = vi.fn()
      .mockRejectedValueOnce(new Error('gpu'))
      .mockRejectedValueOnce(lastError)
    await expect(runVideoPaths(twoPaths, { run, cleanupPartialOutput: vi.fn(), isAborted: () => false }))
      .rejects.toBe(lastError)
  })

  it('a single path behaves as before: one run, error rethrown', async () => {
    const single = selectVideoPaths({ acceleration: 'vaapi', hardwareDecoderArgs: VAAPI_DECODER_ARGS, sourceCodec: 'h264' })
    const error = new Error('fail')
    const run = vi.fn().mockRejectedValue(error)
    const cleanup = vi.fn()
    await expect(runVideoPaths(single, { run, cleanupPartialOutput: cleanup, isAborted: () => false })).rejects.toBe(error)
    expect(run).toHaveBeenCalledWith(single[0], true)
    expect(cleanup).not.toHaveBeenCalled()
  })
})
