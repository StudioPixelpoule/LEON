/**
 * Disk usage tracker: single-flight, refresh interval, failure backoff and
 * persistence. The `du` process is simulated; no real process is started.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { EventEmitter } from 'events'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import os from 'os'
import path from 'path'
import {
  createDiskUsageTracker,
  DISK_USAGE_FAILURE_BACKOFF_MS,
  DISK_USAGE_FILE_NAME,
  DISK_USAGE_REFRESH_INTERVAL_MS,
  type DiskUsageProcess,
  type DiskUsageSpawn,
} from '@/lib/transcoding/disk-usage'

class FakeProcess extends EventEmitter {
  stdout = new EventEmitter()
  kill = vi.fn(() => true)

  succeed(size: string, directory: string): void {
    this.stdout.emit('data', Buffer.from(`${size}\t${directory}\n`))
    this.emit('close', 0)
  }

  fail(code: number | null = 1): void {
    this.emit('close', code)
  }
}

interface Harness {
  spawn: ReturnType<typeof vi.fn<DiskUsageSpawn>>
  processes: FakeProcess[]
  advance: (ms: number) => void
  now: () => number
}

function createHarness(): Harness {
  const processes: FakeProcess[] = []
  let current = 1_700_000_000_000
  const spawn = vi.fn<DiskUsageSpawn>(() => {
    const child = new FakeProcess()
    processes.push(child)
    return child as unknown as DiskUsageProcess
  })
  return {
    spawn,
    processes,
    advance: (ms) => { current += ms },
    now: () => current,
  }
}

describe('DiskUsageTracker', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'leon-disk-usage-'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(directory, { recursive: true, force: true })
  })

  it('returns N/A without waiting when nothing is known yet', async () => {
    const h = createHarness()
    const tracker = createDiskUsageTracker({ directory, spawn: h.spawn, now: h.now })

    expect(tracker.getDiskUsage()).toBe('N/A')

    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(1))
    // Still running: callers keep getting an answer immediately.
    expect(tracker.getDiskUsage()).toBe('N/A')

    h.processes[0].succeed('1.2T', directory)
    await tracker.refreshIfNeeded()
    expect(tracker.getDiskUsage()).toBe('1.2T')
  })

  it('runs du at the lowest priority with separate arguments, no shell', async () => {
    const h = createHarness()
    const tracker = createDiskUsageTracker({ directory, spawn: h.spawn, now: h.now })

    const done = tracker.refreshIfNeeded()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(1))

    expect(h.spawn).toHaveBeenCalledWith('nice', [
      '-n', '19', 'ionice', '-c', '3', 'du', '-sh', directory,
    ])
    h.processes[0].succeed('5G', directory)
    await done
  })

  it('never starts a second computation while one is running', async () => {
    const h = createHarness()
    const tracker = createDiskUsageTracker({ directory, spawn: h.spawn, now: h.now })

    for (let i = 0; i < 20; i++) tracker.getDiskUsage()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(1))

    // The admin keeps polling for minutes while du is still walking the disk.
    for (let i = 0; i < 20; i++) {
      h.advance(15_000)
      tracker.getDiskUsage()
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(h.spawn).toHaveBeenCalledTimes(1)

    h.processes[0].succeed('800G', directory)
    await tracker.refreshIfNeeded()
    expect(tracker.getDiskUsage()).toBe('800G')
    expect(h.spawn).toHaveBeenCalledTimes(1)
  })

  it('does not recompute before 12 hours, then does', async () => {
    const h = createHarness()
    const tracker = createDiskUsageTracker({ directory, spawn: h.spawn, now: h.now })

    const first = tracker.refreshIfNeeded()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(1))
    h.processes[0].succeed('1.0T', directory)
    await first

    h.advance(DISK_USAGE_REFRESH_INTERVAL_MS - 1)
    await tracker.refreshIfNeeded()
    expect(h.spawn).toHaveBeenCalledTimes(1)
    expect(tracker.getDiskUsage()).toBe('1.0T')

    h.advance(1)
    const second = tracker.refreshIfNeeded()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(2))
    // The previous value stays available during the new computation.
    expect(tracker.getDiskUsage()).toBe('1.0T')
    h.processes[1].succeed('1.1T', directory)
    await second
    expect(tracker.getDiskUsage()).toBe('1.1T')
  })

  it('waits 1 hour after a failure before trying again', async () => {
    const h = createHarness()
    const tracker = createDiskUsageTracker({ directory, spawn: h.spawn, now: h.now })

    const first = tracker.refreshIfNeeded()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(1))
    h.processes[0].fail(1)
    await first
    expect(tracker.getDiskUsage()).toBe('N/A')

    h.advance(DISK_USAGE_FAILURE_BACKOFF_MS - 1)
    await tracker.refreshIfNeeded()
    expect(h.spawn).toHaveBeenCalledTimes(1)

    h.advance(1)
    const second = tracker.refreshIfNeeded()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(2))
    h.processes[1].succeed('2.0T', directory)
    await second
    expect(tracker.getDiskUsage()).toBe('2.0T')
  })

  it('treats a launch error (missing binary) as a failure', async () => {
    const h = createHarness()
    const tracker = createDiskUsageTracker({ directory, spawn: h.spawn, now: h.now })

    const first = tracker.refreshIfNeeded()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(1))
    h.processes[0].emit('error', new Error('spawn nice ENOENT'))
    await first

    h.advance(60_000)
    await tracker.refreshIfNeeded()
    expect(h.spawn).toHaveBeenCalledTimes(1)
    expect(tracker.getDiskUsage()).toBe('N/A')
  })

  it('keeps the last good value when a later computation fails', async () => {
    const h = createHarness()
    const tracker = createDiskUsageTracker({ directory, spawn: h.spawn, now: h.now })

    const first = tracker.refreshIfNeeded()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(1))
    h.processes[0].succeed('1.0T', directory)
    await first

    h.advance(DISK_USAGE_REFRESH_INTERVAL_MS)
    const second = tracker.refreshIfNeeded()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(2))
    h.processes[1].fail(null)
    await second

    expect(tracker.getDiskUsage()).toBe('1.0T')
  })

  it('saves the result and reads it back at startup instead of recomputing', async () => {
    const h = createHarness()
    const before = createDiskUsageTracker({ directory, spawn: h.spawn, now: h.now })
    const first = before.refreshIfNeeded()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(1))
    h.processes[0].succeed('1.5T', directory)
    await first

    const saved: unknown = JSON.parse(
      await readFile(path.join(directory, DISK_USAGE_FILE_NAME), 'utf-8')
    )
    expect(saved).toEqual({ value: '1.5T', measuredAt: h.now() })

    // Container restart one hour later: a new tracker, same directory.
    h.advance(60 * 60 * 1000)
    const after = createDiskUsageTracker({ directory, spawn: h.spawn, now: h.now })
    await after.refreshIfNeeded()

    expect(after.getDiskUsage()).toBe('1.5T')
    expect(h.spawn).toHaveBeenCalledTimes(1)
  })

  it('recomputes at startup when the saved result is older than 12 hours', async () => {
    const h = createHarness()
    await writeFile(
      path.join(directory, DISK_USAGE_FILE_NAME),
      JSON.stringify({ value: '900G', measuredAt: h.now() - DISK_USAGE_REFRESH_INTERVAL_MS })
    )
    const tracker = createDiskUsageTracker({ directory, spawn: h.spawn, now: h.now })

    const done = tracker.refreshIfNeeded()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(1))
    // The stale value is still shown while the new one is computed.
    expect(tracker.getDiskUsage()).toBe('900G')
    h.processes[0].succeed('950G', directory)
    await done
    expect(tracker.getDiskUsage()).toBe('950G')
  })

  it('ignores a corrupted result file', async () => {
    const h = createHarness()
    await writeFile(path.join(directory, DISK_USAGE_FILE_NAME), '{ not json')
    const tracker = createDiskUsageTracker({ directory, spawn: h.spawn, now: h.now })

    const done = tracker.refreshIfNeeded()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(1))
    h.processes[0].succeed('1.0T', directory)
    await done
    expect(tracker.getDiskUsage()).toBe('1.0T')
  })

  it('keeps working when the result file cannot be written', async () => {
    const h = createHarness()
    const missing = path.join(directory, 'does-not-exist')
    const tracker = createDiskUsageTracker({ directory: missing, spawn: h.spawn, now: h.now })

    const done = tracker.refreshIfNeeded()
    await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledTimes(1))
    h.processes[0].succeed('3.0T', missing)
    await done

    expect(tracker.getDiskUsage()).toBe('3.0T')
    // A write failure is not a computation failure: no early retry.
    h.advance(DISK_USAGE_FAILURE_BACKOFF_MS)
    await tracker.refreshIfNeeded()
    expect(h.spawn).toHaveBeenCalledTimes(1)
  })
})
