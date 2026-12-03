/**
 * VAAPI encoder settings chosen by hardware detection. FFmpeg and the GPU
 * device are simulated; no real process is started.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const execMock = vi.fn()

vi.mock('child_process', () => ({
  exec: (
    command: string,
    optionsOrCallback: unknown,
    maybeCallback?: (error: Error | null, result: { stdout: string; stderr: string }) => void,
  ) => {
    const callback = typeof optionsOrCallback === 'function'
      ? (optionsOrCallback as typeof maybeCallback)
      : maybeCallback
    try {
      callback?.(null, { stdout: execMock(command) as string, stderr: '' })
    } catch (error) {
      callback?.(error as Error, { stdout: '', stderr: '' })
    }
  },
}))

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>()
  return { ...actual, existsSync: (p: string) => p === '/dev/dri/renderD128' || actual.existsSync(p) }
})

const originalPlatform = process.platform

describe('hardware detection: VAAPI encoder settings', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    Object.defineProperty(process, 'platform', { value: 'linux' })
    execMock.mockReset()
    execMock.mockImplementation((command: string) =>
      command.startsWith('ffmpeg -hwaccels') ? 'Hardware acceleration methods:\nvaapi\nqsv\n' : '',
    )
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform })
    vi.restoreAllMocks()
  })

  it('pins constant quality and the full encoder, as validated on the NAS on 2026-12-03', async () => {
    const { detectHardwareCapabilities } = await import('@/lib/hardware-detection')
    const capabilities = await detectHardwareCapabilities()

    expect(capabilities.acceleration).toBe('vaapi')
    expect(capabilities.encoderArgs.join(' ')).toBe(
      '-c:v h264_vaapi -rc_mode CQP -global_quality 25 -async_depth 4 -compression_level 1 -profile:v main -level 4.1 -low_power 0',
    )
  })

  it('no longer passes rate caps that the encoder ignored', async () => {
    const { detectHardwareCapabilities } = await import('@/lib/hardware-detection')
    const { encoderArgs } = await detectHardwareCapabilities()

    expect(encoderArgs).not.toContain('-maxrate')
    expect(encoderArgs).not.toContain('-bufsize')
  })
})
