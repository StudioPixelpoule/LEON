/**
 * Film requests of the Médiathèque (ADMIN-4B): test accounts left out, order
 * of the pending and processed requests, plurals, names and dates. Pure
 * functions: no database, the clock is passed in.
 */

import { describe, it, expect } from 'vitest'
import {
  PROCESSED_LIMIT,
  EMAIL_WILL_FOLLOW,
  addedNote,
  notificationStatus,
  onDay,
  pendingRows,
  pendingSummary,
  personName,
  processedDetails,
  processedRows,
  processedStatus,
  processedToggleLabel,
  refuseQuestion,
  refusedNote,
  requestDetails,
  requestTitle,
  restoredNote,
  toRequestRows,
  withStatus,
  type MediaRequestAnswer,
  type RequestRow,
} from '@/lib/admin-requests'

const PARIS = 'Europe/Paris'
const NOW = Date.parse('2026-12-07T10:00:00Z')

function answer(id: string, extra: Partial<MediaRequestAnswer> = {}): MediaRequestAnswer {
  return {
    id,
    user_id: `user-${id}`,
    user_name: 'Lionel',
    user_is_test: false,
    tmdb_id: 1,
    media_type: 'movie',
    title: `Film ${id}`,
    year: null,
    status: 'pending',
    created_at: '2026-12-01T12:00:00Z',
    updated_at: '2026-12-01T12:00:00Z',
    ...extra,
  }
}

function row(id: string, extra: Partial<RequestRow> = {}): RequestRow {
  return {
    id,
    title: `Film ${id}`,
    year: null,
    person: 'Lionel',
    status: 'pending',
    requestedAt: '2026-12-01T12:00:00Z',
    decidedAt: null,
    ...extra,
  }
}

describe('toRequestRows', () => {
  it('leaves out the requests of test accounts, as the dashboard does', () => {
    const rows = toRequestRows([
      answer('a'),
      answer('b', { user_is_test: true, user_name: 'e2e-user' }),
      answer('c', { user_is_test: undefined }),
    ])
    expect(rows.map((r) => r.id)).toEqual(['a', 'c'])
  })

  it('keeps the name, the year and both dates, and drops an unknown status', () => {
    const rows = toRequestRows([
      answer('a', { title: '  Dune  ', year: 2021, updated_at: '2026-12-05T08:00:00Z' }),
      answer('b', { status: 'archived' as MediaRequestAnswer['status'] }),
      answer('c', { user_name: null, updated_at: null }),
    ])
    expect(rows).toEqual([
      { id: 'a', title: 'Dune', year: 2021, person: 'Lionel', status: 'pending', requestedAt: '2026-12-01T12:00:00Z', decidedAt: '2026-12-05T08:00:00Z' },
      { id: 'c', title: 'Film c', year: null, person: null, status: 'pending', requestedAt: '2026-12-01T12:00:00Z', decidedAt: null },
    ])
  })
})

describe('order', () => {
  it('pending: only pending, the most recent request first', () => {
    const rows = [
      row('old', { requestedAt: '2026-11-01T00:00:00Z' }),
      row('added', { status: 'added', requestedAt: '2026-12-06T00:00:00Z' }),
      row('new', { requestedAt: '2026-12-06T00:00:00Z' }),
      row('mid', { requestedAt: '2026-12-01T00:00:00Z' }),
    ]
    expect(pendingRows(rows).map((r) => r.id)).toEqual(['new', 'mid', 'old'])
  })

  it('processed: added and refused, the most recently decided first, 20 at most', () => {
    const rows = [
      row('pending'),
      row('refused', { status: 'rejected', decidedAt: '2026-12-06T00:00:00Z' }),
      row('added', { status: 'added', decidedAt: '2026-12-02T00:00:00Z' }),
      row('no-date', { status: 'added', decidedAt: null, requestedAt: '2026-12-04T00:00:00Z' }),
    ]
    expect(processedRows(rows).map((r) => r.id)).toEqual(['refused', 'no-date', 'added'])

    const many = Array.from({ length: 30 }, (_, i) =>
      row(`r${i}`, { status: 'added', decidedAt: new Date(Date.UTC(2026, 10, 1 + i)).toISOString() }))
    const shown = processedRows(many)
    expect(PROCESSED_LIMIT).toBe(20)
    expect(shown).toHaveLength(20)
    expect(shown[0].id).toBe('r29')
    expect(shown[19].id).toBe('r10')
  })

  it('withStatus changes only the request concerned', () => {
    const rows = [row('a'), row('b')]
    const next = withStatus(rows, 'b', 'added', '2026-12-07T10:00:00Z')
    expect(next[0]).toBe(rows[0])
    expect(next[1]).toMatchObject({ status: 'added', decidedAt: '2026-12-07T10:00:00Z' })
    expect(pendingRows(next).map((r) => r.id)).toEqual(['a'])
    expect(processedRows(next).map((r) => r.id)).toEqual(['b'])
  })
})

