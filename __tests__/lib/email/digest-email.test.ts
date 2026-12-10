/**
 * The Friday digest as an email, in its warm layout (COURRIELS-2c): order of
 * the blocks, the film of the week, the greeting, singular and plural, links
 * to the sheets, pictures at the email's size, plain text, weight.
 */

import { describe, it, expect } from 'vitest'
import {
  buildDigestEmail,
  cutText,
  digestDate,
  digestIntro,
  digestPreheader,
  digestSubject,
  discoveryIntro,
  overflowFootnote,
  summaryParts,
  type DigestEmailInput,
} from '@/lib/email/digest-email'
import type { DigestEntry, Discovery } from '@/lib/email/digest'
import { MAX_HTML_BYTES } from '@/lib/email/send'
import { MAX_DIGEST_POSTERS } from '@/lib/email/template'

const TOKEN = 'c'.repeat(64)
const ADDED = new Date('2026-12-09T12:00:00Z')
const FRIDAY = new Date('2026-12-11T22:00:00Z')

const OVERVIEW = 'Dans les montagnes du sud du Maroc, un père cherche sa fille disparue lors d’une rave. '
  + 'Avec son jeune fils, il suit un groupe de fêtards vers une dernière fête au cœur du désert, '
  + 'là où plus rien ne ressemble au monde qu’ils ont laissé derrière eux, ni la musique, ni la peur.'

function filmEntry(id: string, title = `Film ${id}`, values: Partial<DigestEntry> = {}): DigestEntry {
  return {
    kind: 'film',
    id,
    title,
    year: 2024,
    posterUrl: `https://image.tmdb.org/t/p/w500/${id}.jpg`,
    addedAt: ADDED,
    ...values,
  } as DigestEntry
}

const SIRAT = filmEntry('sirat', 'Sirāt', {
  year: 2025,
  rating: 7.4,
  runtime: '1h 55min',
  genres: ['Drame'],
  overview: OVERVIEW,
  backdropUrl: 'https://image.tmdb.org/t/p/original/sirat-wide.jpg',
})
const TOY = filmEntry('toy', 'Toy Story 5', { rating: 8.2 })
const NEW_SERIES: DigestEntry = {
  kind: 'series', id: 'paolo', title: 'Paolo', year: 2026, posterUrl: 'https://image.tmdb.org/t/p/w500/paolo.jpg', addedAt: ADDED,
}
const EPISODES: DigestEntry = {
  kind: 'episodes', id: 'ovnis', title: 'OVNI(s)', year: 2021, posterUrl: 'https://image.tmdb.org/t/p/w500/ovnis.jpg',
  addedAt: ADDED, seasons: [1, 2], episodeCount: 12,
}
const DISCOVERIES: Discovery[] = [
  { kind: 'film', id: 'alien', title: 'Alien', year: 1979, posterUrl: 'https://image.tmdb.org/t/p/w500/alien.jpg', rating: 8.2, genres: ['Horreur', 'Science-Fiction'], backdropUrl: 'https://image.tmdb.org/t/p/original/alien-wide.jpg' },
  { kind: 'series', id: 'dark', title: 'Dark', year: 2017, posterUrl: 'https://image.tmdb.org/t/p/w500/dark.jpg', rating: 8.4, genres: ['Drame'], backdropUrl: 'https://image.tmdb.org/t/p/original/dark-wide.jpg' },
  { kind: 'film', id: 'heat', title: 'Heat', year: 1995, posterUrl: 'https://image.tmdb.org/t/p/w500/heat.jpg', rating: 7.9, genres: ['Crime'], backdropUrl: null },
]

function hrefs(html: string): string[] {
  return Array.from(html.matchAll(/href="([^"]+)"/g), (match) => match[1].replace(/&amp;/g, '&'))
}

function build(values: Partial<DigestEmailInput> = {}) {
  return buildDigestEmail({
    newArrivals: [TOY, SIRAT, NEW_SERIES, EPISODES],
    discoveries: DISCOVERIES,
    sendAt: FRIDAY,
    displayName: 'Marie',
    unsubscribeToken: TOKEN,
    ...values,
  })
}

/** The visible body, after the hidden preheader. */
function body(html: string): string {
  const preheaderEnd = html.indexOf('</div>', html.indexOf('<body'))
  return html.slice(preheaderEnd)
}

function inOrder(text: string, parts: string[]): void {
  const positions = parts.map((part) => text.indexOf(part))
  positions.forEach((position, index) => expect(position, parts[index]).toBeGreaterThan(-1))
  expect([...positions].sort((a, b) => a - b)).toEqual(positions)
}

