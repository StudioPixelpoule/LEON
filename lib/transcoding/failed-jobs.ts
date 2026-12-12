/**
 * Definitive conversion failures, kept apart from finished jobs so the admin
 * can see, dismiss or retry them.
 *
 * Only the admin catch-up (lib/catch-up) reads this list when it queues
 * files, to leave the failures out; the new-file watch and the clean-up at
 * start-up queue a failed file again, exactly as before. Pure functions only:
 * the service owns the list and saves it with the rest of the queue state.
 */

import path from 'path'
import { FFmpegExitError } from './errors'
import type { FailedJob, TranscodeJob } from './types'

/** At most this many failures are kept, the most recent ones. */
export const MAX_FAILED_JOBS = 50

/** A reason is at most this many lines of FFmpeg output, and this many characters. */
const REASON_MAX_LINES = 3
const REASON_MAX_CHARS = 300

/** One key per file, whatever the Unicode form or the redundant separators of its path. */
export function pathKey(filepath: string): string {
  return path.normalize(filepath).normalize('NFC')
}

/** Same file, whatever the Unicode form or the redundant separators of its path. */
function samePath(a: string, b: string): boolean {
  return pathKey(a) === pathKey(b)
}

/** Readable name of a file: its name without folder nor extension. */
export function readableTitle(filename: string): string {
  const name = path.parse(filename).name.trim()
  return name || filename
}

/**
 * Short reason of a failure: the last few lines FFmpeg printed when it is an
 * FFmpeg exit, otherwise the error message, cut to a few hundred characters.
 */
export function shortFailureReason(error: unknown): string {
  let text: string
  if (error instanceof FFmpegExitError && error.stderrTail.trim()) {
    text = error.stderrTail
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => line.length > 0)
      .slice(-REASON_MAX_LINES)
      .join('\n')
  } else {
    text = error instanceof Error ? error.message : String(error)
  }
  text = text.trim()
  if (text.length > REASON_MAX_CHARS) text = `…${text.slice(-(REASON_MAX_CHARS - 1))}`
  return text || 'Unknown error'
}

/** Entry for a job that has failed for good. */
export function toFailedJob(job: TranscodeJob, reason: string, failedAt: string): FailedJob {
  return {
    id: job.id,
    filepath: job.filepath,
    filename: job.filename,
    title: readableTitle(job.filename),
    failedAt,
    reason,
  }
}

/**
 * Add a failure. One entry per file: a file that fails again replaces its
 * previous entry. Only the MAX_FAILED_JOBS most recent are kept.
 * Changes `list` in place.
 */
export function recordFailure(list: FailedJob[], entry: FailedJob): void {
  removeFailuresForFile(list, entry.filepath)
  list.push(entry)
  if (list.length > MAX_FAILED_JOBS) list.splice(0, list.length - MAX_FAILED_JOBS)
}

/** Remove the entries of a file (it converted successfully). Returns how many. In place. */
export function removeFailuresForFile(list: FailedJob[], filepath: string): number {
  return removeWhere(list, entry => samePath(entry.filepath, filepath))
}

/** Remove one entry by id, or every entry without id. Returns how many. In place. */
export function removeFailures(list: FailedJob[], id?: string): number {
  return removeWhere(list, entry => id === undefined || entry.id === id)
}

function removeWhere(list: FailedJob[], match: (entry: FailedJob) => boolean): number {
  let removed = 0
  for (let i = list.length - 1; i >= 0; i--) {
    if (!match(list[i])) continue
    list.splice(i, 1)
    removed++
  }
  return removed
}

/**
 * Failures read from a state file. Older files have no list: failed jobs found
 * among the finished ones are moved here, in their order. Returns the list and
 * the finished jobs without the failed ones.
 */
export function migrateFailedJobs(
  savedFailedJobs: FailedJob[] | undefined,
  completedJobs: TranscodeJob[]
): { failedJobs: FailedJob[]; completedJobs: TranscodeJob[] } {
  const failedJobs: FailedJob[] = []
  const remaining: TranscodeJob[] = []

  for (const job of completedJobs) {
    if (job.status !== 'failed') {
      remaining.push(job)
      continue
    }
    recordFailure(failedJobs, toFailedJob(
      job,
      shortFailureReason(job.error ? new Error(job.error) : 'Unknown error'),
      job.completedAt ?? new Date(0).toISOString()
    ))
  }
  // Entries saved in the list are more recent than any legacy one.
  for (const entry of Array.isArray(savedFailedJobs) ? savedFailedJobs : []) {
    if (entry && typeof entry.id === 'string' && typeof entry.filepath === 'string') {
      recordFailure(failedJobs, entry)
    }
  }

  return { failedJobs, completedJobs: remaining }
}
