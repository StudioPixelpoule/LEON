/**
 * transcodeFile with HEVC GPU decoding and its fallback (TRANSCODAGE-4).
 * ffprobe and FFmpeg are simulated: each FFmpeg "run" either fails or writes
 * a minimal HLS output into a real temporary folder.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'events'
import { mkdtemp, rm, readdir, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import { KEYFRAME_INTERVAL_SECONDS, SEGMENT_DURATION_SECONDS } from '@/lib/transcoding/types'
import type { TranscodeJob } from '@/lib/transcoding/types'

// ─── Simulated environment ─────────────────────────────────────────────────

const probe: { codec: string; audioCount: number; width: string } = { codec: 'hevc', audioCount: 1, width: '' }

vi.mock('child_process', () => ({
  exec: (
    command: string,
    optionsOrCallback: unknown,
    maybeCallback?: (error: Error | null, result: { stdout: string; stderr: string }) => void,
  ) => {
    const callback = typeof optionsOrCallback === 'function'
      ? (optionsOrCallback as typeof maybeCallback)
      : maybeCallback
    let stdout = ''
    if (command.includes('format=duration')) stdout = '120\n'
    else if (command.includes('-show_streams')) {
      const streams = [{ codec_type: 'video', codec_name: probe.codec }]
      for (let i = 0; i < probe.audioCount; i++) {
        streams.push({ codec_type: 'audio', codec_name: 'aac', channels: 2, tags: { language: 'fre' } } as never)
      }
      stdout = JSON.stringify({ streams })
    } else if (command.includes('r_frame_rate')) stdout = '24/1\n'
    // key=value lines, as asked by detectVideoFormat (SDR: no PQ transfer)
    else if (command.includes('stream=width')) stdout = `${probe.width ? `width=${probe.width}\n` : ''}color_transfer=bt709\n`
    else if (command.includes('codec_name')) stdout = `${probe.codec}\n`
    callback?.(null, { stdout, stderr: '' })
  },
  spawn: (_cmd: string, args: string[]) => spawnMock(args),
}))

const VAAPI_ENCODER_ARGS = ['-c:v', 'h264_vaapi', '-rc_mode', 'CQP', '-global_quality', '25']
const VAAPI_DECODER_ARGS = ['-hwaccel', 'vaapi', '-hwaccel_device', '/dev/dri/renderD128', '-hwaccel_output_format', 'vaapi']
const hardware = { acceleration: 'vaapi' as string, decoderArgs: VAAPI_DECODER_ARGS, encoderArgs: VAAPI_ENCODER_ARGS }

vi.mock('@/lib/hardware-detection', () => ({
  detectHardwareCapabilities: async () => hardware,
}))

vi.mock('@/lib/transcoding/db-sync', () => ({
  markAsTranscoded: async () => true,
  syncTranscodedStatus: async () => undefined,
}))

interface FFmpegRun {
  /** FFmpeg arguments (after nice/ionice). */
  args: string[]
  /** Files in the output folder when this run started. */
  filesAtStart: string[]
}

let runs: FFmpegRun[] = []
let outputDir = ''
/** Decides the exit code of each run; may also write partial files first. */
let behaviour: (args: string[], runIndex: number) => Promise<number> = async () => 0

async function writeHlsOutputs(args: string[]): Promise<void> {
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '-hls_segment_filename') continue
    const segment = args[i + 1].replace('%d', '0')
    const playlist = args[i + 6]
    await writeFile(segment, 'x')
    await writeFile(playlist, `#EXTM3U\n${path.basename(segment)}\n#EXT-X-ENDLIST\n`)
  }
}

function spawnMock(fullArgs: string[]) {
  const args = fullArgs.slice(fullArgs.indexOf('ffmpeg') + 1)
  const proc = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), pid: 1000 + runs.length })
  const runIndex = runs.length
  void (async () => {
    const filesAtStart = await readdir(outputDir)
    runs.push({ args, filesAtStart })
    const code = await behaviour(args, runIndex)
    if (code === 0) await writeHlsOutputs(args)
    else proc.stderr.emit('data', Buffer.from(`[hevc @ 0x55] Failed setup for format vaapi: hwaccel initialisation returned error.\n`))
    proc.emit('close', code)
  })()
  return proc
}

/** Writes the start of an output, as a GPU attempt that dies part-way would. */
async function writePartialOutput(): Promise<void> {
  await writeFile(path.join(outputDir, 'video_segment0.ts'), 'partial')
  await writeFile(path.join(outputDir, 'video.m3u8'), '#EXTM3U\n')
}

