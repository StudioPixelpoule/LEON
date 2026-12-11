/**
 * Filling `available_at` for the titles that were already watchable before
 * LEON kept this time (DISPONIBLE-1).
 *
 * Runs at start-up, in the background (it never delays LEON), and again with
 * each 5-minute synchronisation of the conversions, where it costs two short
 * reads when there is nothing left to fill: that is how it also runs when the
 * migration is applied while LEON is already up.
 *
 * For each watchable film or episode without a time:
 * - the end of its conversion read on disk (the master playlist, written
 *   last, or the `.done` marker, whichever is earlier: a marker added later
 *   to an old folder does not make it look recent);
 * - otherwise its arrival (created_at);
 * - never before its arrival (lib/availability.ts, backfilledAvailableAt).
 *
 * Guards:
 * - only empty times of watchable rows are filled, one row at a time, and
 *   nothing but `available_at` is written: a title is filled once;
 * - when the converted folder of a table (the root for films, series/ for
 *   episodes) cannot be read, or holds no finished conversion while titles
 *   wait, nothing at all is filled for that table and a warning is logged
 *   once (as the series guards of PROTECTION-SÉRIES do): a missing disk must
 *   not turn every conversion date into an arrival date. A finished
 *   conversion is a sub-folder with a master playlist or a `.done` marker:
 *   the files LEON itself writes at the root (queue-state.json,
 *   watcher-state.json) do not count, nor any other file. On GitHub and on a
 *   developer's machine the folder holds no conversion, or is absent, so
 *   nothing is ever written there (GitHub's end-to-end tests run LEON on the
 *   production database);
 * - pages of 200 rows, a short pause between pages;
 * - logs carry counts, never a path.
 *
 * The database and the disk are passed in, so every rule is tested with a
 * simulated database and disk (__tests__/lib/availability-backfill.test.ts).
 */

import { readdir, readFile, stat } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import {
  AVAILABLE_AT_COLUMN,
  PLAYABLE_COLUMN,
  PLAYABLE_VALUE,
  backfilledAvailableAt,
  parseAvailabilityDate,
  type AvailabilityTable,
} from './availability'
import { isMissingAvailabilityColumn, pathColumnOf } from './availability-store'
import { findTranscodedDirs, type TranscodedKind } from './transcoded-dir'

export interface BackfillRow {
  id: string
  /** Path of the source file: media.pcloud_fileid or episodes.filepath */
  path: string | null
  created_at: string | null
}

/** What the filling reads and writes in the database. */
export interface BackfillStore {
  /**
   * Watchable rows without a time, ids after `afterId`, in id order, at most
   * `limit`. 'missing-column' before the migration, null when unreadable.
   */
  listMissing(table: AvailabilityTable, afterId: string | null, limit: number): Promise<BackfillRow[] | 'missing-column' | null>
  /** Writes the time on a row still watchable and still without one. False when refused. */
  fill(table: AvailabilityTable, id: string, availableAt: string): Promise<boolean>
}

/** What the filling reads on the NAS. */
export interface BackfillDisk {
  /**
   * Whether a folder holds at least one finished conversion: a sub-folder,
   * not hidden and not one of `skip`, with a master playlist or a `.done`
   * marker. Throws when the folder cannot be read.
   */
  hasFinishedConversion(dir: string, skip: readonly string[]): Promise<boolean>
  /** When the conversion of this media ended, read on disk; null when unknown. */
  finishedAt(filepath: string, kind: TranscodedKind): Promise<Date | null>
}

export interface BackfillOptions {
  /** Root of the converted folders (series/ inside it for episodes) */
  transcodedRoot: string
  pageSize?: number
  /** Pause between two pages, in milliseconds */
  pauseMs?: number
  sleep?: (ms: number) => Promise<void>
}

export type BackfillRefusal = 'unreadable' | 'empty'

export interface BackfillReport {
  /** missing-column: the migration is not applied; failed: the database could not be read */
  status: 'done' | 'missing-column' | 'failed'
  filled: Record<AvailabilityTable, number>
  /** Times taken from the disk, and from the arrival */
  fromDisk: number
  fromArrival: number
  /** Rows left empty: no date at all, or the write was refused */
  left: number
  /** Tables not filled because their converted folder could not be trusted */
  refused: Partial<Record<AvailabilityTable, BackfillRefusal>>
}

const DEFAULT_PAGE_SIZE = 200
const DEFAULT_PAUSE_MS = 500
/** Rows of a page handled at the same time (disk reads and one-row updates). */
const ROWS_AT_ONCE = 8

