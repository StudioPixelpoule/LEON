/**
 * Video decode paths for the pre-transcode: how the source is decoded and
 * how frames reach the encoder, in the order they are tried.
 *
 * Only the decoding side changes from one path to another: the encoder
 * (hardware.encoderArgs) and the HLS settings stay the same. The picture size
 * depends on the source only: wider than MAX_OUTPUT_WIDTH, it is scaled down
 * (by the GPU on VAAPI paths); otherwise it is kept.
 */

import type { HardwareAcceleration } from '../hardware-detection'
import { FFmpegExitError, TranscodeAbortedError } from './errors'

const VAAPI_DEVICE = 'vaapi=va:/dev/dri/renderD128'

/**
 * Widest picture a new conversion produces (1080p cap). A wider source is
 * scaled to this width, height proportional and even (`-2`).
 */
export const MAX_OUTPUT_WIDTH = 1920

/** GPU scaler at the cap: also outputs 8-bit NV12, as H.264 needs. */
const VAAPI_SCALE_TO_CAP = `scale_vaapi=w=${MAX_OUTPUT_WIDTH}:h=-2:format=nv12`

export type VideoPathId =
  | 'vaapi-hevc-gpu-decode'
  | 'vaapi-hevc-cpu-decode'
  | 'vaapi-gpu-decode'
  | 'software-filter'

export interface VideoPath {
  id: VideoPathId
  /** Human-readable summary for the logs. */
  description: string
  /** FFmpeg arguments placed before `-i`. */
  decoderArgs: string[]
  /** Value of `-vf` for the video output. */
  videoFilter: string
}

export interface VideoPathInput {
  acceleration: HardwareAcceleration
  /** hardware.decoderArgs from hardware detection. */
  hardwareDecoderArgs: string[]
  /** Codec name reported by ffprobe for the first video stream. */
  sourceCodec: string
  /**
   * Width in pixels of the first video stream, as reported by ffprobe.
   * Unknown (undefined) keeps the source size.
   */
  sourceWidth?: number
}

export function isHevcCodec(codec: string): boolean {
  return codec === 'hevc' || codec === 'h265'
}

/** True when the source is known to be wider than the cap. */
export function exceedsMaxOutputWidth(width: number | undefined): boolean {
  return typeof width === 'number' && Number.isFinite(width) && width > MAX_OUTPUT_WIDTH
}

/**
 * Decode paths to try, first to last. Every list has at least one entry;
 * the last one is the path that was used before GPU HEVC decoding existed.
 */
export function selectVideoPaths(input: VideoPathInput): VideoPath[] {
  const cap = exceedsMaxOutputWidth(input.sourceWidth)
  const capNote = cap ? `, scaled to ${MAX_OUTPUT_WIDTH} wide` : ''

  if (input.acceleration !== 'vaapi') {
    // Never used in production (the NAS has VAAPI); the cap is not validated here.
    return [{
      id: 'software-filter',
      description: `no VAAPI: pixel format conversion only${capNote}`,
      decoderArgs: [],
      videoFilter: cap ? `scale=${MAX_OUTPUT_WIDTH}:-2,format=yuv420p` : 'format=yuv420p',
    }]
  }

  if (!isHevcCodec(input.sourceCodec)) {
    return [{
      id: 'vaapi-gpu-decode',
      description: `VAAPI decode + VAAPI encode${capNote}`,
      decoderArgs: input.hardwareDecoderArgs,
      videoFilter: cap ? `format=nv12|vaapi,hwupload,${VAAPI_SCALE_TO_CAP}` : 'format=nv12|vaapi,hwupload',
    }]
  }

  return [
    {
      // Needs the full Intel driver (intel-media-va-driver-non-free): it decodes
      // HEVC 8 and 10 bit and runs scale_vaapi. Frames stay on the GPU;
      // scale_vaapi turns 10-bit into 8-bit NV12 for H.264, and applies the
      // width cap when the source is wider.
      id: 'vaapi-hevc-gpu-decode',
      description: `HEVC: GPU decode (VAAPI) + GPU encode${capNote}`,
      decoderArgs: [
        '-init_hw_device', VAAPI_DEVICE,
        '-hwaccel', 'vaapi',
        '-hwaccel_device', 'va',
        '-hwaccel_output_format', 'vaapi',
        '-filter_hw_device', 'va',
      ],
      videoFilter: cap ? VAAPI_SCALE_TO_CAP : 'scale_vaapi=format=nv12',
    },
    {
      // Fallback when GPU decoding fails for a given file or driver.
      id: 'vaapi-hevc-cpu-decode',
      description: `HEVC: CPU decode + GPU encode (VAAPI)${capNote}`,
      decoderArgs: ['-init_hw_device', VAAPI_DEVICE, '-filter_hw_device', 'va'],
      videoFilter: cap ? `format=nv12,hwupload,${VAAPI_SCALE_TO_CAP}` : 'format=nv12,hwupload',
    },
  ]
}

/** End of FFmpeg's output (or the error message) to explain a failure in one line. */
export function describeFailure(error: unknown, maxLength = 300): string {
  const raw = error instanceof FFmpegExitError && error.stderrTail.trim()
    ? error.stderrTail
    : error instanceof Error ? error.message : String(error)
  const oneLine = raw.replace(/\s+/g, ' ').trim()
  return oneLine.length > maxLength ? '…' + oneLine.slice(-maxLength) : oneLine
}

export interface VideoPathSteps {
  /**
   * Converts the file with this path. When `isLast` is false, a single FFmpeg
   * attempt is expected; the last path runs the full flow, with its own
   * sequential fallback.
   */
  run: (path: VideoPath, isLast: boolean) => Promise<void>
  /** Deletes partial segments and playlists left by a failed attempt. */
  cleanupPartialOutput: () => Promise<void>
  /** True once the job was paused, stopped or cancelled on purpose. */
  isAborted: () => boolean
}

/**
 * Tries each path in order until one succeeds. A failure moves on to the next
 * path after cleaning up, unless the job was interrupted on purpose: then
 * nothing else starts. The error of the last path is rethrown as is.
 */
export async function runVideoPaths(paths: VideoPath[], steps: VideoPathSteps): Promise<VideoPath> {
  if (paths.length === 0) throw new Error('No video path to try')

  for (let i = 0; i < paths.length; i++) {
    const videoPath = paths[i]
    const isLast = i === paths.length - 1
    const position = paths.length > 1 ? ` (${i + 1}/${paths.length})` : ''
    console.log(`[TRANSCODE] Video path${position}: ${videoPath.description} [${videoPath.id}]`)

    try {
      await steps.run(videoPath, isLast)
      if (paths.length > 1) {
        console.log(`[TRANSCODE] ✅ Video path succeeded: ${videoPath.id}`)
      }
      return videoPath
    } catch (error) {
      if (isLast || error instanceof TranscodeAbortedError) throw error

      await steps.cleanupPartialOutput()

      // Killed on purpose: not a failed path, and nothing must follow.
      if (steps.isAborted()) throw new TranscodeAbortedError()

      console.warn(
        `[TRANSCODE] ⚠️ Video path ${videoPath.id} failed, falling back to ${paths[i + 1].id}. ` +
        `Reason: ${describeFailure(error)}`
      )
    }
  }

  // Unreachable: the last path either returns or throws.
  throw new Error('No video path succeeded')
}
