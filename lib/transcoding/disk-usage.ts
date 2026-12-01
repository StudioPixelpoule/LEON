/**
 * Disk usage of the transcoded directory.
 *
 * The directory holds millions of small files, so a single `du` takes several
 * minutes on the NAS. This module guarantees that:
 * - at most one computation runs at a time (single-flight);
 * - it runs at the lowest CPU and I/O priority (nice 19, ionice idle);
 * - it is refreshed at most every 12 hours, and not retried within 1 hour
 *   after a failure;
 * - the last result survives a container restart (small JSON file);
 * - callers never wait for it: they get the last known value, or 'N/A'.
 */

import { spawn as nodeSpawn } from 'child_process'
import { readFile, rename, writeFile } from 'fs/promises'
import path from 'path'

export const DISK_USAGE_REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000
export const DISK_USAGE_FAILURE_BACKOFF_MS = 60 * 60 * 1000
/** Safety net: a computation that never ends would block every later refresh. */
export const DISK_USAGE_TIMEOUT_MS = 2 * 60 * 60 * 1000
export const DISK_USAGE_FILE_NAME = 'disk-usage.json'
export const DISK_USAGE_UNKNOWN = 'N/A'

/** Minimal view of a child process: what this module actually uses. */
export interface DiskUsageProcess {
  stdout: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'close', listener: (code: number | null) => void): unknown
  kill(signal?: NodeJS.Signals): boolean
}

export type DiskUsageSpawn = (command: string, args: readonly string[]) => DiskUsageProcess

export interface DiskUsageOptions {
  /** Directory to measure. The result file is stored inside it. */
  directory: string
  /** Process launcher, replaceable in tests. */
  spawn?: DiskUsageSpawn
  /** Clock, replaceable in tests. */
  now?: () => number
}

interface PersistedDiskUsage {
  value: string
  measuredAt: number
}

// `du -sh` prints a size such as "1.2T", "512K" or "0".
const SIZE_PATTERN = /^[\d.,]+[A-Za-z]*$/

const defaultSpawn: DiskUsageSpawn = (command, args) =>
  nodeSpawn(command, [...args], { stdio: ['ignore', 'pipe', 'ignore'] })

function parsePersisted(raw: string): PersistedDiskUsage | null {
  const data: unknown = JSON.parse(raw)
  if (typeof data !== 'object' || data === null) return null
  const { value, measuredAt } = data as Record<string, unknown>
  if (typeof value !== 'string' || !SIZE_PATTERN.test(value)) return null
  if (typeof measuredAt !== 'number' || !Number.isFinite(measuredAt)) return null
  return { value, measuredAt }
}

export class DiskUsageTracker {
  private readonly directory: string
  private readonly filePath: string
  private readonly spawnProcess: DiskUsageSpawn
  private readonly now: () => number

  private value: string | null = null
  private measuredAt: number | null = null
  private lastFailureAt: number | null = null
  private loadPromise: Promise<void> | null = null
  private inFlight: Promise<void> | null = null

  constructor(options: DiskUsageOptions) {
    this.directory = options.directory
    this.filePath = path.join(options.directory, DISK_USAGE_FILE_NAME)
    this.spawnProcess = options.spawn ?? defaultSpawn
    this.now = options.now ?? Date.now
  }

  /**
   * Last known size, or 'N/A'. Never waits: a refresh, if one is due, is
   * started in the background.
   */
  getDiskUsage(): string {
    void this.refreshIfNeeded()
    return this.value ?? DISK_USAGE_UNKNOWN
  }

  /**
   * Starts a computation if one is due and none is running. The returned
   * promise settles when the current computation (if any) is over; it never
   * rejects.
   */
  refreshIfNeeded(): Promise<void> {
    // Set synchronously, so concurrent callers always share the same run.
    if (!this.inFlight) {
      this.inFlight = this.run().finally(() => {
        this.inFlight = null
      })
    }
    return this.inFlight
  }

  private async run(): Promise<void> {
    try {
      await this.loadPersisted()
      if (!this.isRefreshDue()) return

      const value = await this.compute()
      this.value = value
      this.measuredAt = this.now()
      this.lastFailureAt = null
      await this.persist({ value, measuredAt: this.measuredAt })
    } catch (error) {
      this.lastFailureAt = this.now()
      const message = error instanceof Error ? error.message : String(error)
      console.warn(`[TRANSCODE] Disk usage computation failed, next attempt in 1h: ${message}`)
    }
  }

  private isRefreshDue(): boolean {
    const now = this.now()
    if (this.lastFailureAt !== null) {
      const sinceFailure = now - this.lastFailureAt
      if (sinceFailure >= 0 && sinceFailure < DISK_USAGE_FAILURE_BACKOFF_MS) return false
    }
    if (this.measuredAt === null) return true
    const age = now - this.measuredAt
    // A negative age means the clock went backwards: measure again.
    return age < 0 || age >= DISK_USAGE_REFRESH_INTERVAL_MS
  }

  /** Reads the result file once per process. A missing or invalid file is ignored. */
  private loadPersisted(): Promise<void> {
    if (!this.loadPromise) {
      this.loadPromise = readFile(this.filePath, 'utf-8')
        .then((raw) => {
          const persisted = parsePersisted(raw)
          if (persisted) {
            this.value = persisted.value
            this.measuredAt = persisted.measuredAt
          }
        })
        .catch(() => {
          // No previous result (first start) or unreadable file: start from scratch.
        })
    }
    return this.loadPromise
  }

  /** Write failures are logged and otherwise ignored: the value stays in memory. */
  private async persist(data: PersistedDiskUsage): Promise<void> {
    const tempPath = `${this.filePath}.tmp`
    try {
      await writeFile(tempPath, JSON.stringify(data), 'utf-8')
      await rename(tempPath, this.filePath)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn(`[TRANSCODE] Could not save disk usage to ${this.filePath}: ${message}`)
    }
  }

  private compute(): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      // Arguments are passed separately: no shell is involved.
      const child = this.spawnProcess('nice', [
        '-n', '19',
        'ionice', '-c', '3',
        'du', '-sh', this.directory,
      ])

      let stdout = ''
      let settled = false
      const timeout = setTimeout(() => {
        child.kill('SIGKILL')
        finish(new Error('timed out'))
      }, DISK_USAGE_TIMEOUT_MS)
      timeout.unref()

      const finish = (result: string | Error): void => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        if (typeof result === 'string') resolve(result)
        else reject(result)
      }

      child.stdout?.on('data', (chunk) => {
        stdout += chunk.toString()
      })
      child.on('error', (error) => finish(error))
      child.on('close', (code) => {
        // `du` exits with 1 when a file vanished during the walk (a transcode
        // or a cleanup is running) but still prints a usable total.
        const size = stdout.split('\t')[0].trim()
        if (code !== null && SIZE_PATTERN.test(size)) finish(size)
        else finish(new Error(`du exited with code ${code} and no usable output`))
      })
    })
  }
}

export function createDiskUsageTracker(options: DiskUsageOptions): DiskUsageTracker {
  return new DiskUsageTracker(options)
}
