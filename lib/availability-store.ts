/**
 * Writes and reads `available_at` in the database (DISPONIBLE-1), on the
 * server only, with the service-role key. The rule itself lives in
 * lib/availability.ts.
 *
 * - recordBecameAvailable: a title has just become watchable (end of a
 *   conversion, finished folder found by the synchronisation, import of a
 *   file whose conversion is already on disk). The time is written only on a
 *   watchable row that has none: a reconversion of a title that was already
 *   watchable keeps its time.
 * - recordNoLongerAvailable: a title stops being watchable (its converted
 *   folder was removed): not watchable any more, and no time. It gets a new
 *   time when it becomes watchable again.
 *
 * Until the migration that adds the column is applied, every request that
 * names it is refused by the database. LEON then carries on exactly as
 * before: reads go without the column (lists sorted by created_at), writes
 * of the time are skipped, and a single warning is logged. The column is
 * looked for again every 10 minutes, so applying the migration needs no
 * restart.
 */

import {
  AVAILABLE_AT_COLUMN,
  PLAYABLE_COLUMN,
  PLAYABLE_VALUE,
  type AvailabilityTable,
} from './availability'

/** PostgreSQL « undefined column », and PostgREST « column not in the schema cache ». */
const MISSING_COLUMN_CODES = new Set(['42703', 'PGRST204'])

/** How long LEON trusts « the column is missing » before looking again. */
export const AVAILABILITY_RECHECK_MS = 10 * 60_000

/** `.in()` lists are cut in pieces of this size, to keep each request short. */
const IDS_PER_REQUEST = 100

export interface DatabaseError {
  code?: string
  message?: string
}

let missingSince: number | null = null
let warnedMissing = false

/** True when the database refused a request because `available_at` does not exist yet. */
export function isMissingAvailabilityColumn(error: DatabaseError | null | undefined): boolean {
  if (!error || !error.code || !MISSING_COLUMN_CODES.has(error.code)) return false
  // Another unknown column is another problem: report it, do not hide it
  return !error.message || error.message.includes(AVAILABLE_AT_COLUMN)
}

/** False while the column is known to be missing (re-checked after AVAILABILITY_RECHECK_MS). */
export function availabilityColumnUsable(now: number = Date.now()): boolean {
  return missingSince === null || now - missingSince >= AVAILABILITY_RECHECK_MS
}

function noteMissing(now: number): void {
  missingSince = now
  if (warnedMissing) return
  warnedMissing = true
  console.warn('[DB] available_at not in the database yet: latest additions stay sorted by arrival until the DISPONIBLE-1 migration is applied')
}

function notePresent(): void {
  if (missingSince === null) return
  missingSince = null
  console.log('[DB] available_at found: latest additions now sorted by availability')
}

/** For tests: forget what was learnt about the column. */
export function resetAvailabilityColumnState(): void {
  missingSince = null
  warnedMissing = false
}

/**
 * Runs a request with the column, or without it when the database does not
 * have it yet. `run(true)` must name `available_at`, `run(false)` must not.
 * Any other error is returned as it is, for the caller to handle as before.
 */
export async function withAvailabilityColumn<R extends { error: DatabaseError | null }>(
  run: (withAvailability: boolean) => PromiseLike<R>,
  now: number = Date.now(),
): Promise<{ result: R; withAvailability: boolean }> {
  if (!availabilityColumnUsable(now)) {
    return { result: await run(false), withAvailability: false }
  }
  const result = await run(true)
  if (isMissingAvailabilityColumn(result.error)) {
    noteMissing(now)
    return { result: await run(false), withAvailability: false }
  }
  if (!result.error) notePresent()
  return { result, withAvailability: true }
}

// ─── Writes ──────────────────────────────────────────────────────────────────

/** Rows named by their ids, or by the path of their file (exact). */
export type AvailabilityTarget =
  | { ids: readonly string[] }
  | { path: string }

/** The minimal query builder these writes need (supabase-js, or a test double). */
interface UpdateBuilder extends PromiseLike<{ data: unknown; error: DatabaseError | null }> {
  eq(column: string, value: unknown): UpdateBuilder
  is(column: string, value: null): UpdateBuilder
  in(column: string, values: readonly string[]): UpdateBuilder
  select(columns: string): UpdateBuilder
}

