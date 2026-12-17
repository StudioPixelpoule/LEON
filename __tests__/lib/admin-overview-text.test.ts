/**
 * Admin dashboard wording (ADMIN-2): plurals, sentences and the empty list.
 * French typesetting: narrow no-break space (U+202F) for thousands and before %.
 */

import { describe, it, expect } from 'vitest'
import {
  NOTHING_TO_REPORT,
  catalogColumn,
  followUpLine,
  headline,
  onlineSince,
  shortVersion,
  summary,
  transcodeColumn,
  volumeColumn,
  watchingColumn,
  incidentDetails,
  incidentSheetLink,
  incidentText,
} from '@/lib/admin-overview-text'
import { incidentSubject } from '@/lib/incidents/incident-email'
import { INCIDENT_KINDS } from '@/lib/incidents/kinds'
import type { OverviewTranscode } from '@/lib/admin-overview'

const NNBSP = '\u202f'
const TIB = 1024 ** 4

function transcode(overrides: Partial<OverviewTranscode> = {}): OverviewTranscode {
  return { active: 0, pending: 0, failed: 0, queueSize: 0, current: null, ...overrides }
}

describe('title-sentence', () => {
  it('says all is well when nothing needs attention', () => {
    expect(headline(0)).toBe('Tout va bien.')
  })

  it('counts what needs attention, in words', () => {
    expect(headline(1)).toBe('Une chose demande votre attention.')
    expect(headline(2)).toBe('Deux choses demandent votre attention.')
    expect(headline(3)).toBe('Trois choses demandent votre attention.')
  })
})

describe('summary sentence', () => {
  it('matches the mock-up', () => {
    expect(summary({ activeViewers: 0, accounts: 5 }, transcode({ active: 1, pending: 12, queueSize: 13 })))
      .toBe('Personne ne regarde en ce moment, et treize films sont en cours de conversion.')
  })

  it('agrees with one viewer and one film', () => {
    expect(summary({ activeViewers: 1, accounts: 5 }, transcode({ active: 1, queueSize: 1 })))
      .toBe('Une personne regarde en ce moment, et un film est en cours de conversion.')
  })

  it('says when nothing converts, or when films only wait', () => {
    expect(summary({ activeViewers: 2, accounts: 5 }, transcode()))
      .toBe("Deux personnes regardent en ce moment, et aucune conversion n'est en cours.")
    expect(summary({ activeViewers: 0, accounts: 5 }, transcode({ pending: 4, queueSize: 4 })))
      .toBe('Personne ne regarde en ce moment, et quatre films attendent leur conversion.')
    expect(summary({ activeViewers: 0, accounts: 5 }, transcode({ pending: 1, queueSize: 1 })))
      .toBe('Personne ne regarde en ce moment, et un film attend sa conversion.')
  })

  it('writes large numbers in figures', () => {
    expect(summary({ activeViewers: 0, accounts: 5 }, transcode({ active: 1, pending: 1200, queueSize: 1201 })))
      .toBe(`Personne ne regarde en ce moment, et 1${NNBSP}201 films sont en cours de conversion.`)
  })

  it('keeps what it knows when a source is missing', () => {
    expect(summary(null, transcode())).toBe("Aucune conversion n'est en cours.")
    expect(summary({ activeViewers: 0, accounts: 5 }, null)).toBe('Personne ne regarde en ce moment.')
    expect(summary(null, null)).toBe('')
  })
})