describe('wording', () => {
  it('pendingSummary: none, singular, plural with French thousands', () => {
    expect(pendingSummary(0)).toBe('Aucune demande en attente')
    expect(pendingSummary(1)).toBe('1 demande en attente')
    expect(pendingSummary(3)).toBe('3 demandes en attente')
    expect(pendingSummary(1200)).toBe('1 200 demandes en attente')
  })

  it('requestTitle: in French quotes, with the year when known', () => {
    expect(requestTitle({ title: 'Dune', year: 2021 })).toBe('« Dune » (2021)')
    expect(requestTitle({ title: 'Un film avec Belmondo', year: null })).toBe('« Un film avec Belmondo »')
    expect(requestTitle({ title: '', year: null })).toBe('« Sans titre »')
  })

  it('personName: the display name, or an unknown person', () => {
    expect(personName(' Marie ')).toBe('Marie')
    expect(personName('Inconnu')).toBe('une personne inconnue')
    expect(personName(null)).toBe('une personne inconnue')
    expect(personName('')).toBe('une personne inconnue')
  })

  it('dates: the day in Paris time, the year only when it is not the current one', () => {
    expect(onDay('2026-12-07T09:00:00Z', NOW, PARIS)).toBe('le 7 décembre')
    // 23:30 UTC on the 6th is already the 7th in Paris
    expect(onDay('2026-12-06T23:30:00Z', NOW, PARIS)).toBe('le 7 décembre')
    expect(onDay('2025-11-03T12:00:00Z', NOW, PARIS)).toBe('le 3 novembre 2025')
    expect(onDay('not a date', NOW, PARIS)).toBeNull()
    expect(onDay(null, NOW, PARIS)).toBeNull()
  })

  it('requestDetails: by whom and when', () => {
    expect(requestDetails({ person: 'Marie', requestedAt: '2026-12-04T12:00:00Z' }, NOW, PARIS)).toBe(', par Marie, le 4 décembre')
    expect(requestDetails({ person: null, requestedAt: 'x' }, NOW, PARIS)).toBe(', par une personne inconnue')
  })

  it('processedStatus and processedDetails: status and date of the decision', () => {
    const added = row('a', { status: 'added', decidedAt: '2026-12-05T12:00:00Z' })
    const refused = row('b', { status: 'rejected', decidedAt: '2025-10-01T12:00:00Z', person: 'Marie' })
    expect(processedStatus(added, NOW, PARIS)).toBe('Ajouté le 5 décembre')
    expect(processedStatus(refused, NOW, PARIS)).toBe('Refusé le 1 octobre 2025')
    expect(processedStatus(row('c', { status: 'added', decidedAt: null }), NOW, PARIS)).toBe('Ajouté le 1 décembre')
    expect(processedDetails(refused, NOW, PARIS)).toBe(', par Marie · Refusé le 1 octobre 2025')
  })

  it('confirmation, notes and toggle', () => {
    const dune = { title: 'Dune', year: 2021, person: 'Marie' }
    expect(refuseQuestion(dune)).toBe('Refuser la demande « Dune » (2021) de Marie ?')
    expect(addedNote(dune)).toBe('« Dune » (2021) est marqué comme ajouté.')
    expect(refusedNote(dune)).toBe('La demande « Dune » (2021) est refusée.')
    expect(restoredNote(dune)).toBe('« Dune » (2021) est remis en attente.')
    expect(processedToggleLabel(false)).toBe('Voir les demandes traitées')
    expect(processedToggleLabel(true)).toBe('Masquer les demandes traitées')
  })
})

