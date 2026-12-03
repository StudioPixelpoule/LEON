/**
 * Errors raised while running FFmpeg for a pre-transcode job.
 */

/** Thrown instead of starting FFmpeg for a job that was interrupted on purpose. */
export class TranscodeAbortedError extends Error {
  constructor() {
    super('Transcode aborted')
    this.name = 'TranscodeAbortedError'
  }
}

/** FFmpeg exited with a non-zero code. Keeps the end of its output for the logs. */
export class FFmpegExitError extends Error {
  constructor(
    label: string,
    readonly code: number | null,
    readonly stderrTail: string,
  ) {
    super(`FFmpeg ${label} exit code: ${code}`)
    this.name = 'FFmpegExitError'
  }
}