describe('columns', () => {
  it('catalogue: films, series and episodes, pending only when there are some', () => {
    expect(catalogColumn({ films: 522, series: 42, episodes: 2181, pendingConversion: 0 })).toEqual({
      value: '522 films',
      details: [`42 séries, 2${NNBSP}181 épisodes`],
    })
    expect(catalogColumn({ films: 1, series: 1, episodes: 1, pendingConversion: 3 })).toEqual({
      value: '1 film',
      details: ['1 série, 1 épisode', '3 en attente de conversion'],
    })
    expect(catalogColumn({ films: 0, series: 0, episodes: 0, pendingConversion: 0 }).value).toBe('0 film')
  })

  it('space on the NAS: free, used and total as in the mock-up', () => {
    const text = volumeColumn({ totalBytes: 7.3 * TIB, usedBytes: 5.7 * TIB, availableBytes: 1.2 * TIB, usedRatio: 0.83 })
    expect(text).toEqual({ value: '1,2 To libres', details: ['5,7 To utilisés sur 7,3'] })
  })

  it('space on the NAS: gigabytes under one terabyte', () => {
    const text = volumeColumn({ totalBytes: 7.3 * TIB, usedBytes: 7.2 * TIB, availableBytes: 0.5 * TIB, usedRatio: 0.93 })
    expect(text.value).toBe('512 Go libres')
  })

  it('playbacks now: zero and one take the singular', () => {
    expect(watchingColumn({ activeViewers: 0, accounts: 5 })).toEqual({ value: '0 lecture', details: ['5 personnes ont un compte'] })
    expect(watchingColumn({ activeViewers: 1, accounts: 1 })).toEqual({ value: '1 lecture', details: ['1 personne a un compte'] })
    expect(watchingColumn({ activeViewers: 3, accounts: 0 })).toEqual({ value: '3 lectures', details: ["Personne n'a de compte"] })
  })

  it('conversion: in progress or none, waiting and failures', () => {
    expect(transcodeColumn(transcode({ active: 1, pending: 12, queueSize: 13 })))
      .toEqual({ value: '1 en cours', details: ['12 en attente, aucun échec'] })
    expect(transcodeColumn(transcode({ failed: 1 }))).toEqual({ value: 'Aucune', details: ['aucune en attente, 1 échec'] })
    expect(transcodeColumn(transcode({ pending: 2, failed: 3, queueSize: 2 })).details).toEqual(['2 en attente, 3 échecs'])
  })
})

describe('"À suivre" lines', () => {
  it('film requests open the Médiathèque requests', () => {
    expect(followUpLine({ kind: 'pending-requests', tone: 'signal', count: 1 })).toEqual({
      key: 'pending-requests',
      tone: 'signal',
      text: '1 demande de film en attente',
      action: { label: 'Ouvrir la médiathèque', href: '/admin?vue=mediatheque#demandes' },
    })
    expect(followUpLine({ kind: 'pending-requests', tone: 'signal', count: 3 }).text).toBe('3 demandes de films en attente')
  })

  it('failures open the Transcodage queue', () => {
    const line = followUpLine({ kind: 'failed-conversions', tone: 'signal', count: 2 })
    expect(line.text).toBe('2 conversions en échec')
    expect(line.action).toEqual({ label: 'Voir la file', href: '/admin?vue=transcodage' })
    expect(followUpLine({ kind: 'failed-conversions', tone: 'signal', count: 1 }).text).toBe('1 conversion en échec')
  })

  it('a full volume has no link', () => {
    const line = followUpLine({ kind: 'volume-full', tone: 'signal', usedRatio: 0.92 })
    expect(line.text).toBe(`Le NAS est plein à 92${NNBSP}%`)
    expect(line.action).toBeNull()
  })

  it('the running conversion gives the film and its progress, in grey', () => {
    const line = followUpLine({ kind: 'conversion-running', tone: 'neutral', title: 'Dune (2021)', progress: 42 })
    expect(line).toEqual({
      key: 'conversion-running',
      tone: 'neutral',
      text: `Dune (2021), 42${NNBSP}%`,
      action: { label: 'Voir la file', href: '/admin?vue=transcodage' },
    })
  })

  it('an empty list says there is nothing to report', () => {
    expect(NOTHING_TO_REPORT).toBe('Rien à signaler')
  })
})