// ─── Helpers ───────────────────────────────────────────────────────────────

const isGpuDecode = (args: string[]) => args.includes('-hwaccel') && args.includes('scale_vaapi=format=nv12')
const isCpuDecode = (args: string[]) => !args.includes('-hwaccel') && args.includes('format=nv12,hwupload')
const isSinglePass = (args: string[]) => args.includes('0:v:0') && args.includes('0:a:0')

function makeJob(): TranscodeJob {
  return {
    id: 'job-1',
    filepath: '/films/Film (2025).mkv',
    filename: 'Film (2025).mkv',
    outputDir,
    status: 'transcoding',
    progress: 0,
    priority: 0,
    addedAt: new Date().toISOString(),
  } as TranscodeJob
}

async function loadExecutor() {
  return import('@/lib/transcoding/ffmpeg-executor')
}

describe('transcodeFile: HEVC GPU decoding with CPU fallback', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    outputDir = await mkdtemp(path.join(tmpdir(), 'leon-hevc-'))
    runs = []
    probe.codec = 'hevc'
    probe.audioCount = 1
    probe.width = ''
    hardware.acceleration = 'vaapi'
    behaviour = async () => 0
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(outputDir, { recursive: true, force: true })
  })

  it('HEVC + VAAPI, GPU works: one single-pass run through the GPU', async () => {
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(1)
    expect(isGpuDecode(runs[0].args)).toBe(true)
    expect(isSinglePass(runs[0].args)).toBe(true)
    expect(runs[0].args).toEqual([
      '-init_hw_device', 'vaapi=va:/dev/dri/renderD128',
      '-hwaccel', 'vaapi', '-hwaccel_device', 'va', '-hwaccel_output_format', 'vaapi',
      '-filter_hw_device', 'va',
      '-i', '/films/Film (2025).mkv',
      '-map', '0:v:0',
      '-map_metadata', '-1',
      '-vf', 'scale_vaapi=format=nv12',
      ...VAAPI_ENCODER_ARGS,
      '-g', '48', '-keyint_min', '24', '-sc_threshold', '0',
      '-force_key_frames', 'expr:gte(t,n_forced*2)',
      '-f', 'hls', '-hls_time', '6', '-hls_list_size', '0', '-hls_segment_type', 'mpegts',
      '-hls_flags', 'independent_segments',
      '-hls_segment_filename', path.join(outputDir, 'video_segment%d.ts'),
      '-hls_playlist_type', 'vod', '-start_number', '0',
      path.join(outputDir, 'video.m3u8'),
      '-map', '0:a:0',
      '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000',
      '-f', 'hls', '-hls_time', '6', '-hls_list_size', '0', '-hls_segment_type', 'mpegts',
      '-hls_flags', 'independent_segments',
      '-hls_segment_filename', path.join(outputDir, 'audio_0_segment%d.ts'),
      '-hls_playlist_type', 'vod', '-start_number', '0',
      path.join(outputDir, 'audio_0.m3u8'),
    ])
    expect((await readdir(outputDir))).toContain('.done')
  })

  it('GPU attempt fails: partial files removed, then CPU single-pass', async () => {
    behaviour = async (args) => {
      if (isGpuDecode(args)) { await writePartialOutput(); return 1 }
      return 0
    }
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(2)
    expect(isGpuDecode(runs[0].args) && isSinglePass(runs[0].args)).toBe(true)
    expect(isCpuDecode(runs[1].args) && isSinglePass(runs[1].args)).toBe(true)
    expect(runs[1].filesAtStart.filter(f => f.endsWith('.ts') || f.endsWith('.m3u8'))).toEqual([])
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('Reason:'))
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('Failed setup for format vaapi'))
    expect((await readdir(outputDir))).toContain('.done')
  })

  it('GPU and CPU single-pass fail: CPU sequential fallback, as today', async () => {
    behaviour = async (args) => (isSinglePass(args) ? 1 : 0)
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs.map(r => [isGpuDecode(r.args) ? 'gpu' : isCpuDecode(r.args) ? 'cpu' : 'audio', isSinglePass(r.args)])).toEqual([
      ['gpu', true],
      ['cpu', true],
      ['cpu', false], // video pass
      ['audio', false], // audio pass
    ])
    expect(runs[2].args).toContain('-an')
    expect(runs[3].args).toContain('-vn')
  })

  it('file without audio: GPU first, then CPU', async () => {
    probe.audioCount = 0
    behaviour = async (args) => (isGpuDecode(args) ? 1 : 0)
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(2)
    expect(isGpuDecode(runs[0].args)).toBe(true)
    expect(isCpuDecode(runs[1].args)).toBe(true)
    for (const run of runs) expect(run.args.slice(run.args.indexOf('-i') + 2, run.args.indexOf('-i') + 6)).toEqual(['-map', '0:a?', '-map', '0:v:0'])
  })

  it('interrupted on purpose during the GPU attempt: nothing else starts', async () => {
    let aborted = false
    behaviour = async () => { aborted = true; return 255 }
    const { transcodeFile, TranscodeAbortedError } = await loadExecutor()
    await expect(transcodeFile(makeJob(), { setActiveProcess: () => undefined, isAborted: () => aborted }))
      .rejects.toBeInstanceOf(TranscodeAbortedError)
    expect(runs).toHaveLength(1)
    expect((await readdir(outputDir))).not.toContain('.transcoding')
  })

  it('H.264 + VAAPI: one path, command identical to before TRANSCODAGE-4', async () => {
    probe.codec = 'h264'
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(1)
    expect(runs[0].args.slice(0, runs[0].args.indexOf('-g'))).toEqual([
      ...VAAPI_DECODER_ARGS,
      '-i', '/films/Film (2025).mkv',
      '-map', '0:v:0',
      '-map_metadata', '-1',
      '-vf', 'format=nv12|vaapi,hwupload',
      ...VAAPI_ENCODER_ARGS,
    ])
  })

  it('H.264 + VAAPI single-pass fails: sequential fallback, no other decode path', async () => {
    probe.codec = 'h264'
    behaviour = async (args) => (isSinglePass(args) ? 1 : 0)
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(3)
    expect(runs.every(r => !r.args.includes('scale_vaapi=format=nv12'))).toBe(true)
  })

  it('HEVC without VAAPI: one path, software filter, unchanged', async () => {
    hardware.acceleration = 'none'
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(1)
    expect(runs[0].args.slice(0, 7)).toEqual(['-i', '/films/Film (2025).mkv', '-map', '0:v:0', '-map_metadata', '-1', '-vf'])
    expect(runs[0].args[7]).toBe('format=yuv420p')
  })
})

