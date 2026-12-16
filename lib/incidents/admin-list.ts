/**
 * The admin side of the incidents table (ALERTES-3): read the rows not
 * settled yet for the dashboard, and settle a group when Lionel presses
 * « Réglé ». Server only, with the service-role client (the table is closed
 * to everybody else, SÉCURITÉ-BASE). Writes in the database only, never on
 * the NAS's disk: these work wherever LEON runs.
 *
 * The rules of the groups are in lib/admin-incidents.ts.
 */

import type { createSupabaseAdmin } from '@/lib/supabase'
import { isMissingTable } from '@/lib/email/preferences'
import type { IncidentReading, ResolveRequest } from '@/lib/admin-incidents'
import { isIncidentKind } from './kinds'

type Supabase = ReturnType<typeof createSupabaseAdmin>

/** Rows read per request, newest first. */
export const INCIDENTS_PAGE_SIZE = 1000
/** Requests at most: beyond 10 000 unsettled rows, the counts are lower bounds. */
export const INCIDENTS_MAX_PAGES = 10

const COLUMNS = 'id, kind, title_key, title_label, media_id, series_id, user_id, detail, occurred_at'

interface IncidentRow {
  id: number
  kind: string
  title_key: string | null
  title_label: string | null
  media_id: string | null
  series_id: string | null
  user_id: string | null
  detail: string | null
  occurred_at: string
}

interface DatabaseError {
  code?: string
  message?: string
}

function failure(error: DatabaseError): Error {
  if (isMissingTable(error)) return new Error('incidents table missing (migration 20261216_incidents not applied)')
  return new Error(`database error ${error.code ?? 'unknown'}`)
}

function toReading(row: IncidentRow): IncidentReading | null {
  if (!isIncidentKind(row.kind) || typeof row.id !== 'number') return null
  return {
    id: row.id,
    kind: row.kind,
    titleKey: row.title_key ?? '',
    titleLabel: row.title_label,
    mediaId: row.media_id,
    seriesId: row.series_id,
    userId: row.user_id,
    detail: row.detail,
    occurredAt: row.occurred_at,
  }
}

/**
 * Every row not settled yet, newest first, page by page on the id (a row
 * noted while reading never shifts a page). Throws when the table cannot be
 * read: the dashboard then says « Indisponible » rather than « rien ».
 */
export async function readUnresolvedIncidents(db: Supabase): Promise<{ rows: IncidentReading[]; complete: boolean }> {
  const rows: IncidentReading[] = []
  let before: number | null = null
  for (let page = 0; page < INCIDENTS_MAX_PAGES; page++) {
    let query = db.from('incidents').select(COLUMNS).is('resolved_at', null)
    if (before !== null) query = query.lt('id', before)
    const { data, error } = await query.order('id', { ascending: false }).limit(INCIDENTS_PAGE_SIZE)
    if (error) throw failure(error)
    const batch = (data ?? []) as IncidentRow[]
    for (const row of batch) {
      const reading = toReading(row)
      if (reading) rows.push(reading)
    }
    if (batch.length < INCIDENTS_PAGE_SIZE) return { rows, complete: true }
    before = batch[batch.length - 1].id
  }
  return { rows, complete: false }
}

/**
 * Settle the rows of one group up to the newest one the dashboard showed.
 * Returns how many rows were settled (0 when another tab did it first).
 */
export async function resolveIncidentGroup(db: Supabase, request: ResolveRequest, at: Date): Promise<number> {
  const { data, error } = await db
    .from('incidents')
    .update({ resolved_at: at.toISOString() })
    .is('resolved_at', null)
    .eq('kind', request.kind)
    .eq('title_key', request.titleKey)
    .lte('id', request.throughId)
    .select('id')
  if (error) throw failure(error)
  return (data ?? []).length
}