describe('"À suivre" lines of the series safety (PROTECTION-SÉRIES)', () => {
  it('shows the sentence of the guard that blocked', () => {
    const line = followUpLine({ kind: 'series-cleanup-refused', tone: 'signal', message: 'Le dossier des séries est vide.' })
    expect(line.tone).toBe('signal')
    expect(line.text).toBe('Nettoyage des séries suspendu. Le dossier des séries est vide.')
    expect(line.action).toBeNull()
  })

  it('names the series left aside, three at most', () => {
    expect(followUpLine({ kind: 'series-cleanup-ignored', tone: 'signal', titles: ['Kaamelott'] }).text).toBe(
      '1 série laissée de côté par le nettoyage des doublons, hors du dossier des séries ou sans série principale : « Kaamelott »'
    )
    expect(followUpLine({ kind: 'series-cleanup-ignored', tone: 'signal', titles: ['A', 'B', 'C', 'D', 'E'] }).text).toBe(
      '5 séries laissées de côté par le nettoyage des doublons, hors du dossier des séries ou sans série principale : ' +
      '« A », « B », « C » et 2 autres'
    )
  })
})

describe('bottom of the navigation column', () => {
  it('shortens a commit to seven characters and keeps other versions', () => {
    expect(shortVersion('2df8bd3a91c4e5f6')).toBe('2df8bd3')
    expect(shortVersion('dev')).toBe('dev')
  })

  it('gives the start date and time in French', () => {
    expect(onlineSince('2026-12-06T13:40:00Z', 'UTC')).toBe('en ligne depuis le 6 décembre à 13 h 40')
    expect(onlineSince('2026-01-02T08:05:00Z', 'UTC')).toBe('en ligne depuis le 2 janvier à 8 h 05')
    expect(onlineSince('nonsense')).toBeNull()
  })
})

describe('error messages seen by members (ALERTES-3)', () => {
  it('uses the words of the email subject for a title, and the sentence alone without one', () => {
    for (const kind of INCIDENT_KINDS) {
      const title = { kind: 'film' as const, mediaId: 'm', episodeId: null, seriesId: null, label: 'Dune' }
      expect(incidentText({ kind, titleLabel: 'Dune' })).toBe(incidentSubject(kind, title))
    }
    expect(incidentText({ kind: 'page', titleLabel: null })).toBe('Une page ne s’affiche pas')
  })

  it('says how many times, how many members and when the last one happened, in Toronto', () => {
    // 19:32 UTC is 14:32 in Toronto in December
    expect(incidentDetails({ count: 3, members: 2, lastAt: '2026-12-16T19:32:10.123456+00:00' }))
      .toBe('3 fois, 2 membres, la dernière le 16 décembre 2026 à 14 h 32 (heure de Toronto)')
    expect(incidentDetails({ count: 1, members: 1, lastAt: '2026-12-16T19:32:00Z' }))
      .toBe('1 fois, 1 membre, le 16 décembre 2026 à 14 h 32 (heure de Toronto)')
    expect(incidentDetails({ count: 1200, members: 0, lastAt: 'nonsense' }))
      .toBe(`1${NNBSP}200 fois, aucun membre identifié`)
    expect(incidentDetails({ count: 3, members: 2, lastAt: '2026-12-16T19:32:00Z' }, false))
      .toBe('au moins 3 fois, au moins 2 membres, la dernière le 16 décembre 2026 à 14 h 32 (heure de Toronto)')
  })

  it('links to the sheet of the title when it is still in the catalogue', () => {
    expect(incidentSheetLink({ sheet: { kind: 'film', id: 'abc' } })).toEqual({ label: 'Voir la fiche', href: '/films?fiche=abc' })
    expect(incidentSheetLink({ sheet: { kind: 'series', id: 'xyz' } })).toEqual({ label: 'Voir la fiche', href: '/series?fiche=xyz' })
    expect(incidentSheetLink({ sheet: null })).toBeNull()
  })
})