const TABLES: AvailabilityTable[] = ['media', 'episodes']

function folderOf(table: AvailabilityTable, root: string): string {
  return table === 'media' ? root : path.join(root, 'series')
}

function kindOf(table: AvailabilityTable): TranscodedKind {
  return table === 'media' ? 'movie' : 'episode'
}

/** Sub-folders that are not conversions of the table: series/ at the root is not a film. */
function skippedIn(table: AvailabilityTable): readonly string[] {
  return table === 'media' ? ['series'] : []
}

/**
 * Whether the converted folder of a table can be trusted: readable, and
 * holding at least one finished conversion. Asked only when titles of that
 * table wait for a time.
 */
async function folderRefusal(disk: BackfillDisk, table: AvailabilityTable, root: string): Promise<BackfillRefusal | null> {
  try {
    return (await disk.hasFinishedConversion(folderOf(table, root), skippedIn(table))) ? null : 'empty'
  } catch {
    return 'unreadable'
  }
}

/** Fills the empty times of watchable films and episodes. Never throws. */
export async function runAvailabilityBackfill(
  store: BackfillStore,
  disk: BackfillDisk,
  options: BackfillOptions,
): Promise<BackfillReport> {
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const report: BackfillReport = {
    status: 'done',
    filled: { media: 0, episodes: 0 },
    fromDisk: 0,
    fromArrival: 0,
    left: 0,
    refused: {},
  }

  for (const table of TABLES) {
    let afterId: string | null = null
    let checkedFolder = false

    for (;;) {
      const page = await store.listMissing(table, afterId, pageSize)
      if (page === 'missing-column') return { ...report, status: 'missing-column' }
      if (page === null) return { ...report, status: 'failed' }
      if (page.length === 0) break

      // The folder is judged once, and only when something waits for it
      if (!checkedFolder) {
        checkedFolder = true
        const refusal = await folderRefusal(disk, table, options.transcodedRoot)
        if (refusal) {
          report.refused[table] = refusal
          break
        }
      }

      for (let start = 0; start < page.length; start += ROWS_AT_ONCE) {
        await Promise.all(page.slice(start, start + ROWS_AT_ONCE).map(async (row) => {
          const finished = row.path ? await disk.finishedAt(row.path, kindOf(table)).catch(() => null) : null
          const value = backfilledAvailableAt(finished, row.created_at)
          if (!value || !(await store.fill(table, row.id, value))) {
            report.left += 1
            return
          }
          report.filled[table] += 1
          if (finished) report.fromDisk += 1
          else report.fromArrival += 1
        }))
      }

      if (page.length < pageSize) break
      afterId = page[page.length - 1].id
      await sleep(pauseMs)
    }
  }

  return report
}

// ─── The NAS and the database of LEON ────────────────────────────────────────

/** A date written in a `.done` marker, else the marker's own date. */
async function markerDate(donePath: string): Promise<Date | null> {
  try {
    const written = parseAvailabilityDate((await readFile(donePath, 'utf-8')).trim())
    if (written) return written
  } catch {
    return null
  }
  try {
    return (await stat(donePath)).mtime
  } catch {
    return null
  }
}

/**
 * When a media's conversion ended, read on disk: in its first converted
 * folder that has one, the earlier of the master playlist (written last by a
 * conversion) and the `.done` marker. Read only: no marker is ever created.
 */
export async function finishedAtOnDisk(filepath: string, kind: TranscodedKind): Promise<Date | null> {
  for (const dir of findTranscodedDirs(filepath, { kind })) {
    const dates: Date[] = []
    try {
      dates.push((await stat(path.join(dir, 'playlist.m3u8'))).mtime)
    } catch {
      // No master playlist: an older layout, or not finished
    }
    const donePath = path.join(dir, '.done')
    if (existsSync(donePath)) {
      const done = await markerDate(donePath)
      if (done) dates.push(done)
    }
    if (dates.length > 0) return new Date(Math.min(...dates.map((date) => date.getTime())))
  }
  return null
}

/** Files that mark a finished conversion inside its folder. */
const FINISHED_MARKERS = ['playlist.m3u8', '.done']

/**
 * Whether a folder of the NAS holds a finished conversion. Stops at the
 * first one found: on the NAS that is one or two probes.
 */
export async function hasFinishedConversionOnDisk(dir: string, skip: readonly string[]): Promise<boolean> {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || skip.includes(entry.name)) continue
    if (FINISHED_MARKERS.some((marker) => existsSync(path.join(dir, entry.name, marker)))) return true
  }
  return false
}

