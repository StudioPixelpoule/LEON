/**
 * The two emails of ALERTES-1: an incident, a new version. And the
 * addresses they go to.
 */

import { describe, it, expect } from 'vitest'
import { buildIncidentEmail, incidentSheetUrl } from '@/lib/incidents/incident-email'
import { buildReleaseEmail, MAX_LISTED_PULL_REQUESTS } from '@/lib/incidents/release-email'
import { renderNotice } from '@/lib/incidents/notice-layout'
import { adminAddresses } from '@/lib/incidents/admins'
import { INCIDENT_KINDS, INCIDENT_SENTENCES, cleanDetail } from '@/lib/incidents/kinds'
import { torontoDateTime } from '@/lib/incidents/toronto'
import { MAX_HTML_BYTES } from '@/lib/email/send'
import { DUNE, KAAMELOTT_S1E3 } from './fake-store'

// 19:32 UTC on 16 December is 14:32 in Toronto (winter, UTC-5)
const AT = new Date('2026-12-16T19:32:00Z')

describe('the incident email', () => {
  const base = {
    kind: 'playback_start' as const,
    source: 'browser' as const,
    title: DUNE,
    personName: 'Marie',
    hasPerson: true,
    occurredAt: AT,
    countToday: 1,
    detail: 'manifestLoadError 404',
  }

  it('says who, which title, which problem in words, and when in Toronto', () => {
    const email = buildIncidentEmail(base)
    expect(email.subject).toBe('Dune : la lecture ne démarre pas')
    expect(email.text).toContain('Marie a vu un message d’erreur pour « Dune », à 14 h 32 (heure de Toronto).')
    expect(email.text).toContain('Qui : Marie')
    expect(email.text).toContain('Titre : Dune')
    expect(email.text).toContain('Problème : La lecture ne démarre pas')
    expect(email.text).toContain('Heure : 14 h 32, 16 décembre 2026 (Toronto)')
    expect(email.text).toContain('Origine : Le navigateur du membre')
    expect(email.text).toContain('Détail technique : manifestLoadError 404')
    expect(email.html).toContain('LA LECTURE NE DÉMARRE PAS')
    expect(email.html).toContain('manifestLoadError 404')
    expect(email.html).not.toContain('playback_start')
    expect(email.text).not.toContain('playback_start')
  })

  it('links to the film sheet, or to the series sheet for an episode', () => {
    expect(buildIncidentEmail(base).text).toContain(`Voir la fiche : https://leon.direct/films?fiche=${DUNE.mediaId}`)
    const episode = buildIncidentEmail({ ...base, title: KAAMELOTT_S1E3 })
    expect(episode.subject).toBe('Kaamelott (S1E3) : la lecture ne démarre pas')
    expect(episode.text).toContain(`https://leon.direct/series?fiche=${KAAMELOTT_S1E3.seriesId}`)
    expect(incidentSheetUrl(null)).toBeNull()
  })

  it('links to the list of the admin dashboard, where « Réglé » is', () => {
    const email = buildIncidentEmail(base)
    expect(email.text).toContain('Voir dans l’admin : https://leon.direct/admin#incidents')
    expect(email.html).toContain('href="https://leon.direct/admin#incidents"')
    expect(email.html).toContain('Voir dans l’admin')
    // Without a title too, under « Ouvrir LEON »
    expect(buildIncidentEmail({ ...base, kind: 'page', title: null }).text).toContain('Voir dans l’admin : https://leon.direct/admin#incidents')
  })

  it('says how many times today only when there were repetitions', () => {
    expect(buildIncidentEmail(base).text).not.toContain('fois aujourd’hui')
    const repeated = buildIncidentEmail({ ...base, countToday: 4 })
    expect(repeated.text).toContain('C’est arrivé 4 fois aujourd’hui pour ce titre et ce problème.')
    expect(repeated.text).toContain('Aujourd’hui : 4 fois')
  })

  it('tells a refusal of the server from a message seen in the browser', () => {
    const email = buildIncidentEmail({ ...base, source: 'server', kind: 'segment_missing', detail: '/api/hls, morceau : 404 « Segment introuvable »' })
    expect(email.text).toContain('LEON a refusé une demande de lecture de Marie pour « Dune », à 14 h 32 (heure de Toronto).')
    expect(email.text).toContain('Origine : Le serveur de LEON')
    expect(email.subject).toBe('Dune : un morceau de la vidéo est introuvable')
  })

  it('works without a title or a name, and opens LEON then', () => {
    const email = buildIncidentEmail({ ...base, kind: 'page', title: null, personName: null })
    expect(email.subject).toBe('LEON : une page ne s’affiche pas')
    expect(email.text).toContain('Qui : Un membre sans nom')
    expect(email.text).toContain('Titre : Aucun titre en particulier')
    expect(email.text).toContain('Ouvrir LEON : https://leon.direct')
  })

  it('escapes everything that comes from a title, a name or a detail', () => {
    const email = buildIncidentEmail({
      ...base,
      title: { ...DUNE, label: '<b>Dune</b>' },
      personName: '<script>x</script>',
      detail: '<img src=x onerror=alert(1)>',
    })
    expect(email.html).not.toContain('<script>')
    expect(email.html).not.toContain('<img src=x')
    expect(email.html).toContain('&lt;script&gt;')
    expect(Buffer.byteLength(email.html)).toBeLessThan(MAX_HTML_BYTES)
  })

  it('has a sentence for every kind of the closed list', () => {
    for (const kind of INCIDENT_KINDS) expect(INCIDENT_SENTENCES[kind]).toMatch(/^[A-Z]/)
  })
})

