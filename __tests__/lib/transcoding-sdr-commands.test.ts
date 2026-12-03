/**
 * Non-HDR commands are frozen (TRANSCODAGE-5).
 *
 * The fixture `__tests__/fixtures/transcode-commands-sdr.json` holds every
 * FFmpeg command that transcodeFile produced BEFORE HDR support (commit
 * 5a4d165), and whether the conversion ended done or failed, for each
 * combination of acceleration, codec, width, number of audio tracks and
 * failure scenario (675 cases). It was generated once from that code and
 * must not be regenerated from newer code: its purpose is to prove that a file
 * that is not PQ HDR still gets exactly the same commands.
 *
 * ffprobe and FFmpeg are simulated, as in transcoding-hevc-fallback.test.ts.
 */

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { EventEmitter } from 'events'
import { mkdtemp, rm, readdir, writeFile, readFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import type { TranscodeJob } from '@/lib/transcoding/types'

// ─── Simulated environment ─────────────────────────────────────────────────

const probe = { codec: 'hevc', audioCount: 1, width: '', transfer: '' }

/**
 * Answers the ffprobe calls. The width query is answered in the format it
 * asks for: bare CSV (code before HDR support) or key=value (current code).
 */
function ffprobeOutput(command: string): string {
  if (command.includes('format=duration')) return '120\n'
  if (command.includes('-show_streams')) {
    const streams: Array<Record<string, unknown>> = [{ codec_type: 'video', codec_name: probe.codec }]
    for (let i = 0; i < probe.audioCount; i++) {
      streams.push({ codec_type: 'audio', codec_name: 'aac', channels: 2, tags: { language: 'fre' } })
    }
    return JSON.stringify({ streams })
  }
  if (command.includes('r_frame_rate')) return '24/1\n'
  if (command.includes('stream=width')) {
    if (!command.includes('noprint_wrappers')) return probe.width ? `${probe.width}\n` : ''
    const lines: string[] = []
    if (probe.width) lines.push(`width=${probe.width}`)
    lines.push(`color_transfer=${probe.transfer || 'unknown'}`)
    return lines.join('\n') + '\n'
  }
  if (command.includes('codec_name')) return `${probe.codec}\n`
  return ''
}

vi.mock('child_process', () => ({
  exec: (
    command: string,
    optionsOrCallback: unknown,
    maybeCallback?: (error: Error | null, result: { stdout: string; stderr: string }) => void,
  ) => {
    const callback = typeof optionsOrCallback === 'function'
      ? (optionsOrCallback as typeof maybeCallback)
      : maybeCallback
    callback?.(null, { stdout: ffprobeOutput(command), stderr: '' })
  },
  spawn: (_cmd: string, args: string[]) => spawnMock(args),
}))

/** What hardware detection returns for each acceleration (as on the NAS for VAAPI). */
const HARDWARE: Record<string, { decoderArgs: string[]; encoderArgs: string[] }> = {
  vaapi: {
    decoderArgs: ['-hwaccel', 'vaapi', '-hwaccel_device', '/dev/dri/renderD128', '-hwaccel_output_format', 'vaapi'],
    encoderArgs: [
      '-c:v', 'h264_vaapi', '-rc_mode', 'CQP', '-global_quality', '25', '-async_depth', '4',
      '-compression_level', '1', '-profile:v', 'main', '-level', '4.1', '-low_power', '0',
    ],
  },
  qsv: {
    decoderArgs: ['-hwaccel', 'qsv', '-hwaccel_device', '/dev/dri/renderD128'],
    encoderArgs: ['-c:v', 'h264_qsv', '-preset', 'medium'],
  },
  none: {
    decoderArgs: [],
    encoderArgs: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23'],
  },
}

const hardware = { acceleration: 'vaapi', decoderArgs: HARDWARE.vaapi.decoderArgs, encoderArgs: HARDWARE.vaapi.encoderArgs }

vi.mock('@/lib/hardware-detection', () => ({
  detectHardwareCapabilities: async () => hardware,
}))

vi.mock('@/lib/transcoding/db-sync', () => ({
  markAsTranscoded: async () => true,
  syncTranscodedStatus: async () => undefined,
}))

let runs: string[][] = []
let outputDir = ''
let behaviour: (args: string[], runIndex: number) => number = () => 0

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
  runs.push(args)
  void (async () => {
    // Let the caller attach its listeners before anything is emitted.
    await new Promise(resolve => setImmediate(resolve))
    const code = behaviour(args, runIndex)
    if (code === 0) await writeHlsOutputs(args)
    else proc.stderr.emit('data', Buffer.from('simulated failure\n'))
    proc.emit('close', code)
  })()
  return proc
}

// ─── Combinations ──────────────────────────────────────────────────────────

