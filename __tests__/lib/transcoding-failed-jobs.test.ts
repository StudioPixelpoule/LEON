/**
 * Definitive conversion failures (ADMIN-3A): the list itself, its limit, the
 * short reason, and how it lives in the state file, older files included.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import { FFmpegExitError } from '@/lib/transcoding/errors'
import {
  MAX_FAILED_JOBS,
  migrateFailedJobs,
  readableTitle,
  recordFailure,
  removeFailures,
  removeFailuresForFile,
  shortFailureReason,
  toFailedJob,
} from '@/lib/transcoding/failed-jobs'
import { loadQueueState, saveQueueState } from '@/lib/transcoding/state-manager'
import type { FailedJob, TranscodeJob } from '@/lib/transcoding/types'

function job(id: string, extra: Partial<TranscodeJob> = {}): TranscodeJob {
  return {
    id,
    filepath: `/films/${id}.mkv`,
    filename: `${id}.mkv`,
    outputDir: `/transcoded/${id}`,
    status: 'pending',
    progress: 0,
    priority: 0,
    ...extra,
  }
}

const entry = (id: string, filepath = `/films/${id}.mkv`): FailedJob => ({
  id,
  filepath,
  filename: path.basename(filepath),
  title: id,
  failedAt: '2026-12-06T10:00:00.000Z',
  reason: 'Conversion failed!',
})

describe('failure list', () => {
  it('keeps the 50 most recent failures', () => {
    const list: FailedJob[] = []
    for (let i = 1; i <= 60; i++) recordFailure(list, entry(`f${i}`))
    expect(MAX_FAILED_JOBS).toBe(50)
    expect(list).toHaveLength(50)
    expect(list[0].id).toBe('f11')
    expect(list[49].id).toBe('f60')
  })

  it('keeps one entry per file: a new failure replaces the old one', () => {
    const list = [entry('a'), entry('b')]
    recordFailure(list, { ...entry('a2', '/films/a.mkv'), reason: 'again' })
    expect(list.map(f => f.id)).toEqual(['b', 'a2'])
  })

  it('removes the entries of a file whatever the Unicode form of its path', () => {
    const list = [entry('e', '/films/Amélie.mkv'), entry('other')]
    expect(removeFailuresForFile(list, '/films/Amélie.mkv')).toBe(1)
    expect(list.map(f => f.id)).toEqual(['other'])
  })

  it('removes one entry by id, or all of them', () => {
    const list = [entry('a'), entry('b'), entry('c')]
    expect(removeFailures(list, 'b')).toBe(1)
    expect(removeFailures(list, 'nope')).toBe(0)
    expect(list.map(f => f.id)).toEqual(['a', 'c'])
    expect(removeFailures(list)).toBe(2)
    expect(list).toEqual([])
  })

  it('builds an entry with what the screen shows', () => {
    const failed = toFailedJob(job('x', { filename: 'Le Film (2025).mkv' }), 'boom', '2026-12-06T11:00:00.000Z')
    expect(failed).toEqual({
      id: 'x',
      filepath: '/films/x.mkv',
      filename: 'Le Film (2025).mkv',
      title: 'Le Film (2025)',
      failedAt: '2026-12-06T11:00:00.000Z',
      reason: 'boom',
    })
    expect(readableTitle('.mkv')).toBe('.mkv')
  })
})

describe('short failure reason', () => {
  it('keeps the last three non-empty lines FFmpeg printed', () => {
    const error = new FFmpegExitError('Single-pass', 1, 'a\nb\n\nc\r\nd\n')
    expect(shortFailureReason(error)).toBe('b\nc\nd')
  })

  it('uses the message when FFmpeg printed nothing, or for another error', () => {
    expect(shortFailureReason(new FFmpegExitError('Vidéo', 234, ''))).toBe('FFmpeg Vidéo exit code: 234')
    expect(shortFailureReason(new Error('Validation post-transcodage échouée: no segment'))).toBe('Validation post-transcodage échouée: no segment')
    expect(shortFailureReason('weird')).toBe('weird')
    expect(shortFailureReason(new Error(''))).toBe('Unknown error')
  })

  it('cuts a long reason to its end', () => {
    const reason = shortFailureReason(new Error('x'.repeat(1000) + 'END'))
    expect(reason.length).toBe(300)
    expect(reason.startsWith('…')).toBe(true)
    expect(reason.endsWith('END')).toBe(true)
  })
})

describe('older state files', () => {
  it('moves failed jobs out of the finished ones', () => {
    const { failedJobs, completedJobs } = migrateFailedJobs(undefined, [
      job('ok', { status: 'completed' }),
      job('bad', { status: 'failed', error: 'Invalid data', completedAt: '2026-11-01T00:00:00.000Z' }),
    ])
    expect(completedJobs.map(j => j.id)).toEqual(['ok'])
    expect(failedJobs).toEqual([{
      id: 'bad',
      filepath: '/films/bad.mkv',
      filename: 'bad.mkv',
      title: 'bad',
      failedAt: '2026-11-01T00:00:00.000Z',
      reason: 'Invalid data',
    }])
  })

  it('ignores malformed saved entries', () => {
    const { failedJobs } = migrateFailedJobs([entry('good'), null as never, { id: 3 } as never], [])
    expect(failedJobs.map(f => f.id)).toEqual(['good'])
  })
})

describe('state file', () => {
  let dir = ''
  let file = ''

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    dir = await mkdtemp(path.join(tmpdir(), 'leon-state-'))
    file = path.join(dir, 'queue-state.json')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  it('saves the failures and reads them back after a restart', async () => {
    const failures = [entry('f1'), entry('f2')]
    await saveQueueState(file, [job('q')], [job('ok', { status: 'completed' })], new Map(), false, true, failures)

    const saved = JSON.parse(await readFile(file, 'utf-8'))
    expect(saved.failedJobs).toEqual(failures)

    const loaded = await loadQueueState(file)
    expect(loaded?.failedJobs).toEqual(failures)
    expect(loaded?.completedJobs.map(j => j.id)).toEqual(['ok'])
    expect(loaded?.queue.map(j => j.id)).toEqual(['q'])
    expect(loaded?.isPaused).toBe(true)
  })

  it('reads a state file written before the list existed', async () => {
    await writeFile(file, JSON.stringify({
      queue: [job('q')],
      completedJobs: [
        job('ok', { status: 'completed' }),
        job('bad', { status: 'failed', error: 'FFmpeg exit code: 1' }),
      ],
      isRunning: false,
      isPaused: false,
      lastSaved: '2026-11-01T00:00:00.000Z',
      version: 1,
    }))

    const loaded = await loadQueueState(file)
    expect(loaded?.queue.map(j => j.id)).toEqual(['q'])
    expect(loaded?.completedJobs.map(j => j.id)).toEqual(['ok'])
    expect(loaded?.failedJobs.map(f => [f.id, f.reason])).toEqual([['bad', 'FFmpeg exit code: 1']])
  })

  it('reads a state file without any finished or failed job', async () => {
    await writeFile(file, JSON.stringify({ queue: [], isRunning: false, isPaused: false, lastSaved: '', version: 1 }))
    const loaded = await loadQueueState(file)
    expect(loaded?.failedJobs).toEqual([])
    expect(loaded?.completedJobs).toEqual([])
  })
})
