/**
 * transcodeFile and the manual pause (ADMIN-3A): no FFmpeg pass starts while
 * waitWhilePaused has not resolved. ffprobe and FFmpeg are simulated; each
 * FFmpeg run writes a minimal HLS output into a real temporary folder.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'events'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import type { TranscodeJob } from '@/lib/transcoding/types'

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
      stdout = JSON.stringify({ streams: [
        { codec_type: 'video', codec_name: 'h264' },
        { codec_type: 'audio', codec_name: 'aac', channels: 2, tags: { language: 'fre' } },
      ] })
    } else if (command.includes('r_frame_rate')) stdout = '24/1\n'
    else if (command.includes('stream=width')) stdout = 'width=1920\ncolor_transfer=bt709\n'
    else if (command.includes('codec_name')) stdout = 'h264\n'
    callback?.(null, { stdout, stderr: '' })
  },
  spawn: (_cmd: string, args: string[]) => spawnMock(args),
}))

vi.mock('@/lib/hardware-detection', () => ({
  detectHardwareCapabilities: async () => ({
    acceleration: 'none',
    decoderArgs: [],
    encoderArgs: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23'],
  }),
}))

vi.mock('@/lib/transcoding/db-sync', () => ({
  markAsTranscoded: async () => true,
  syncTranscodedStatus: async () => undefined,
}))

let spawned = 0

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
  spawned++
  const args = fullArgs.slice(fullArgs.indexOf('ffmpeg') + 1)
  const proc = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), pid: 2000 + spawned })
  void (async () => {
    await writeHlsOutputs(args)
    proc.emit('close', 0)
  })()
  return proc
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise<void>(resolve => setImmediate(resolve))
}

describe('transcodeFile: manual pause gate', () => {
  let outputDir = ''

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    outputDir = await mkdtemp(path.join(tmpdir(), 'leon-pause-'))
    spawned = 0
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(outputDir, { recursive: true, force: true })
  })

  it('starts no FFmpeg until the pause is lifted, then converts normally', async () => {
    const { transcodeFile } = await import('@/lib/transcoding/ffmpeg-executor')
    const job = {
      id: 'job-1',
      filepath: '/films/Film (2025).mkv',
      filename: 'Film (2025).mkv',
      outputDir,
      status: 'transcoding',
      progress: 0,
      priority: 0,
    } as TranscodeJob

    let lift: () => void = () => undefined
    const pause = new Promise<void>(resolve => { lift = resolve })
    let waits = 0
    const conversion = transcodeFile(job, {
      setActiveProcess: () => undefined,
      isAborted: () => false,
      waitWhilePaused: () => { waits++; return pause },
    })

    await vi.waitFor(() => expect(waits).toBe(1))
    await settle()
    expect(spawned).toBe(0)

    lift()
    await conversion
    expect(spawned).toBe(1)
  })

  it('aborted during the pause: no FFmpeg, the job reports the abort', async () => {
    const { transcodeFile } = await import('@/lib/transcoding/ffmpeg-executor')
    const { TranscodeAbortedError } = await import('@/lib/transcoding/errors')
    const job = {
      id: 'job-2',
      filepath: '/films/Film (2025).mkv',
      filename: 'Film (2025).mkv',
      outputDir,
      status: 'transcoding',
      progress: 0,
      priority: 0,
    } as TranscodeJob

    let aborted = false
    let waiting = false
    let lift: () => void = () => undefined
    const pause = new Promise<void>(resolve => { lift = resolve })
    const conversion = transcodeFile(job, {
      setActiveProcess: () => undefined,
      isAborted: () => aborted,
      waitWhilePaused: () => { waiting = true; return pause },
    })
    const outcome = conversion.catch((error: unknown) => error)

    await vi.waitFor(() => expect(waiting).toBe(true))
    aborted = true
    lift()
    expect(await outcome).toBeInstanceOf(TranscodeAbortedError)
    expect(spawned).toBe(0)
  })
})
