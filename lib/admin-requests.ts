/**
 * Film requests at the top of the Médiathèque list (ADMIN-4B): what the
 * admin answer of GET /api/media-requests becomes on screen, and the French
 * wording of the section. Pure, so the order, the exclusion of the test
 * accounts, the plurals and the dates are tested without rendering.
 *
 * Rules:
 * - the requests of test accounts (`user_is_test`, address starting with
 *   `e2e-`) are never shown, as on the dashboard;
 * - pending requests: the most recent first (same order as the route and as
 *   the list of the Médiathèque);
 * - processed requests (added or refused): the 20 most recently decided.
 */

import { formatCount } from '@/lib/admin-overview-text'
import { formatDay } from '@/lib/admin-library'

export type RequestStatus = 'pending' | 'added' | 'rejected'

/** One request as the admin answer of GET /api/media-requests gives it */
export interface MediaRequestAnswer {
  id: string
  user_id: string | null
  user_name?: string | null
  user_is_test?: boolean | null
  tmdb_id: number | null
  media_type: 'movie' | 'tv' | null
  title: string
  year: number | null
  comment?: string | null
  status: RequestStatus
  created_at: string
  updated_at: string | null
}

export interface RequestRow {
  id: string
  title: string
  year: number | null
  /** Display name of the person, as the route gives it */
  person: string | null
  status: RequestStatus
  requestedAt: string
  /** Last change of status (the decision, for a processed request) */
  decidedAt: string | null
}

/** Processed requests shown under "Voir les demandes traitées" */
export const PROCESSED_LIMIT = 20
/** Time left to undo "Marquer comme ajouté" */
export const UNDO_DELAY_MS = 8000

export const REQUESTS_TITLE = 'Demandes'
/** Name the route gives when the account could not be read */
const UNKNOWN_PERSON = 'Inconnu'

const STATUSES: readonly RequestStatus[] = ['pending', 'added', 'rejected']

function isStatus(value: unknown): value is RequestStatus {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value)
}

/** Requests to show: test accounts left out, unreadable lines dropped */
export function toRequestRows(answers: MediaRequestAnswer[]): RequestRow[] {
  return answers
    .filter((answer) => answer.user_is_test !== true && isStatus(answer.status) && typeof answer.id === 'string')
    .map((answer) => ({
      id: answer.id,
      title: (answer.title ?? '').trim(),
      year: typeof answer.year === 'number' ? answer.year : null,
      person: answer.user_name ?? null,
      status: answer.status,
      requestedAt: answer.created_at,
      decidedAt: answer.updated_at ?? null,
    }))
}

function time(iso: string | null): number {
  const value = iso ? Date.parse(iso) : NaN
  return Number.isNaN(value) ? 0 : value
}

/** Pending requests, the most recent first */
export function pendingRows(rows: RequestRow[]): RequestRow[] {
  return rows
    .filter((row) => row.status === 'pending')
    .sort((a, b) => time(b.requestedAt) - time(a.requestedAt))
}

/** Added and refused requests, the most recently decided first, 20 at most */
export function processedRows(rows: RequestRow[], limit = PROCESSED_LIMIT): RequestRow[] {
  return rows
    .filter((row) => row.status !== 'pending')
    .sort((a, b) => time(b.decidedAt ?? b.requestedAt) - time(a.decidedAt ?? a.requestedAt))
    .slice(0, limit)
}

/** The rows after a change of status accepted by the route */
export function withStatus(rows: RequestRow[], id: string, status: RequestStatus, decidedAt: string): RequestRow[] {
  return rows.map((row) => row.id === id ? { ...row, status, decidedAt } : row)
}

// ─── Wording ────────────────────────────────────────────────────────────────

/** "Aucune demande en attente", "1 demande en attente", "3 demandes en attente" */
export function pendingSummary(count: number): string {
  if (count <= 0) return 'Aucune demande en attente'
  return count === 1 ? '1 demande en attente' : `${formatCount(count)} demandes en attente`
}

/** « Dune », the title the person typed (or their free message) */
export function requestTitle(row: Pick<RequestRow, 'title' | 'year'>): string {
  const title = `« ${row.title || 'Sans titre'} »`
  return row.year ? `${title} (${row.year})` : title
}

/** "Lionel"; an account that could not be read gives "une personne inconnue" */
export function personName(person: string | null): string {
  const name = (person ?? '').trim()
  return name && name !== UNKNOWN_PERSON ? name : 'une personne inconnue'
}

/** "le 7 décembre", with the year when it is not the current one */
export function onDay(iso: string | null, now: number, timeZone?: string): string | null {
  const day = iso ? formatDay(iso, now, timeZone) : null
  return day ? `le ${day}` : null
}

/** ", par Lionel, le 7 décembre" (what follows the title on a pending line) */
export function requestDetails(row: Pick<RequestRow, 'person' | 'requestedAt'>, now: number, timeZone?: string): string {
  const day = onDay(row.requestedAt, now, timeZone)
  return `, par ${personName(row.person)}${day ? `, ${day}` : ''}`
}

/** "Ajouté le 7 décembre", "Refusé le 3 novembre" */
export function processedStatus(row: Pick<RequestRow, 'status' | 'decidedAt' | 'requestedAt'>, now: number, timeZone?: string): string {
  const label = row.status === 'added' ? 'Ajouté' : row.status === 'rejected' ? 'Refusé' : 'En attente'
  const day = onDay(row.decidedAt ?? row.requestedAt, now, timeZone)
  return day ? `${label} ${day}` : label
}

/** ", par Lionel · Refusé le 3 novembre" (what follows the title on a processed line) */
export function processedDetails(row: Pick<RequestRow, 'person' | 'status' | 'decidedAt' | 'requestedAt'>, now: number, timeZone?: string): string {
  return `, par ${personName(row.person)} · ${processedStatus(row, now, timeZone)}`
}

export function refuseQuestion(row: Pick<RequestRow, 'title' | 'year' | 'person'>): string {
  return `Refuser la demande ${requestTitle(row)} de ${personName(row.person)} ?`
}

export const REFUSE_DETAIL =
  'Elle passera dans les demandes traitées, où elle peut être remise en attente. La personne n’est pas prévenue.'

export function addedNote(row: Pick<RequestRow, 'title' | 'year'>): string {
  return `${requestTitle(row)} est marqué comme ajouté.`
}

export function refusedNote(row: Pick<RequestRow, 'title' | 'year'>): string {
  return `La demande ${requestTitle(row)} est refusée.`
}

export function restoredNote(row: Pick<RequestRow, 'title' | 'year'>): string {
  return `${requestTitle(row)} est remis en attente.`
}

export function processedToggleLabel(open: boolean): string {
  return open ? 'Masquer les demandes traitées' : 'Voir les demandes traitées'
}

export const NO_PROCESSED = 'Aucune demande traitée.'
export const REQUESTS_LOADING = 'Lecture des demandes…'
export const REQUESTS_UNAVAILABLE = 'Demandes indisponibles pour le moment'