describe('words of the digest', () => {
  it('agrees in number: one new title, or many', () => {
    expect(digestIntro(13, true)).toBe('13 nouveautés sont arrivées cette semaine. De quoi remplir ton week-end : voici notre coup de cœur pour commencer.')
    expect(digestIntro(13, false)).toBe('13 nouveautés sont arrivées cette semaine. De quoi remplir ton week-end : les voici.')
    expect(digestIntro(1, true)).toMatch(/^Une nouveauté est arrivée cette semaine\./)
    expect(digestIntro(1, false)).toBe('Une nouveauté est arrivée cette semaine. La voici, pour bien commencer ton week-end.')

    expect(discoveryIntro(3)).toBe('Trois pépites du catalogue que tu n’as peut-être pas encore vues.')
    expect(discoveryIntro(1)).toBe('Une pépite du catalogue que tu n’as peut-être pas encore vue.')

    expect(overflowFootnote(4)).toBe('Et 4 autres nouveautés t’attendent sur LEON.')
    expect(overflowFootnote(1)).toBe('Et une autre nouveauté t’attend sur LEON.')
    expect(overflowFootnote(0)).toBeNull()
  })

  it('names the film of the week in the subject', () => {
    expect(digestSubject(13, 'Sirāt')).toBe('Cette semaine sur LEON : 13 nouveautés, dont Sirāt')
    expect(digestSubject(13)).toBe('Cette semaine sur LEON : 13 nouveautés')
    expect(digestSubject(1, 'Sirāt', 'Sirāt')).toBe('Cette semaine sur LEON : Sirāt')
    expect(digestSubject(1, null, 'Paolo')).toBe('Cette semaine sur LEON : Paolo')
  })

  it('puts the film of the week first in the preheader', () => {
    expect(digestPreheader([TOY, SIRAT, NEW_SERIES, EPISODES], SIRAT))
      .toBe('Le film de la semaine : Sirāt. Et aussi Toy Story 5, Paolo et 1 autre.')
    expect(digestPreheader([SIRAT], SIRAT)).toBe('Le film de la semaine : Sirāt.')
    expect(digestPreheader([TOY, NEW_SERIES])).toBe('Toy Story 5 et Paolo, à voir dès maintenant sur LEON.')
  })

  it('dates the email with its Friday, in Toronto time', () => {
    expect(digestDate(FRIDAY)).toBe('Vendredi 11 décembre')
    // 23:30 in Toronto on Friday is already Saturday in UTC
    expect(digestDate(new Date('2026-12-12T04:30:00Z'))).toBe('Vendredi 11 décembre')
  })

  it('cuts the summary cleanly, about three lines, its first sentence apart', () => {
    const { lead, rest } = summaryParts(OVERVIEW)
    expect(lead).toBe('Dans les montagnes du sud du Maroc, un père cherche sa fille disparue lors d’une rave.')
    expect(rest.endsWith('…')).toBe(true)
    expect(`${lead} ${rest}`.length).toBeLessThanOrEqual(221)
    // Cut after a whole word, never inside one
    expect(OVERVIEW.includes(`${rest.slice(0, -1)} `)).toBe(true)

    expect(summaryParts('Court résumé, une seule phrase')).toEqual({ lead: '', rest: 'Court résumé, une seule phrase' })
    expect(summaryParts(null)).toEqual({ lead: '', rest: '' })
    expect(cutText('Une phrase assez longue pour tenir. Puis une autre qui déborde largement de la limite.', 50))
      .toBe('Une phrase assez longue pour tenir.')
  })
})

