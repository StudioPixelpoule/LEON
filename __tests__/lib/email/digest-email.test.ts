/**
 * The Friday digest as an email (COURRIELS-2a): subject, preheader, sections,
 * links to the sheets, plain text, weight, and the optional word from Lionel.
 */

import { describe, it, expect } from 'vitest'
import { buildDigestEmail, digestPreheader, digestSubject } from '@/lib/email/digest-email'
import type { DigestEntry, Discovery } from '@/lib/email/digest'
import { MAX_HTML_BYTES } from '@/lib/email/send'
import { MAX_DIGEST_POSTERS } from '@/lib/email/template'

const TOKEN = 'c'.repeat(64)
const ADDED = new Date('2026-12-09T12:00:00Z')

function filmEntry(id: string, title = `Film ${id}`): DigestEntry {
  return { kind: 'film', id, title, year: 2024, posterUrl: `https://image.tmdb.org/t/p/w500/${id}.jpg`, addedAt: ADDED }
}

const NEW_SERIES: DigestEntry = {
  kind: 'series', id: 'paolo', title: 'Paolo', year: 2026, posterUrl: 'https://image.tmdb.org/t/p/w500/paolo.jpg', addedAt: ADDED,
}
const EPISODES: DigestEntry = {
  kind: 'episodes', id: 'ovnis', title: 'OVNI(s)', year: 2021, posterUrl: 'https://image.tmdb.org/t/p/w500/ovnis.jpg',
  addedAt: ADDED, seasons: [1, 2], episodeCount: 12,
}
const DISCOVERIES: Discovery[] = [
  { kind: 'film', id: 'alien', title: 'Alien', year: 1979, posterUrl: 'https://image.tmdb.org/t/p/w500/alien.jpg', rating: 8.2 },
  { kind: 'series', id: 'dark', title: 'Dark', year: 2017, posterUrl: 'https://image.tmdb.org/t/p/w500/dark.jpg', rating: 8.4 },
  { kind: 'film', id: 'heat', title: 'Heat', year: 1995, posterUrl: 'https://image.tmdb.org/t/p/w500/heat.jpg', rating: 7.9 },
]

function hrefs(html: string): string[] {
  return Array.from(html.matchAll(/href="([^"]+)"/g), (match) => match[1].replace(/&amp;/g, '&'))
}

function build(newArrivals: DigestEntry[] = [filmEntry('toy', 'Toy Story 5'), NEW_SERIES, EPISODES], note: string | null = null) {
  return buildDigestEmail({ newArrivals, discoveries: DISCOVERIES, note, unsubscribeToken: TOKEN })
}

describe('digest subject and preheader', () => {
  it('counts the new titles, with « tu » nowhere needed', () => {
    expect(digestSubject(5)).toBe('Cette semaine sur LEON : 5 nouveautés')
    expect(digestSubject(1)).toBe('Cette semaine sur LEON : 1 nouveauté')
  })

  it('names the latest titles, then counts the others', () => {
    const three = [filmEntry('a', 'Toy Story 5'), NEW_SERIES, EPISODES]
    expect(digestPreheader(three)).toBe('Toy Story 5, Paolo et 1 autre, à voir dès maintenant sur LEON.')
    expect(digestPreheader(three.slice(0, 2))).toBe('Toy Story 5 et Paolo, à voir dès maintenant sur LEON.')
    expect(digestPreheader(three.slice(0, 1))).toBe('Toy Story 5, à voir dès maintenant sur LEON.')
    expect(digestPreheader([...three, filmEntry('b')])).toContain('et 2 autres')
  })
})