describe('transcodeFile: 1080p cap and full encoder (TRANSCODAGE-3)', () => {
  // The exact settings returned by hardware detection on the NAS (VAAPI branch).
  const NAS_ENCODER_ARGS = [
    '-c:v', 'h264_vaapi', '-rc_mode', 'CQP', '-global_quality', '25', '-async_depth', '4',
    '-compression_level', '1', '-profile:v', 'main', '-level', '4.1', '-low_power', '0',
  ]

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    outputDir = await mkdtemp(path.join(tmpdir(), 'leon-cap-'))
    runs = []
    probe.codec = 'hevc'
    probe.audioCount = 1
    probe.width = '3840'
    hardware.acceleration = 'vaapi'
    hardware.encoderArgs = NAS_ENCODER_ARGS
    behaviour = async () => 0
  })

  afterEach(async () => {
    hardware.encoderArgs = VAAPI_ENCODER_ARGS
    vi.restoreAllMocks()
    await rm(outputDir, { recursive: true, force: true })
  })

  it('HEVC 3840 wide, one audio track: full command through the GPU', async () => {
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(1)
    expect(runs[0].args).toEqual([
      '-init_hw_device', 'vaapi=va:/dev/dri/renderD128',
      '-hwaccel', 'vaapi', '-hwaccel_device', 'va', '-hwaccel_output_format', 'vaapi',
      '-filter_hw_device', 'va',
      '-i', '/films/Film (2025).mkv',
      '-map', '0:v:0',
      '-map_metadata', '-1',
      '-vf', 'scale_vaapi=w=1920:h=-2:format=nv12',
      ...NAS_ENCODER_ARGS,
      '-g', '48', '-keyint_min', '24', '-sc_threshold', '0',
      '-force_key_frames', 'expr:gte(t,n_forced*2)',
      '-f', 'hls', '-hls_time', '6', '-hls_list_size', '0', '-hls_segment_type', 'mpegts',
      '-hls_flags', 'independent_segments',
      '-hls_segment_filename', path.join(outputDir, 'video_segment%d.ts'),
      '-hls_playlist_type', 'vod', '-start_number', '0',
      path.join(outputDir, 'video.m3u8'),
      '-map', '0:a:0',
      '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000',
      '-f', 'hls', '-hls_time', '6', '-hls_list_size', '0', '-hls_segment_type', 'mpegts',
      '-hls_flags', 'independent_segments',
      '-hls_segment_filename', path.join(outputDir, 'audio_0_segment%d.ts'),
      '-hls_playlist_type', 'vod', '-start_number', '0',
      path.join(outputDir, 'audio_0.m3u8'),
    ])
    expect((await readdir(outputDir))).toContain('.done')
  })

  it('HEVC 3840, GPU decode fails: CPU fallback keeps the cap, same order as TRANSCODAGE-4', async () => {
    behaviour = async (args) => (args.includes('-hwaccel') ? 1 : 0)
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(2)
    expect(runs[0].args).toContain('scale_vaapi=w=1920:h=-2:format=nv12')
    expect(runs[1].args).not.toContain('-hwaccel')
    expect(runs[1].args).toContain('format=nv12,hwupload,scale_vaapi=w=1920:h=-2:format=nv12')
  })

  it('H.264 3840: VAAPI path with the cap', async () => {
    probe.codec = 'h264'
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(1)
    expect(runs[0].args[runs[0].args.indexOf('-vf') + 1]).toBe('format=nv12|vaapi,hwupload,scale_vaapi=w=1920:h=-2:format=nv12')
  })

  it('1920 wide, 1280 wide or width unknown: filter unchanged', async () => {
    const { transcodeFile } = await loadExecutor()
    for (const width of ['1920', '1280', '', 'N/A']) {
      probe.width = width
      runs = []
      await rm(outputDir, { recursive: true, force: true })
      await transcodeFile(makeJob(), { setActiveProcess: () => undefined })
      expect(runs[0].args[runs[0].args.indexOf('-vf') + 1]).toBe('scale_vaapi=format=nv12')
    }
  })

  it('master playlist does not announce a resolution', async () => {
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })
    const { readFile } = await import('fs/promises')
    const master = await readFile(path.join(outputDir, 'playlist.m3u8'), 'utf-8')
    expect(master).not.toMatch(/RESOLUTION=/)
  })
})