describe('warm digest email', () => {
  it('lays the blocks out in the validated order', () => {
    const { html } = build({ note: 'Bonne semaine à tous !' })
    inOrder(body(html), [
      '>LEON<',
      'Vendredi 11 décembre',
      'Salut Marie,',
      '4 nouveautés sont arrivées cette semaine.',
      'LE FILM DE LA SEMAINE',
      'SIRĀT',
      '2025 · 1h 55min · ★ 7,4/10',
      'Dans les montagnes du sud du Maroc',
      'Regarder sur LEON',
      'LE MOT DE LIONEL',
      'Bonne semaine à tous !',
      'AUSSI ARRIVÉS CETTE SEMAINE',
      'Toy Story 5',
      'Paolo',
      'OVNI(s)',
      'À DÉCOUVRIR',
      'Trois pépites du catalogue',
      'Alien',
      'Horreur · 1979 · ★ 8,2',
      'Dark',
      'Série · 2017 · ★ 8,4',
      'Heat',
      'Bon visionnage, et à vendredi prochain.',
      'Tu reçois ce résumé',
      'Se désabonner du résumé du vendredi',
    ])
  })

  it('puts forward the best rated new title with a wide picture by default', () => {
    // Toy Story 5 is better rated but has no wide picture
    const { html, subject } = build()
    expect(subject).toBe('Cette semaine sur LEON : 4 nouveautés, dont Sirāt')
    expect(html).toContain('background="https://image.tmdb.org/t/p/w1280/sirat-wide.jpg"')
    expect(html).toContain('<v:fill type="frame" src="https://image.tmdb.org/t/p/w1280/sirat-wide.jpg"')
    // Not shown twice: absent from the grid
    expect(html).not.toContain('Affiche de Sirāt')
  })

  it('puts forward Lionel’s choice when he made one', () => {
    const wideToy = { ...TOY, backdropUrl: 'https://image.tmdb.org/t/p/original/toy-wide.jpg', rating: 6 }
    const { html, subject } = build({ newArrivals: [wideToy, SIRAT, NEW_SERIES], featured: 'film:toy' })
    expect(subject).toBe('Cette semaine sur LEON : 3 nouveautés, dont Toy Story 5')
    expect(html).toContain('TOY STORY 5')
    expect(html).toContain('Affiche de Sirāt')
    // A choice that cannot be shown (no wide picture) gives way to LEON's
    expect(build({ featured: 'film:toy' }).subject).toContain('dont Sirāt')
  })

  it('shows the grid alone when no new title has a wide picture', () => {
    const { html, subject, text } = build({ newArrivals: [TOY, NEW_SERIES, EPISODES] })
    expect(subject).toBe('Cette semaine sur LEON : 3 nouveautés')
    expect(html).not.toContain('LE FILM DE LA SEMAINE')
    expect(html).not.toContain('Regarder sur LEON')
    expect(html).toContain('ARRIVÉS CETTE SEMAINE')
    expect(html).not.toContain('AUSSI ARRIVÉS')
    expect(html).toContain('De quoi remplir ton week-end : les voici.')
    expect(text).not.toContain('LE FILM DE LA SEMAINE')
  })

  it('greets by first name only when the display name looks like one', () => {
    expect(build({ displayName: 'marie dupont' }).html).toContain('Salut Marie,')
    expect(build({ displayName: 'lv@pixelpoule.com' }).html).toContain('>Salut,<')
    expect(build({ displayName: null }).text).toContain('\nSalut,\n')
  })

  it('says what is new under each poster: the year of a film, the episodes of a series', () => {
    const { html } = build()
    expect(html).toContain('Saisons 1 et 2 : 12 nouveaux épisodes')
    expect(html).toContain('Nouvelle série')
    expect(html).toContain('>2024<')
    // A series shows what is new, not its year
    expect(html).not.toContain('>2026<')
  })

  it('leads every picture and title to its sheet, and only to leon.direct', () => {
    const links = hrefs(build().html)
    for (const link of links) expect(link.startsWith('https://leon.direct')).toBe(true)

    // Film of the week: picture, title and button (and the button's Outlook version)
    expect(links.filter((link) => link === 'https://leon.direct/films?fiche=sirat')).toHaveLength(4)
    // Posters: picture and title
    expect(links.filter((link) => link === 'https://leon.direct/films?fiche=toy')).toHaveLength(2)
    expect(links.filter((link) => link === 'https://leon.direct/series?fiche=paolo')).toHaveLength(2)
    expect(links.filter((link) => link === 'https://leon.direct/series?fiche=ovnis')).toHaveLength(2)
    // À découvrir: picture (or its dark frame) and title
    expect(links.filter((link) => link === 'https://leon.direct/films?fiche=alien')).toHaveLength(2)
    expect(links.filter((link) => link === 'https://leon.direct/series?fiche=dark')).toHaveLength(2)
    expect(links.filter((link) => link === 'https://leon.direct/films?fiche=heat')).toHaveLength(2)
  })

  it('asks TMDB for each picture at the email’s size, with its text and sizes', () => {
    const { html } = build()
    const images = Array.from(html.matchAll(/<img [^>]+>/g), (match) => match[0])
    // Three posters and two « À découvrir » pictures (Heat has none: dark frame)
    expect(images).toHaveLength(5)
    for (const image of images) {
      expect(image).toMatch(/ src="https:\/\/image\.tmdb\.org\/t\/p\/(w342|w300)\//)
      expect(image).toMatch(/ alt="[^"]+"/)
      expect(image).toMatch(/ width="\d+" height="\d+"/)
    }
    expect(html).toContain('src="https://image.tmdb.org/t/p/w300/alien-wide.jpg" width="120" height="68" alt="Image de Alien (1979)"')
    // The film of the week's picture names it for screen readers
    expect(html).toContain('aria-label="Image de Sirāt (2025)"')
  })

  it('has an Outlook version of the button and a dark cell under every dark area', () => {
    const { html } = build()
    expect(html).toContain('<v:roundrect')
    expect(html).toMatch(/<td class="feature" background="[^"]+" bgcolor="#08090a"/)
    expect(html).toContain('bgcolor="#ec4624"')
  })

  it('carries the unsubscribe link and one-click headers', () => {
    const { html, headers } = build()
    expect(html).toContain(`https://leon.direct/desabonnement?jeton=${TOKEN}`)
    expect(headers['List-Unsubscribe']).toBe(`<https://leon.direct/api/email/unsubscribe?jeton=${TOKEN}>`)
    expect(headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  })

  it('escapes Lionel’s word and keeps its line breaks', () => {
    expect(build().html).not.toContain('LE MOT DE LIONEL')
    const { html, text } = build({ note: 'Bonne semaine <b>à tous</b> & à toutes !\nÀ vendredi.' })
    expect(html).toContain('Bonne semaine &lt;b&gt;à tous&lt;/b&gt; &amp; à toutes !<br>À vendredi.')
    expect(html).not.toContain('<b>à tous</b>')
    expect(text).toContain('LE MOT DE LIONEL\n\nBonne semaine <b>à tous</b> & à toutes !\nÀ vendredi.')
  })

  it('has a plain-text version in the same order, with every link', () => {
    const { text } = build({ note: 'Un mot.' })
    inOrder(text, [
      'LEON · Vendredi 11 décembre',
      'Salut Marie,',
      '4 nouveautés sont arrivées cette semaine.',
      'LE FILM DE LA SEMAINE\n\nSirāt\n2025 · 1h 55min · ★ 7,4/10\n\nDans les montagnes',
      'Regarder sur LEON : https://leon.direct/films?fiche=sirat',
      'LE MOT DE LIONEL\n\nUn mot.',
      'AUSSI ARRIVÉS CETTE SEMAINE',
      'Toy Story 5\n2024\nhttps://leon.direct/films?fiche=toy',
      'Paolo\nNouvelle série\nhttps://leon.direct/series?fiche=paolo',
      'OVNI(s)\nSaisons 1 et 2 : 12 nouveaux épisodes\nhttps://leon.direct/series?fiche=ovnis',
      'À DÉCOUVRIR\n\nTrois pépites du catalogue que tu n’as peut-être pas encore vues.',
      'Alien\nHorreur · 1979 · ★ 8,2\nhttps://leon.direct/films?fiche=alien',
      'Dark\nSérie · 2017 · ★ 8,4\nhttps://leon.direct/series?fiche=dark',
      'Bon visionnage, et à vendredi prochain.',
      `Se désabonner du résumé du vendredi : https://leon.direct/desabonnement?jeton=${TOKEN}`,
      'LEON · https://leon.direct',
    ])
    expect(text).not.toMatch(/<[a-z]/i)
  })

  it('leaves « À découvrir » out when there is nothing to suggest', () => {
    const { html } = build({ discoveries: [] })
    expect(html).not.toContain('DÉCOUVRIR')
  })

  it('stays under 100 KB on a very busy week, and says how many titles it could not show', () => {
    const busy = Array.from({ length: MAX_DIGEST_POSTERS + 5 }, (_, i) => filmEntry(
      `f${i}`,
      `Un titre de film vraiment très long, numéro ${i}`,
      { rating: 7, overview: OVERVIEW.repeat(3), backdropUrl: `https://image.tmdb.org/t/p/original/f${i}.jpg`, genres: ['Drame'] },
    ))
    const { html, text, subject } = build({ newArrivals: busy, note: 'Un mot assez long. '.repeat(26) })

    expect(subject).toBe(`Cette semaine sur LEON : ${MAX_DIGEST_POSTERS + 5} nouveautés, dont Un titre de film vraiment très long, numéro 0`)
    // One title forward, 24 posters, then the 4 others counted
    expect(html.match(/alt="Affiche de /g)).toHaveLength(MAX_DIGEST_POSTERS)
    expect(html).toContain('Et 4 autres nouveautés t’attendent sur LEON.')
    expect(text).toContain('Et 4 autres nouveautés t’attendent sur LEON.')
    expect(Buffer.byteLength(html, 'utf8')).toBeLessThan(MAX_HTML_BYTES)
  })

  it('is never built without new titles', () => {
    expect(() => build({ newArrivals: [] })).toThrow()
  })
})