export interface AvailabilityClient {
  from(table: string): { update(values: Record<string, unknown>): unknown }
}

async function defaultClient(): Promise<AvailabilityClient> {
  const supabase = (await import('./supabase')).createSupabaseAdmin()
  return supabase as unknown as AvailabilityClient
}

/** Column holding the file path: media.pcloud_fileid (a path, despite its name), episodes.filepath. */
export function pathColumnOf(table: AvailabilityTable): 'pcloud_fileid' | 'filepath' {
  return table === 'media' ? 'pcloud_fileid' : 'filepath'
}

/** Each request of a write: one per piece of ids, or one for a path. */
function targetPieces(table: AvailabilityTable, target: AvailabilityTarget): Array<(query: UpdateBuilder) => UpdateBuilder> {
  if ('path' in target) {
    return [(query) => query.eq(pathColumnOf(table), target.path)]
  }
  const ids = Array.from(new Set(target.ids))
  const pieces: Array<(query: UpdateBuilder) => UpdateBuilder> = []
  for (let start = 0; start < ids.length; start += IDS_PER_REQUEST) {
    const piece = ids.slice(start, start + IDS_PER_REQUEST)
    pieces.push((query) => query.in('id', piece))
  }
  return pieces
}

function countOf(data: unknown): number {
  return Array.isArray(data) ? data.length : 0
}

/**
 * A title has just become watchable: writes `now` on each named row that is
 * watchable and has no time yet. Returns how many rows got a time. Never
 * throws, and never changes anything but `available_at`.
 */
export async function recordBecameAvailable(
  table: AvailabilityTable,
  target: AvailabilityTarget,
  now: Date = new Date(),
  client?: AvailabilityClient,
): Promise<number> {
  if (!availabilityColumnUsable(now.getTime())) return 0
  const pieces = targetPieces(table, target)
  if (pieces.length === 0) return 0

  try {
    const db = client ?? await defaultClient()
    let recorded = 0
    for (const narrow of pieces) {
      const query = db.from(table).update({ [AVAILABLE_AT_COLUMN]: now.toISOString() }) as UpdateBuilder
      const { data, error } = await narrow(query)
        .eq(PLAYABLE_COLUMN, PLAYABLE_VALUE)
        // Already watchable (a reconversion): its time stays
        .is(AVAILABLE_AT_COLUMN, null)
        .select('id')
      if (isMissingAvailabilityColumn(error)) {
        noteMissing(now.getTime())
        return recorded
      }
      if (error) {
        console.error(`[DB] available_at not recorded (${table}): ${error.code ?? 'unknown'}`)
        continue
      }
      notePresent()
      recorded += countOf(data)
    }
    return recorded
  } catch (error) {
    console.error(`[DB] available_at not recorded (${table}): ${error instanceof Error ? error.name : 'unknown'}`)
    return 0
  }
}

/**
 * A title stops being watchable (its converted folder is gone): it leaves
 * the catalogue and loses its time, so that it gets a new one when it is
 * watchable again. Before the migration only `is_transcoded` is changed.
 * Returns how many rows were changed, or null when the database refused.
 */
export async function recordNoLongerAvailable(
  table: AvailabilityTable,
  target: AvailabilityTarget,
  client?: AvailabilityClient,
): Promise<number | null> {
  const pieces = targetPieces(table, target)
  if (pieces.length === 0) return 0

  try {
    const db = client ?? await defaultClient()
    let changed = 0
    for (const narrow of pieces) {
      const { result } = await withAvailabilityColumn((withAvailability) => {
        const values: Record<string, unknown> = { [PLAYABLE_COLUMN]: false }
        if (withAvailability) values[AVAILABLE_AT_COLUMN] = null
        const query = db.from(table).update(values) as UpdateBuilder
        return narrow(query).select('id')
      })
      if (result.error) {
        console.error(`[DB] title not marked unavailable (${table}): ${result.error.code ?? 'unknown'}`)
        return null
      }
      changed += countOf(result.data)
    }
    return changed
  } catch (error) {
    console.error(`[DB] title not marked unavailable (${table}): ${error instanceof Error ? error.name : 'unknown'}`)
    return null
  }
}
