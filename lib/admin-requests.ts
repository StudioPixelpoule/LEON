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
 * - an added request also says whether the person was told by the email
 *   « Ta demande est arrivée » (COURRIELS-3), and when, or why not; nothing
 *   is said before the migration of COURRIELS-3 (the route gives no
 *   notify_status then).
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
  /** COURRIELS-3, absent before its migration */
  notify_status?: NotifyStatus | null
  notify_reason?: string | null
  notified_at?: string | null
}

/** The email « Ta demande est arrivée » of a request (COURRIELS-3). */
export type NotifyStatus = 'sending' | 'sent' | 'refused' | 'skipped'

export interface RequestNotification {
  /** null: not sent yet */
  status: NotifyStatus | null
  reason: string | null
  /** When it was sent */
  at: string | null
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
  /** The email of COURRIELS-3; undefined before its migration */
  notification?: RequestNotification
  /** A free message, not a title of TMDB: it never gets the email */
  freeMessage?: boolean
}

/** Processed requests shown under "Voir les demandes traitées" */
export const PROCESSED_LIMIT = 20
/** Time left to undo "Marquer comme ajouté" */
export const UNDO_DELAY_MS = 8000

export const REQUESTS_TITLE = 'Demandes'
/** Name the route gives when the account could not be read */
const UNKNOWN_PERSON = 'Inconnu'

const STATUSES: readonly RequestStatus[] = ['pending', 'added', 'rejected']
const NOTIFY_STATUSES: readonly NotifyStatus[] = ['sending', 'sent', 'refused', 'skipped']

/** The email part of an answer; undefined when the route does not give it (migration not applied). */
function notificationOf(answer: MediaRequestAnswer): RequestNotification | undefined {
  if (!('notify_status' in answer)) return undefined
  const status = NOTIFY_STATUSES.find((value) => value === answer.notify_status) ?? null
  return { status, reason: answer.notify_reason ?? null, at: answer.notified_at ?? null }
}

function isStatus(value: unknown): value is RequestStatus {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value)
}

/** The email fields of a row, only those that are known (rows stay as they were before COURRIELS-3). */
function withNotification(answer: MediaRequestAnswer): Pick<RequestRow, 'notification' | 'freeMessage'> {
  const notification = notificationOf(answer)
  return {
    ...(notification ? { notification } : {}),
    ...(answer.tmdb_id === null ? { freeMessage: true } : {}),
  }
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
      ...withNotification(answer),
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

const SKIP_LABELS: Record<string, string> = {
  before_launch: 'Ajoutée avant les courriels, pas prévenue',
  no_account: 'Pas prévenue : compte supprimé',
  not_confirmed: 'Pas prévenue : compte non confirmé',
  banned: 'Pas prévenue : compte suspendu',
  test_account: 'Pas prévenue : compte de test',
  no_address: 'Pas prévenue : compte sans adresse',
  free_message: 'Pas prévenue : message libre, sans titre précis',
  duplicate: 'Pas prévenue de nouveau : même titre déjà annoncé',
}

/**
 * Whether the person was told that their request arrived (COURRIELS-3):
 * « Prévenue le 7 décembre », « Pas prévenue : compte supprimé »… null for a
 * request that is not added, or before the migration.
 */
export function notificationStatus(
  row: Pick<RequestRow, 'status' | 'notification' | 'freeMessage'>,
  now: number,
  timeZone?: string
): string | null {
  const notification = row.notification
  if (row.status !== 'added' || !notification) return null
  switch (notification.status) {
    case 'sent': {
      const day = onDay(notification.at, now, timeZone)
      return day ? `Prévenue ${day}` : 'Prévenue'
    }
    case 'sending':
      return 'Courriel en cours d’envoi'
    case 'refused':
      return notification.reason === 'interrupted' ? 'Pas prévenue : envoi interrompu' : 'Pas prévenue : refus de Resend'
    case 'skipped':
      return SKIP_LABELS[notification.reason ?? ''] ?? 'Pas prévenue'
    default:
      return row.freeMessage ? SKIP_LABELS.free_message : 'Courriel prévu dans les prochaines minutes'
  }
}

/** ", par Lionel · Refusé le 3 novembre" (what follows the title on a processed line) */
export function processedDetails(
  row: Pick<RequestRow, 'person' | 'status' | 'decidedAt' | 'requestedAt' | 'notification' | 'freeMessage'>,
  now: number,
  timeZone?: string
): string {
  const told = notificationStatus(row, now, timeZone)
  return `, par ${personName(row.person)} · ${processedStatus(row, now, timeZone)}${told ? ` · ${told}` : ''}`
}

export function refuseQuestion(row: Pick<RequestRow, 'title' | 'year' | 'person'>): string {
  return `Refuser la demande ${requestTitle(row)} de ${personName(row.person)} ?`
}

export const REFUSE_DETAIL =
  'Elle passera dans les demandes traitées, où elle peut être remise en attente. La personne n’est pas prévenue.'

/** Said after « Marquer comme ajouté » when the email will follow (COURRIELS-3). */
export const EMAIL_WILL_FOLLOW = 'La personne sera prévenue par courriel dans quelques minutes.'

export function addedNote(row: Pick<RequestRow, 'title' | 'year'> & Partial<Pick<RequestRow, 'notification' | 'freeMessage'>>): string {
  const note = `${requestTitle(row)} est marqué comme ajouté.`
  const willFollow = row.notification && row.notification.status === null && !row.freeMessage
  return willFollow ? `${note} ${EMAIL_WILL_FOLLOW}` : note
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