/** The real disk: the NAS folders as LEON sees them. */
export const nasBackfillDisk: BackfillDisk = {
  hasFinishedConversion: hasFinishedConversionOnDisk,
  finishedAt: finishedAtOnDisk,
}

interface BackfillQuery extends PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }> {
  select(columns: string): BackfillQuery
  eq(column: string, value: unknown): BackfillQuery
  is(column: string, value: null): BackfillQuery
  gt(column: string, value: string): BackfillQuery
  order(column: string): BackfillQuery
  limit(count: number): BackfillQuery
}

interface BackfillClient {
  from(table: string): {
    select(columns: string): BackfillQuery
    update(values: Record<string, unknown>): BackfillQuery
  }
}

/** The database of LEON, with the service-role key. */
export function databaseBackfillStore(client: BackfillClient): BackfillStore {
  return {
    async listMissing(table, afterId, limit) {
      const pathColumn = pathColumnOf(table)
      let query = client.from(table)
        .select(`id, ${pathColumn}, created_at`)
        .eq(PLAYABLE_COLUMN, PLAYABLE_VALUE)
        .is(AVAILABLE_AT_COLUMN, null)
      if (afterId) query = query.gt('id', afterId)
      const { data, error } = await query.order('id').limit(limit)
      if (isMissingAvailabilityColumn(error)) return 'missing-column'
      if (error || !Array.isArray(data)) {
        console.error(`[DB] available_at filling: ${table} unreadable: ${error?.code ?? 'unknown'}`)
        return null
      }
      return (data as Array<Record<string, string | null>>).map((row) => ({
        id: String(row.id),
        path: row[pathColumn] ?? null,
        created_at: row.created_at ?? null,
      }))
    },
    async fill(table, id, availableAt) {
      const { error } = await client.from(table)
        .update({ [AVAILABLE_AT_COLUMN]: availableAt })
        .eq('id', id)
        .eq(PLAYABLE_COLUMN, PLAYABLE_VALUE)
        .is(AVAILABLE_AT_COLUMN, null)
        .select('id')
      return !error
    },
  }
}

let running = false
const warnedRefusals = new Set<string>()
let warnedFailure = false

const FOLDER_LABEL: Record<AvailabilityTable, string> = {
  media: 'converted films folder',
  episodes: 'converted series folder',
}

/** For tests: forget the warnings already logged. */
export function resetAvailabilityBackfillState(): void {
  running = false
  warnedRefusals.clear()
  warnedFailure = false
}

/**
 * Starts the filling in the background, unless one is running. Resolves when
 * it ends, with its report (null when it did not start); never rejects.
 * Callers do not wait for it.
 */
export async function startAvailabilityBackfill(
  store?: BackfillStore,
  disk: BackfillDisk = nasBackfillDisk,
  options?: Partial<BackfillOptions>,
): Promise<BackfillReport | null> {
  if (running) return null
  running = true
  try {
    const { TRANSCODED_DIR } = await import('./transcoding/types')
    const db = store ?? databaseBackfillStore((await import('./supabase')).createSupabaseAdmin() as unknown as BackfillClient)
    const report = await runAvailabilityBackfill(db, disk, { transcodedRoot: TRANSCODED_DIR, ...options })

    for (const [table, refusal] of Object.entries(report.refused) as Array<[AvailabilityTable, BackfillRefusal]>) {
      const key = `${table}:${refusal}`
      if (warnedRefusals.has(key)) continue
      warnedRefusals.add(key)
      console.warn(`[TRANSCODE] available_at not filled for ${table}: ${FOLDER_LABEL[table]} ${refusal === 'empty' ? 'holds no finished conversion' : 'cannot be read'}`)
    }
    if (report.status === 'failed' && !warnedFailure) {
      warnedFailure = true
      console.warn('[TRANSCODE] available_at filling stopped: database unreadable, retried at the next synchronisation')
    }
    // Rows left empty are tried again at each synchronisation: reported only with a filling
    const filled = report.filled.media + report.filled.episodes
    if (filled > 0) {
      console.log(`[TRANSCODE] available_at filled: ${report.filled.media} film(s), ${report.filled.episodes} episode(s) (${report.fromDisk} from disk, ${report.fromArrival} from arrival, ${report.left} left empty)`)
    }
    return report
  } catch (error) {
    console.error(`[TRANSCODE] available_at filling failed: ${error instanceof Error ? error.name : 'unknown'}`)
    return null
  } finally {
    running = false
  }
}