describe('the email « Ta demande est arrivée » on a processed line (COURRIELS-3)', () => {
  const added = (notification: RequestRow['notification'], extra: Partial<RequestRow> = {}) =>
    row('n', { status: 'added', decidedAt: '2026-12-05T12:00:00Z', person: 'Marie', notification, ...extra })

  it('reads the email columns of the route, absent before the migration', () => {
    const [before] = toRequestRows([answer('a', { status: 'added' })])
    expect(before.notification).toBeUndefined()
    const [after] = toRequestRows([answer('b', { status: 'added', notify_status: 'sent', notify_reason: null, notified_at: '2026-12-06T15:00:00Z' })])
    expect(after.notification).toEqual({ status: 'sent', reason: null, at: '2026-12-06T15:00:00Z' })
    const [waiting] = toRequestRows([answer('c', { status: 'added', notify_status: null })])
    expect(waiting.notification).toEqual({ status: null, reason: null, at: null })
    const [free] = toRequestRows([answer('d', { tmdb_id: null })])
    expect(free.freeMessage).toBe(true)
  })

  it('« Prévenue le … », or why not', () => {
    expect(notificationStatus(added({ status: 'sent', reason: null, at: '2026-12-06T15:00:00Z' }), NOW, PARIS)).toBe('Prévenue le 6 décembre')
    expect(notificationStatus(added({ status: null, reason: null, at: null }), NOW, PARIS)).toBe('Courriel prévu dans les prochaines minutes')
    expect(notificationStatus(added({ status: 'sending', reason: null, at: null }), NOW, PARIS)).toBe('Courriel en cours d’envoi')
    expect(notificationStatus(added({ status: 'refused', reason: 'unauthorized', at: null }), NOW, PARIS)).toBe('Pas prévenue : refus de Resend')
    expect(notificationStatus(added({ status: 'refused', reason: 'interrupted', at: null }), NOW, PARIS)).toBe('Pas prévenue : envoi interrompu')
    expect(notificationStatus(added({ status: 'skipped', reason: 'no_account', at: null }), NOW, PARIS)).toBe('Pas prévenue : compte supprimé')
    expect(notificationStatus(added({ status: 'skipped', reason: 'not_confirmed', at: null }), NOW, PARIS)).toBe('Pas prévenue : compte non confirmé')
    expect(notificationStatus(added({ status: 'skipped', reason: 'before_launch', at: null }), NOW, PARIS)).toBe('Ajoutée avant les courriels, pas prévenue')
    expect(notificationStatus(added({ status: 'skipped', reason: 'something_new', at: null }), NOW, PARIS)).toBe('Pas prévenue')
    expect(notificationStatus(added({ status: null, reason: null, at: null }, { freeMessage: true }), NOW, PARIS)).toBe('Pas prévenue : message libre, sans titre précis')
  })

  it('nothing for a refused request, nor before the migration', () => {
    expect(notificationStatus(row('r', { status: 'rejected', notification: { status: null, reason: null, at: null } }), NOW, PARIS)).toBeNull()
    expect(notificationStatus(added(undefined), NOW, PARIS)).toBeNull()
  })

  it('follows the decision on the processed line', () => {
    expect(processedDetails(added({ status: 'sent', reason: null, at: '2026-12-06T15:00:00Z' }), NOW, PARIS))
      .toBe(', par Marie · Ajouté le 5 décembre · Prévenue le 6 décembre')
    expect(processedDetails(added(undefined), NOW, PARIS)).toBe(', par Marie · Ajouté le 5 décembre')
  })

  it('« Marquer comme ajouté » says the email will follow, only when it will', () => {
    const dune = { title: 'Dune', year: 2021 }
    expect(addedNote({ ...dune, notification: { status: null, reason: null, at: null } })).toBe(`« Dune » (2021) est marqué comme ajouté. ${EMAIL_WILL_FOLLOW}`)
    expect(addedNote({ ...dune, notification: { status: 'sent', reason: null, at: 'x' } })).toBe('« Dune » (2021) est marqué comme ajouté.')
    expect(addedNote({ ...dune, notification: { status: null, reason: null, at: null }, freeMessage: true })).toBe('« Dune » (2021) est marqué comme ajouté.')
    expect(addedNote(dune)).toBe('« Dune » (2021) est marqué comme ajouté.')
  })
})