const ACCELERATIONS = ['vaapi', 'qsv', 'none']
const CODECS = ['hevc', 'h265', 'h264', 'av1', 'vp9']
const WIDTHS = ['3840', '1921', '1920', '1280', '']
const AUDIO_COUNTS = [0, 1, 2]

/** Count of HLS outputs in one command: more than one means a single-pass run. */
const outputCount = (args: string[]) => args.filter(a => a === '-hls_segment_filename').length

const SCENARIOS: Record<string, (args: string[], runIndex: number) => number> = {
  /** Every run succeeds. */
  ok: () => 0,
  /** The first run fails (HEVC: GPU decode fails, then the fallback). */
  firstFails: (_args, runIndex) => (runIndex === 0 ? 1 : 0),
  /** Every single-pass run fails: sequential fallback. */
  singlePassFails: (args) => (outputCount(args) > 1 ? 1 : 0),
}

interface CommandCase {
  acceleration: string
  codec: string
  width: string
  audioCount: number
  scenario: string
}

function caseKey(c: CommandCase): string {
  return `${c.acceleration}|${c.codec}|${c.width || 'unknown'}|audio=${c.audioCount}|${c.scenario}`
}

function allCases(): CommandCase[] {
  const cases: CommandCase[] = []
  for (const acceleration of ACCELERATIONS)
    for (const codec of CODECS)
      for (const width of WIDTHS)
        for (const audioCount of AUDIO_COUNTS)
          for (const scenario of Object.keys(SCENARIOS))
            cases.push({ acceleration, codec, width, audioCount, scenario })
  return cases
}

function makeJob(): TranscodeJob {
  return {
    id: 'job-sdr',
    filepath: '/films/Film (2025).mkv',
    filename: 'Film (2025).mkv',
    outputDir,
    status: 'transcoding',
    progress: 0,
    priority: 0,
    addedAt: new Date().toISOString(),
  } as TranscodeJob
}

interface CaseResult {
  /** Every FFmpeg command, in order, output folder anonymised. */
  commands: string[][]
  /** How transcodeFile ended. */
  outcome: 'done' | 'failed'
}

/** Runs transcodeFile for one case and records its FFmpeg commands. */
async function commandsFor(c: CommandCase, transfer: string): Promise<CaseResult> {
  const { transcodeFile } = await import('@/lib/transcoding/ffmpeg-executor')
  for (const f of await readdir(outputDir)) await rm(path.join(outputDir, f), { force: true })
  runs = []
  probe.codec = c.codec
  probe.width = c.width
  probe.audioCount = c.audioCount
  probe.transfer = transfer
  hardware.acceleration = c.acceleration
  hardware.decoderArgs = HARDWARE[c.acceleration].decoderArgs
  hardware.encoderArgs = HARDWARE[c.acceleration].encoderArgs
  behaviour = SCENARIOS[c.scenario]
  let outcome: CaseResult['outcome'] = 'done'
  try {
    await transcodeFile(makeJob(), { setActiveProcess: () => undefined })
  } catch {
    outcome = 'failed'
  }
  return { commands: runs.map(args => args.map(a => a.split(outputDir).join('<out>'))), outcome }
}

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'transcode-commands-sdr.json')

/** The fixture stores each distinct command once; cases refer to them by index. */
interface Fixture {
  commands: string[][]
  cases: Record<string, { runs: number[]; outcome: CaseResult['outcome'] }>
}

async function loadFixture(): Promise<Record<string, CaseResult>> {
  const raw = JSON.parse(await readFile(FIXTURE, 'utf-8')) as Fixture
  const expanded: Record<string, CaseResult> = {}
  for (const [key, c] of Object.entries(raw.cases)) {
    expanded[key] = { commands: c.runs.map(i => raw.commands[i]), outcome: c.outcome }
  }
  return expanded
}

describe('transcodeFile: commands of non-HDR files are unchanged by TRANSCODAGE-5', () => {
  beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    outputDir = await mkdtemp(path.join(tmpdir(), 'leon-sdr-'))
  })

  afterAll(async () => {
    vi.restoreAllMocks()
    await rm(outputDir, { recursive: true, force: true })
  })

  it('the fixture covers every combination', async () => {
    const fixture = await loadFixture()
    expect(Object.keys(fixture).sort()).toEqual(allCases().map(caseKey).sort())
  })

  // Transfer values that are not PQ: absent, SDR, HLG (not covered by
  // TRANSCODAGE-5), unknown, and a value ffprobe could print in any case.
  for (const transfer of ['', 'bt709', 'arib-std-b67', 'unknown', 'SMPTE170M']) {
    it(`transfer "${transfer || 'absent'}": every command identical to the code before HDR support`, async () => {
      const fixture = await loadFixture()
      const cases = allCases()
      for (const c of cases) {
        expect(await commandsFor(c, transfer), caseKey(c)).toEqual(fixture[caseKey(c)])
      }
    }, 60_000)
  }
})