describe('the « LEON est à jour » email', () => {
  it('gives the version, the time in Toronto and the pull requests merged since the version before', () => {
    const email = buildReleaseEmail({
      version: '9a05a8d',
      previousVersion: 'f162b38',
      startedAt: AT,
      pullRequests: [
        { number: 102, title: 'chore: drop unused DB objects' },
        { number: 103, title: 'ci: email an alert when leon.direct stops answering' },
      ],
    })
    expect(email.subject).toBe('LEON est à jour (9a05a8d)')
    expect(email.text).toContain('La version 9a05a8d est en service depuis le 16 décembre 2026 à 14 h 32 (heure de Toronto).')
    expect(email.text).toContain('Ce qui a changé depuis la version f162b38')
    expect(email.text).toContain('- #103 ci: email an alert when leon.direct stops answering : https://github.com/StudioPixelpoule/LEON/pull/103')
    expect(email.html).toContain('href="https://github.com/StudioPixelpoule/LEON/pull/102"')
    expect(email.html).toContain('LEON EST À JOUR')
  })

  it('carries the version alone when GitHub could not be read', () => {
    const email = buildReleaseEmail({ version: '9a05a8d', previousVersion: 'f162b38', startedAt: AT, pullRequests: null })
    expect(email.text).toContain('La liste des changements n’a pas pu être lue sur GitHub')
    expect(email.text).not.toContain('github.com')
  })

  it('says so when no pull request was merged, and cuts a long list', () => {
    expect(buildReleaseEmail({ version: '9a05a8d', previousVersion: 'f162b38', startedAt: AT, pullRequests: [] }).text)
      .toContain('Aucune pull request fusionnée entre les deux versions.')
    const many = Array.from({ length: MAX_LISTED_PULL_REQUESTS + 4 }, (_, index) => ({ number: index + 1, title: `PR ${index + 1}` }))
    const long = buildReleaseEmail({ version: '9a05a8d', previousVersion: 'f162b38', startedAt: AT, pullRequests: many })
    expect(long.text).toContain('Et 4 autres, sur GitHub : https://github.com/StudioPixelpoule/LEON/compare/f162b38...9a05a8d')
  })
})

describe('the notice layout', () => {
  it('never lets a button leave leon.direct', () => {
    const notice = renderNotice({
      title: 'Essai',
      preheader: 'Essai',
      paragraphs: ['Essai'],
      facts: [],
      button: { label: 'Piège', href: 'https://example.com/' },
      reason: 'Essai',
    })
    expect(notice.html).not.toContain('example.com')
    expect(notice.text).toContain('Ouvrir LEON : https://leon.direct')
  })

  it('leaves out a second link that would leave leon.direct', () => {
    const notice = renderNotice({
      title: 'Essai',
      preheader: 'Essai',
      paragraphs: ['Essai'],
      facts: [],
      button: { label: 'Ouvrir LEON', href: 'https://leon.direct' },
      secondary: { label: 'Piège', href: 'https://example.com/admin' },
      reason: 'Essai',
    })
    expect(notice.html).not.toContain('example.com')
    expect(notice.text).not.toContain('Piège')
  })
})

describe('helpers', () => {
  it('reads every valid address of ADMIN_EMAILS, once each', () => {
    expect(adminAddresses({ ADMIN_EMAILS: ' Lionel@Example.test, ,pas-une-adresse,lionel@example.test,b@example.test' }))
      .toEqual(['lionel@example.test', 'b@example.test'])
    expect(adminAddresses({})).toEqual([])
  })

  it('cleans and cuts a detail', () => {
    expect(cleanDetail('  a\n\tb  ')).toBe('a b')
    expect(cleanDetail('')).toBeNull()
    expect(cleanDetail(42)).toBeNull()
    expect(cleanDetail('x'.repeat(500))).toHaveLength(300)
  })

  it('writes Toronto time in summer too', () => {
    // 16:05 UTC on 1 July is 12:05 in Toronto (UTC-4)
    expect(torontoDateTime(new Date('2026-07-01T16:05:00Z'))).toBe('le 1 juillet 2026 à 12 h 05')
  })
})