describe('digest email', () => {
  it('has « Cette semaine sur LEON », then « À découvrir », in order', () => {
    const { html, subject, preheader } = build()
    expect(subject).toBe('Cette semaine sur LEON : 3 nouveautés')
    expect(html).toContain(preheader)

    const order = ['CETTE SEMAINE SUR LEON', '3 nouveautés sont arrivées depuis vendredi dernier.', 'Toy Story 5', 'Paolo', 'OVNI(s)', 'À DÉCOUVRIR', 'Alien', 'Dark', 'Heat', 'Voir sur LEON']
    // Measured from the title: the hidden preheader names titles before it
    const body = html.slice(html.indexOf('<h1'))
    const positions = order.map((text) => body.indexOf(text))
    positions.forEach((position) => expect(position).toBeGreaterThan(-1))
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
  })

  it('says what is new about a series under its title', () => {
    const { html } = build()
    expect(html).toContain('Saisons 1 et 2 : 12 nouveaux épisodes')
    expect(html).toContain('Nouvelle série')
    expect(html).toContain('2021')
  })

  it('leads every poster and title to its sheet, and only to leon.direct', () => {
    const { html } = build()
    const links = hrefs(html)
    for (const link of links) expect(link.startsWith('https://leon.direct')).toBe(true)

    expect(links.filter((link) => link === 'https://leon.direct/films?fiche=toy')).toHaveLength(2)
    expect(links.filter((link) => link === 'https://leon.direct/series?fiche=paolo')).toHaveLength(2)
    expect(links.filter((link) => link === 'https://leon.direct/series?fiche=ovnis')).toHaveLength(2)
    expect(links.filter((link) => link === 'https://leon.direct/series?fiche=dark')).toHaveLength(2)
    expect(links.filter((link) => link === 'https://leon.direct/films?fiche=alien')).toHaveLength(2)
  })

  it('asks TMDB for posters at the email size', () => {
    const { html } = build()
    const sources = Array.from(html.matchAll(/<img[^>]+src="([^"]+)"/g), (match) => match[1])
    expect(sources).toHaveLength(6)
    for (const source of sources) expect(source).toMatch(/^https:\/\/image\.tmdb\.org\/t\/p\/w342\//)
  })

  it('keeps the place of a title without poster', () => {
    const { html, text } = build([{ ...filmEntry('bare', 'Sans affiche'), posterUrl: null }])
    expect(html).toContain('Sans affiche')
    expect(hrefs(html)).toContain('https://leon.direct/films?fiche=bare')
    expect(text).toContain('Sans affiche (2024)\nhttps://leon.direct/films?fiche=bare')
  })

  it('carries the unsubscribe link and one-click headers', () => {
    const { html, headers } = build()
    expect(html).toContain(`https://leon.direct/desabonnement?jeton=${TOKEN}`)
    expect(headers['List-Unsubscribe']).toBe(`<https://leon.direct/api/email/unsubscribe?jeton=${TOKEN}>`)
    expect(headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  })

  it('has a faithful plain-text version', () => {
    const { text } = build()
    expect(text).toContain('Cette semaine sur LEON')
    expect(text).toContain('Toy Story 5 (2024)\nhttps://leon.direct/films?fiche=toy')
    expect(text).toContain('OVNI(s) (2021)\nSaisons 1 et 2 : 12 nouveaux épisodes\nhttps://leon.direct/series?fiche=ovnis')
    expect(text).toContain('À découvrir')
    expect(text).toContain('Trois titres du catalogue à voir ou à revoir, parmi les mieux notés.')
    expect(text).toContain('Dark (2017)\nSérie\nhttps://leon.direct/series?fiche=dark')
    expect(text).toContain(`Se désabonner du résumé du vendredi : https://leon.direct/desabonnement?jeton=${TOKEN}`)
    expect(text).not.toMatch(/<[a-z]/i)
  })

  it('shows no word from Lionel for now, and an escaped one when given', () => {
    expect(build().html).not.toContain('— Lionel')

    const { html, text } = build(undefined, 'Bonne semaine <b>à tous</b> & à toutes !\nÀ vendredi.')
    expect(html).toContain('Bonne semaine &lt;b&gt;à tous&lt;/b&gt; &amp; à toutes !<br>À vendredi.')
    expect(html).toContain('— Lionel')
    expect(html).not.toContain('<b>à tous</b>')
    expect(text).toContain('Bonne semaine <b>à tous</b> & à toutes !\nÀ vendredi.\n— Lionel')
    // The word comes before the posters
    expect(html.indexOf('Bonne semaine')).toBeLessThan(html.indexOf('Toy Story 5</a>'))
  })

  it('leaves « À découvrir » out when there is nothing to suggest', () => {
    const { html } = buildDigestEmail({ newArrivals: [filmEntry('a')], discoveries: [], unsubscribeToken: TOKEN })
    expect(html).not.toContain('DÉCOUVRIR')
  })

  it('stays under 100 KB on a very busy week, and says how many titles it could not show', () => {
    const busy = Array.from({ length: MAX_DIGEST_POSTERS + 4 }, (_, i) => filmEntry(`f${i}`, `Un titre de film vraiment très long, numéro ${i}`))
    const { html, text, subject } = build(busy, 'Un mot assez long. '.repeat(60))

    expect(subject).toBe(`Cette semaine sur LEON : ${MAX_DIGEST_POSTERS + 4} nouveautés`)
    expect(html.match(/<img /g)).toHaveLength(MAX_DIGEST_POSTERS + DISCOVERIES.length)
    expect(html).toContain('Et 4 autres nouveautés t’attendent sur LEON.')
    expect(text).toContain('Et 4 autres nouveautés t’attendent sur LEON.')
    expect(Buffer.byteLength(html, 'utf8')).toBeLessThan(MAX_HTML_BYTES)
  })

  it('is never built without new titles', () => {
    expect(() => buildDigestEmail({ newArrivals: [], discoveries: DISCOVERIES, unsubscribeToken: TOKEN })).toThrow()
  })
})
