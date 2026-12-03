/**
 * HDR tone mapping (TRANSCODAGE-5): detection of PQ sources, choice of the
 * decode paths, exact filter chains, and the OpenCL to CPU fallback inside
 * transcodeFile. ffprobe and FFmpeg are simulated.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'events'
import { mkdtemp, rm, readdir, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import { isPqTransfer, PQ_TRANSFER, selectVideoPaths } from '@/lib/transcoding/video-paths'
import type { VideoPathInput } from '@/lib/transcoding/video-paths'
import type { TranscodeJob } from '@/lib/transcoding/types'

// ─── Simulated environment ─────────────────────────────────────────────────

const probe = { codec: 'hevc', audioCount: 1, formatOutput: '', formatFails: false }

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
      const streams: Array<Record<string, unknown>> = [{ codec_type: 'video', codec_name: probe.codec }]
      for (let i = 0; i < probe.audioCount; i++) {
        streams.push({ codec_type: 'audio', codec_name: 'eac3', channels: 6, tags: { language: 'eng' } })
      }
      stdout = JSON.stringify({ streams })
    } else if (command.includes('r_frame_rate')) stdout = '24000/1001\n'
    else if (command.includes('stream=width,color_transfer')) {
      if (probe.formatFails) {
        callback?.(new Error('ffprobe: Invalid data found when processing input'), { stdout: '', stderr: '' })
        return
      }
      stdout = probe.formatOutput
    } else if (command.includes('codec_name')) stdout = `${probe.codec}\n`
    callback?.(null, { stdout, stderr: '' })
  },
  spawn: (_cmd: string, args: string[]) => spawnMock(args),
}))

// The exact settings returned by hardware detection on the NAS (VAAPI branch).
const NAS_ENCODER_ARGS = [
  '-c:v', 'h264_vaapi', '-rc_mode', 'CQP', '-global_quality', '25', '-async_depth', '4',
  '-compression_level', '1', '-profile:v', 'main', '-level', '4.1', '-low_power', '0',
]
const VAAPI_DECODER_ARGS = ['-hwaccel', 'vaapi', '-hwaccel_device', '/dev/dri/renderD128', '-hwaccel_output_format', 'vaapi']
const hardware = { acceleration: 'vaapi' as string, decoderArgs: VAAPI_DECODER_ARGS, encoderArgs: NAS_ENCODER_ARGS }

vi.mock('@/lib/hardware-detection', () => ({
  detectHardwareCapabilities: async () => hardware,
}))

vi.mock('@/lib/transcoding/db-sync', () => ({
  markAsTranscoded: async () => true,
  syncTranscodedStatus: async () => undefined,
}))

interface FFmpegRun {
  args: string[]
  filesAtStart: string[]
}

let runs: FFmpegRun[] = []
let outputDir = ''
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
  const proc = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), pid: 2000 + runs.length })
  const runIndex = runs.length
  void (async () => {
    const filesAtStart = await readdir(outputDir)
    runs.push({ args, filesAtStart })
    const code = await behaviour(args, runIndex)
    if (code === 0) await writeHlsOutputs(args)
    else proc.stderr.emit('data', Buffer.from('[AVHWDeviceContext @ 0x55] Failed to get number of OpenCL platforms: -1001.\nDevice creation failed: -19.\n'))
    proc.emit('close', code)
  })()
  return proc
}

// ─── Expected chains (validated on the NAS on 2026-12-03) ──────────────────

const OPENCL_DECODER_ARGS = [
  '-init_hw_device', 'vaapi=va:/dev/dri/renderD128',
  '-init_hw_device', 'opencl=ocl@va',
  '-filter_hw_device', 'ocl',
  '-hwaccel', 'vaapi', '-hwaccel_device', 'va', '-hwaccel_output_format', 'vaapi',
]
const OPENCL_FILTER_CAPPED =
  'scale_vaapi=w=1920:h=-2:format=p010,hwmap=derive_device=opencl,' +
  'tonemap_opencl=tonemap=hable:desat=0:t=bt709:m=bt709:p=bt709:format=nv12,' +
  'hwmap=derive_device=vaapi:reverse=1'
const OPENCL_FILTER_KEPT =
  'scale_vaapi=format=p010,hwmap=derive_device=opencl,' +
  'tonemap_opencl=tonemap=hable:desat=0:t=bt709:m=bt709:p=bt709:format=nv12,' +
  'hwmap=derive_device=vaapi:reverse=1'

const CPU_DECODER_ARGS = ['-init_hw_device', 'vaapi=va:/dev/dri/renderD128', '-filter_hw_device', 'va']
const CPU_FILTER_CAPPED =
  'zscale=w=1920:h=-2,zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,' +
  'tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,format=nv12,hwupload'
const CPU_FILTER_KEPT =
  'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,' +
  'tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,format=nv12,hwupload'

const filterOf = (args: string[]) => args[args.indexOf('-vf') + 1]
const isOpencl = (args: string[]) => filterOf(args).includes('tonemap_opencl')
const isCpuTonemap = (args: string[]) => filterOf(args).startsWith('zscale')
const isSinglePass = (args: string[]) => args.includes('0:v:0') && args.includes('0:a:0')

// ─── Detection ─────────────────────────────────────────────────────────────

describe('parseVideoFormat: width and transfer from one ffprobe call', () => {
  const load = async () => (await import('@/lib/transcoding/ffmpeg-executor')).parseVideoFormat

  it('PQ (HDR10, HDR10+, Dolby Vision with an HDR10 base)', async () => {
    const parse = await load()
    expect(parse('width=3840\ncolor_transfer=smpte2084\n')).toEqual({ width: 3840, transfer: 'smpte2084' })
    expect(isPqTransfer(parse('width=3840\ncolor_transfer=smpte2084\n').transfer)).toBe(true)
  })

  it('HLG is read but is not PQ', async () => {
    const parse = await load()
    const format = parse('width=3840\ncolor_transfer=arib-std-b67\n')
    expect(format).toEqual({ width: 3840, transfer: 'arib-std-b67' })
    expect(isPqTransfer(format.transfer)).toBe(false)
  })

  it('SDR, absent or unknown transfer: not PQ', async () => {
    const parse = await load()
    expect(parse('width=1920\ncolor_transfer=bt709\n')).toEqual({ width: 1920, transfer: 'bt709' })
    expect(parse('width=1920\ncolor_transfer=unknown\n')).toEqual({ width: 1920, transfer: undefined })
    expect(parse('width=1920\n')).toEqual({ width: 1920, transfer: undefined })
    expect(parse('')).toEqual({ width: undefined, transfer: undefined })
  })

  it('unexpected output is treated as unknown, never as HDR', async () => {
    const parse = await load()
    expect(parse('3840,smpte2084\n')).toEqual({ width: undefined, transfer: undefined })
    expect(parse('width=N/A\ncolor_transfer=\n')).toEqual({ width: undefined, transfer: undefined })
    expect(parse('width=-1\ncolor_transfer=smpte 2084\n')).toEqual({ width: undefined, transfer: undefined })
    expect(parse('Invalid data found when processing input\n')).toEqual({ width: undefined, transfer: undefined })
  })

  it('tolerates CRLF, spaces and case; keeps the first stream only', async () => {
    const parse = await load()
    expect(parse('width=3840\r\ncolor_transfer=SMPTE2084\r\n')).toEqual({ width: 3840, transfer: 'smpte2084' })
    expect(parse(' width = 3840 \ncolor_transfer=smpte2084\nwidth=720\ncolor_transfer=bt709\n'))
      .toEqual({ width: 3840, transfer: 'smpte2084' })
  })

  it('isPqTransfer', () => {
    expect(PQ_TRANSFER).toBe('smpte2084')
    expect(isPqTransfer('smpte2084')).toBe(true)
    expect(isPqTransfer(' SMPTE2084 ')).toBe(true)
    for (const other of ['arib-std-b67', 'bt709', 'bt2020-10', 'smpte428', 'unknown', '', undefined]) {
      expect(isPqTransfer(other)).toBe(false)
    }
  })
})

// ─── Path selection ────────────────────────────────────────────────────────

describe('selectVideoPaths: PQ HDR sources (TRANSCODAGE-5)', () => {
  const select = (input: Partial<VideoPathInput>) => selectVideoPaths({
    acceleration: 'vaapi',
    hardwareDecoderArgs: VAAPI_DECODER_ARGS,
    sourceCodec: 'hevc',
    ...input,
  })

  it('HEVC HDR wider than 1920: OpenCL path, then CPU tone mapping, both scaled', () => {
    const paths = select({ sourceWidth: 3840, sourceTransfer: 'smpte2084' })
    expect(paths.map(p => p.id)).toEqual(['vaapi-hdr-opencl-tonemap', 'vaapi-hdr-cpu-tonemap'])
    expect(paths[0].decoderArgs).toEqual(OPENCL_DECODER_ARGS)
    expect(paths[0].videoFilter).toBe(OPENCL_FILTER_CAPPED)
    expect(paths[1].decoderArgs).toEqual(CPU_DECODER_ARGS)
    expect(paths[1].videoFilter).toBe(CPU_FILTER_CAPPED)
    expect(paths[0].description).toContain('scaled to 1920 wide')
  })

  it('HEVC HDR 1920 wide, narrower, or width unknown: same chains without the size change', () => {
    for (const sourceWidth of [1920, 1280, undefined]) {
      const paths = select({ sourceWidth, sourceTransfer: 'smpte2084' })
      expect(paths.map(p => p.videoFilter)).toEqual([OPENCL_FILTER_KEPT, CPU_FILTER_KEPT])
      expect(paths[0].decoderArgs).toEqual(OPENCL_DECODER_ARGS)
      expect(paths[1].decoderArgs).toEqual(CPU_DECODER_ARGS)
    }
  })

  it('"h265" is HEVC too', () => {
    expect(select({ sourceCodec: 'h265', sourceWidth: 3840, sourceTransfer: 'smpte2084' }).map(p => p.id))
      .toEqual(['vaapi-hdr-opencl-tonemap', 'vaapi-hdr-cpu-tonemap'])
  })

  it('AV1 (and any other codec) HDR: CPU tone mapping only', () => {
    for (const sourceCodec of ['av1', 'vp9', 'h264']) {
      const paths = select({ sourceCodec, sourceWidth: 3840, sourceTransfer: 'smpte2084' })
      expect(paths.map(p => p.id)).toEqual(['vaapi-hdr-cpu-tonemap'])
      expect(paths[0].decoderArgs).toEqual(CPU_DECODER_ARGS)
      expect(paths[0].videoFilter).toBe(CPU_FILTER_CAPPED)
    }
    expect(select({ sourceCodec: 'av1', sourceWidth: 1920, sourceTransfer: 'smpte2084' })[0].videoFilter).toBe(CPU_FILTER_KEPT)
  })

  it('HEVC not HDR (SDR, HLG, unknown): the paths of TRANSCODAGE-4 and 3, untouched', () => {
    const before = select({ sourceWidth: 3840 })
    expect(before.map(p => p.id)).toEqual(['vaapi-hevc-gpu-decode', 'vaapi-hevc-cpu-decode'])
    for (const sourceTransfer of ['bt709', 'arib-std-b67', 'unknown', '']) {
      expect(select({ sourceWidth: 3840, sourceTransfer })).toEqual(before)
    }
  })

  it('without VAAPI, HDR changes nothing (no tone mapping chain exists there)', () => {
    const paths = select({ acceleration: 'none', sourceWidth: 3840, sourceTransfer: 'smpte2084' })
    expect(paths).toEqual(select({ acceleration: 'none', sourceWidth: 3840 }))
    expect(paths.map(p => p.id)).toEqual(['software-filter'])
  })

  it('each call returns fresh argument arrays', () => {
    const a = select({ sourceTransfer: 'smpte2084' })
    a[0].decoderArgs.push('-mutated')
    expect(select({ sourceTransfer: 'smpte2084' })[0].decoderArgs).toEqual(OPENCL_DECODER_ARGS)
  })
})

// ─── transcodeFile ─────────────────────────────────────────────────────────

describe('transcodeFile: PQ HDR sources (TRANSCODAGE-5)', () => {
  const DUNE = '/leon/media/films/Dune.2.mkv'

  function makeJob(): TranscodeJob {
    return {
      id: 'job-hdr',
      filepath: DUNE,
      filename: 'Dune.2.mkv',
      outputDir,
      status: 'transcoding',
      progress: 0,
      priority: 0,
      addedAt: new Date().toISOString(),
    } as TranscodeJob
  }

  const loadExecutor = () => import('@/lib/transcoding/ffmpeg-executor')

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    outputDir = await mkdtemp(path.join(tmpdir(), 'leon-hdr-'))
    runs = []
    probe.codec = 'hevc'
    probe.audioCount = 1
    probe.formatOutput = 'width=3840\ncolor_transfer=smpte2084\n'
    probe.formatFails = false
    hardware.acceleration = 'vaapi'
    behaviour = async () => 0
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(outputDir, { recursive: true, force: true })
  })

  it('Dune 2 (HEVC 10-bit, 3840, PQ, one audio track): full command on the OpenCL path', async () => {
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(1)
    expect(runs[0].args).toEqual([
      ...OPENCL_DECODER_ARGS,
      '-i', DUNE,
      '-map', '0:v:0',
      '-map_metadata', '-1',
      '-vf', OPENCL_FILTER_CAPPED,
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
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('HDR source: PQ'))
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[vaapi-hdr-opencl-tonemap]'))
    expect(await readdir(outputDir)).toContain('.done')
  })

  it('OpenCL path fails: partial files removed, then CPU tone mapping, same encoder', async () => {
    behaviour = async (args) => {
      if (isOpencl(args)) {
        await writeFile(path.join(outputDir, 'video_segment0.ts'), 'partial')
        await writeFile(path.join(outputDir, 'video.m3u8'), '#EXTM3U\n')
        return 1
      }
      return 0
    }
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs).toHaveLength(2)
    expect(isOpencl(runs[0].args) && isSinglePass(runs[0].args)).toBe(true)
    expect(isCpuTonemap(runs[1].args) && isSinglePass(runs[1].args)).toBe(true)
    expect(runs[1].args.slice(0, runs[1].args.indexOf('-i'))).toEqual(CPU_DECODER_ARGS)
    expect(filterOf(runs[1].args)).toBe(CPU_FILTER_CAPPED)
    expect(runs[1].args).toEqual(expect.arrayContaining(NAS_ENCODER_ARGS))
    expect(runs[1].filesAtStart.filter(f => f.endsWith('.ts') || f.endsWith('.m3u8'))).toEqual([])
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('falling back to vaapi-hdr-cpu-tonemap'))
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('OpenCL platforms'))
    expect(await readdir(outputDir)).toContain('.done')
  })

  it('OpenCL and CPU single-pass fail: CPU sequential fallback, video then audio', async () => {
    behaviour = async (args) => (isSinglePass(args) ? 1 : 0)
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs.map(r => [isOpencl(r.args) ? 'opencl' : isCpuTonemap(r.args) ? 'cpu' : 'audio', isSinglePass(r.args)])).toEqual([
      ['opencl', true],
      ['cpu', true],
      ['cpu', false],
      ['audio', false],
    ])
  })

  it('interrupted on purpose during the OpenCL attempt: no CPU attempt follows', async () => {
    let aborted = false
    behaviour = async () => { aborted = true; return 255 }
    const { transcodeFile, TranscodeAbortedError } = await loadExecutor()
    await expect(transcodeFile(makeJob(), { setActiveProcess: () => undefined, isAborted: () => aborted }))
      .rejects.toBeInstanceOf(TranscodeAbortedError)
    expect(runs).toHaveLength(1)
    expect(isOpencl(runs[0].args)).toBe(true)
    expect(await readdir(outputDir)).not.toContain('.transcoding')
  })

  it('AV1 HDR: CPU tone mapping only, one attempt then its sequential fallback', async () => {
    probe.codec = 'av1'
    behaviour = async (args) => (isSinglePass(args) ? 1 : 0)
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })

    expect(runs.map(r => [isCpuTonemap(r.args) ? 'cpu' : 'audio', isSinglePass(r.args)])).toEqual([
      ['cpu', true],
      ['cpu', false],
      ['audio', false],
    ])
    expect(runs.some(r => isOpencl(r.args))).toBe(false)
  })

  it('HDR source 1920 wide: no size change on the OpenCL path', async () => {
    probe.formatOutput = 'width=1920\ncolor_transfer=smpte2084\n'
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })
    expect(filterOf(runs[0].args)).toBe(OPENCL_FILTER_KEPT)
  })

  it('HLG source: converted like any other HEVC file (GPU decode, no tone mapping)', async () => {
    probe.formatOutput = 'width=3840\ncolor_transfer=arib-std-b67\n'
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })
    expect(runs).toHaveLength(1)
    expect(filterOf(runs[0].args)).toBe('scale_vaapi=w=1920:h=-2:format=nv12')
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('HDR source'))
  })

  it('ffprobe fails on the format query: size kept, not treated as HDR', async () => {
    probe.formatFails = true
    const { transcodeFile } = await loadExecutor()
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })
    expect(runs).toHaveLength(1)
    expect(filterOf(runs[0].args)).toBe('scale_vaapi=format=nv12')
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('Video format detection failed'), expect.anything())
  })
})