describe('transcodeFile: 6-second segments, keyframe every 2 seconds (TRANSCODAGE-2)', () => {
  const valuesAfter = (args: string[], flag: string) =>
    args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []))

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    outputDir = await mkdtemp(path.join(tmpdir(), 'leon-seg-'))
    runs = []
    probe.codec = 'h264'
    probe.audioCount = 2
    probe.width = '1920'
    hardware.acceleration = 'vaapi'
    behaviour = async () => 0
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(outputDir, { recursive: true, force: true })
  })

  it('segment length is 6 s, keyframe interval 2 s, and one is a whole multiple of the other', () => {
    expect(SEGMENT_DURATION_SECONDS).toBe(6)
    expect(KEYFRAME_INTERVAL_SECONDS).toBe(2)
    expect(Number.isInteger(SEGMENT_DURATION_SECONDS / KEYFRAME_INTERVAL_SECONDS)).toBe(true)
    expect(SEGMENT_DURATION_SECONDS % KEYFRAME_INTERVAL_SECONDS).toBe(0)
  })

  it('single pass with two audio tracks: hls_time 6 on all three outputs, GOP unchanged', async () => {
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(1)
    const args = runs[0].args
    expect(valuesAfter(args, '-hls_time')).toEqual(['6', '6', '6'])
    expect(valuesAfter(args, '-g')).toEqual(['48'])
    expect(valuesAfter(args, '-keyint_min')).toEqual(['24'])
    expect(valuesAfter(args, '-force_key_frames')).toEqual(['expr:gte(t,n_forced*2)'])
    expect(valuesAfter(args, '-hls_segment_filename')).toEqual([
      path.join(outputDir, 'video_segment%d.ts'),
      path.join(outputDir, 'audio_0_segment%d.ts'),
      path.join(outputDir, 'audio_1_segment%d.ts'),
    ])
  })

  it('sequential fallback: video and each audio pass use hls_time 6', async () => {
    behaviour = async (args) => (isSinglePass(args) ? 1 : 0)
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(4)
    for (const run of runs.slice(1)) {
      expect(valuesAfter(run.args, '-hls_time')).toEqual(['6'])
    }
    expect(valuesAfter(runs[1].args, '-g')).toEqual(['48'])
    expect(valuesAfter(runs[1].args, '-force_key_frames')).toEqual(['expr:gte(t,n_forced*2)'])
  })
})
