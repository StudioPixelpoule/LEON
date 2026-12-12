/**
 * Limits of /api/stream-audio (SOUS-TITRES-SÛRS).
 *
 * The route makes a copy of a film with a single audio track (FFmpeg, no
 * re-encoding) in /tmp/leon-audio-remux, then serves it. Each copy weighs
 * about as much as the film, so the copies are bounded:
 *
 * - one copy in progress per member: when a member asks for another track
 *   while a copy is still running, the earlier copy is stopped (the player
 *   has already left it), unless another member is waiting for it too;
 * - two copies in progress at most for the whole of LEON: a third one is
 *   refused until one ends (503, the player shows its usual error);
 * - the same copy asked twice (same film, same track) is made once: the
 *   second request waits for the first;
 * - stored copies: removed after 24 hours without use, and no more than six
 *   are kept (the least recently used go first, never one used in the last
 *   30 minutes, never one in progress). A copy left half-written by a crash
 *   or a restart is removed at the first cleanup.
 *
 * A copy is written under its own « <name>.<id>.part » and renamed when
 * FFmpeg succeeds: a request never serves an unfinished copy, and a stopped
 * copy never erases the file of the copy that replaced it.
 */

import { readdir, stat, unlink } from 'fs/promises'
import path from 'path'

export const AUDIO_REMUX_DIR = '/tmp/leon-audio-remux'

/** Copies in progress for the whole of LEON. */
export const MAX_ACTIVE_REMUXES = 2
/** Finished copies kept on disk. */
export const MAX_STORED_COPIES = 6
/** A copy unused for this long is removed. */
export const COPY_MAX_AGE_MS = 24 * 60 * 60 * 1000
/** A copy used this recently is never removed to make room. */
export const COPY_RECENT_USE_MS = 30 * 60 * 1000

/** Suffix of a copy being written. */
export const PART_SUFFIX = '.part'

/** Error of a copy stopped because nobody waits for it any more. */
export class RemuxCancelledError extends Error {
  constructor() {
    super('CANCELLED: copie remplacée par une autre')
    this.name = 'RemuxCancelledError'
  }
}

export type RemuxTicket =
  /** A new copy was started; `done` settles when it ends. */
  | { kind: 'started'; done: Promise<void> }
  /** The same copy was already running; `done` is that copy. */
  | { kind: 'joined'; done: Promise<void> }
  /** Too many copies in progress: nothing was started. */
  | { kind: 'busy' }

interface RemuxJob {
  key: string
  owners: Set<string>
  controller: AbortController
  done: Promise<void>
}

/**
 * The copies in progress, by copy name (`key`) and by member. One instance
 * per server process (see `getAudioRemuxRegistry`); tests make their own.
 */
export class AudioRemuxRegistry {
  private readonly jobs = new Map<string, RemuxJob>()
  private readonly memberJob = new Map<string, string>()

  constructor(private readonly maxActive: number = MAX_ACTIVE_REMUXES) {}

  /** Number of copies in progress. */
  get activeCount(): number {
    return this.jobs.size
  }

  /** True while the copy `key` is being written. */
  isActive(key: string): boolean {
    return this.jobs.has(key)
  }

  /**
   * Ask for the copy `key` on behalf of `memberId`. `start` makes the copy
   * and must stop (and reject) when its signal aborts.
   */
  request(memberId: string, key: string, start: (signal: AbortSignal) => Promise<void>): RemuxTicket {
    this.leavePrevious(memberId, key)

    const running = this.jobs.get(key)
    if (running) {
      running.owners.add(memberId)
      this.memberJob.set(memberId, key)
      return { kind: 'joined', done: running.done }
    }

    if (this.jobs.size >= this.maxActive) {
      return { kind: 'busy' }
    }

    const controller = new AbortController()
    const job: RemuxJob = { key, owners: new Set([memberId]), controller, done: Promise.resolve() }
    job.done = (async () => {
      try {
        await start(controller.signal)
      } finally {
        this.forget(job)
      }
    })()
    // The callers handle the outcome; nothing is left unhandled here
    job.done.catch(() => {})

    this.jobs.set(key, job)
    this.memberJob.set(memberId, key)
    return { kind: 'started', done: job.done }
  }

  /** The member leaves its earlier copy; stopped when nobody else waits for it. */
  private leavePrevious(memberId: string, key: string): void {
    const previousKey = this.memberJob.get(memberId)
    if (previousKey === undefined || previousKey === key) return
    this.memberJob.delete(memberId)

    const previous = this.jobs.get(previousKey)
    if (!previous) return
    previous.owners.delete(memberId)
    if (previous.owners.size === 0) {
      // Freed at once: the slot goes to the new copy
      this.jobs.delete(previousKey)
      previous.controller.abort()
    }
  }

  private forget(job: RemuxJob): void {
    if (this.jobs.get(job.key) === job) this.jobs.delete(job.key)
    for (const owner of Array.from(job.owners)) {
      if (this.memberJob.get(owner) === job.key) this.memberJob.delete(owner)
    }
  }
}

let registry: AudioRemuxRegistry | null = null

/** The registry of this server process. */
export function getAudioRemuxRegistry(): AudioRemuxRegistry {
  registry ??= new AudioRemuxRegistry()
  return registry
}

export interface PruneOptions {
  /** Folder of the copies. */
  dir: string
  /**
   * True for a file still in use: a `.part` file being written, or a copy
   * whose writing is in progress. Such a file is never removed.
   */
  inUse: (name: string) => boolean
  /** Last time a copy was served, when known (in memory). */
  lastUsed?: (name: string) => number | undefined
  now?: number
  maxStored?: number
  maxAgeMs?: number
  recentUseMs?: number
}

/**
 * Remove the copies that are no longer worth keeping (rules in the module
 * comment). Returns the names removed. A missing folder removes nothing.
 */
export async function pruneAudioRemuxCopies(options: PruneOptions): Promise<string[]> {
  const {
    dir,
    inUse,
    lastUsed = () => undefined,
    now = Date.now(),
    maxStored = MAX_STORED_COPIES,
    maxAgeMs = COPY_MAX_AGE_MS,
    recentUseMs = COPY_RECENT_USE_MS,
  } = options

  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const removed: string[] = []
  const kept: Array<{ name: string; usedAt: number }> = []

  const remove = async (name: string) => {
    try {
      await unlink(path.join(dir, name))
      removed.push(name)
    } catch (error) {
      console.warn(`[AUDIO] Copie non supprimée: ${name}`, error)
    }
  }

  for (const entry of entries) {
    if (!entry.isFile()) continue
    const name = entry.name

    if (inUse(name)) continue
    if (name.endsWith(PART_SUFFIX)) {
      // Left half-written by a stopped copy, a crash or a restart
      await remove(name)
      continue
    }

    const info = await stat(path.join(dir, name)).catch(() => null)
    if (!info) continue
    const usedAt = Math.max(info.mtimeMs, lastUsed(name) ?? 0)
    if (now - usedAt > maxAgeMs) {
      await remove(name)
    } else {
      kept.push({ name, usedAt })
    }
  }

  // Too many copies: the least recently used go, except those used lately
  kept.sort((a, b) => b.usedAt - a.usedAt)
  for (const copy of kept.slice(maxStored)) {
    if (now - copy.usedAt > recentUseMs) await remove(copy.name)
  }

  return removed
}
