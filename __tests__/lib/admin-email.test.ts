/**
 * Sentences of the admin's Courriel screen (COURRIELS-2b), in Toronto time.
 */

import { describe, it, expect } from 'vitest'
import {
  deliveryLabel,
  frenchTime,
  moveItem,
  noteLength,
  pastSentence,
  screenHeadline,
  titlesLabel,
  upcomingSentence,
  type DigestScreenView,
  type EditionSummaryView,
  type UpcomingEditionView,
} from '@/lib/admin-email'

const UPCOMING: UpcomingEditionView = {
  sendAt: '2026-12-11T22:00:00.000Z',
  status: 'draft',
  adjusted: false,
  note: '',
  entries: [{ key: 'film:a', kind: 'film', id: 'a', title: 'A', year: 2020, posterUrl: null, detail: null, pick: false, rating: null, wide: false }],
  discoveries: [],
  removedCount: 0,
  recipients: 5,
  featured: null,
  postponed: [],
}

const SENT: EditionSummaryView = {
  sendAt: '2026-12-11T22:00:00.000Z',
  status: 'sent',
  completedAt: '2026-12-11T22:02:00.000Z',
  titles: 12,
  recipients: 6,
  sent: 5,
  refused: 1,
}

function view(values: Partial<DigestScreenView> = {}): DigestScreenView {
  return { setup: 'ready', now: '2026-12-09T15:00:00.000Z', edition: UPCOMING, recent: null, pool: [], history: [], ...values }
}

describe('the state of the week', () => {
  it('says when the digest leaves and to how many people', () => {
    expect(upcomingSentence(UPCOMING)).toBe('Envoi prévu vendredi 11 décembre à 17 h, à 5 personnes.')
    expect(upcomingSentence({ ...UPCOMING, recipients: 1 })).toBe('Envoi prévu vendredi 11 décembre à 17 h, à 1 personne.')
  })

  it('says when nothing is new, and when the week is suspended', () => {
    expect(upcomingSentence({ ...UPCOMING, entries: [] })).toBe('Rien de nouveau cette semaine : pas d’envoi.')
    expect(upcomingSentence({ ...UPCOMING, status: 'suspended' })).toBe('Suspendu cette semaine.')
  })

  it('says when it was sent, to how many, with the refusals', () => {
    expect(pastSentence(SENT)).toBe('Envoyé le vendredi 11 décembre à 17 h 02 à 5 personnes (1 refus).')
    expect(pastSentence({ ...SENT, refused: 0 })).toBe('Envoyé le vendredi 11 décembre à 17 h 02 à 5 personnes.')
  })

  it('shows the week just gone first, then the next one', () => {
    const headline = screenHeadline(view({ recent: SENT, edition: { ...UPCOMING, sendAt: '2026-12-18T22:00:00.000Z' } }))
    expect(headline.strong).toMatch(/^Envoyé le vendredi 11 décembre/)
    expect(headline.soft).toBe('Le prochain se prépare ci-dessous : vendredi 18 décembre à 17 h.')
  })

  it('keeps 17 h in summer time', () => {
    expect(frenchTime('2027-07-09T21:00:00.000Z')).toBe('17 h')
  })
})

describe('the history', () => {
  it('counts titles and people', () => {
    expect(titlesLabel(12)).toBe('12 titres')
    expect(titlesLabel(1)).toBe('1 titre')
    expect(titlesLabel(0)).toBe('—')
    expect(deliveryLabel(SENT)).toBe('5 personnes, 1 refus')
    expect(deliveryLabel({ ...SENT, status: 'nothing_new' })).toBe('—')
  })
})

describe('moveItem', () => {
  it('moves one place, never past an end', () => {
    expect(moveItem(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c'])
    expect(moveItem(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b'])
    expect(moveItem(['a', 'b'], 0, -1)).toEqual(['a', 'b'])
  })
})

describe('noteLength', () => {
  it('counts characters as the server does', () => {
    expect(noteLength('  été\r\n ')).toBe(3)
  })
})
