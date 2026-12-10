/**
 * The email « Ta demande est arrivée » (COURRIELS-3) and the matching of a
 * request with the catalogue: pure functions, nothing is read or sent.
 */

import { describe, it, expect } from 'vitest'
import {
  BUTTON_LABEL,
  arrivalSentence,
  buildRequestArrivedEmail,
  cleanTitle,
  requestArrivedPreheader,
  requestArrivedSubject,
  titleMeta,
  type ArrivedTitle,
  type RequestArrivedInput,
} from '@/lib/email/request-arrived-email'
import { matchRequest, normalizeTitle, type Candidates } from '@/lib/email/request-arrived-match'
import { MAX_HTML_BYTES } from '@/lib/email/send'

const FILM: ArrivedTitle = {
  kind: 'film',
  id: '0b9c7c1e-1111-4a5b-9c2d-aaaaaaaaaaaa',
  title: 'Dune : Deuxième partie',
  year: 2024,
  posterUrl: 'https://image.tmdb.org/t/p/w500/poster.jpg',
  backdropUrl: 'https://image.tmdb.org/t/p/original/wide.jpg',
  overview: 'Paul Atreides s’unit à Chani et aux Fremen pour mener la révolte contre ceux qui ont anéanti sa famille. Hanté par de sombres prémonitions, il se trouve confronté au plus grand des dilemmes : choisir entre l’amour de sa vie et le destin de l’univers. Il doit tout faire pour empêcher un terrible futur.',
  rating: 8.14,
  runtime: '2h 46min',
  seasons: null,
}

const SERIES: ArrivedTitle = {
  kind: 'series',
  id: '7f0e3c1e-2222-4a5b-9c2d-bbbbbbbbbbbb',
  title: 'Severance',
  year: 2022,
  posterUrl: 'https://image.tmdb.org/t/p/w500/sev.jpg',
  backdropUrl: null,
  overview: 'Mark dirige une équipe de bureau dont les souvenirs ont été séparés chirurgicalement entre travail et vie privée.',
  rating: 8.4,
  runtime: null,
  seasons: 2,
}

function input(extra: Partial<RequestArrivedInput> = {}): RequestArrivedInput {
  return {
    title: FILM,
    request: { title: 'Dune 2', year: 2024, mediaType: 'movie', posterUrl: 'https://image.tmdb.org/t/p/w500/request.jpg' },
    displayName: 'Marie',
    ...extra,
  }
}

/** Every href and src of the HTML. */
function addresses(html: string): string[] {
  return [...html.matchAll(/(?:href|src|background)="([^"]+)"/g)].map((match) => match[1].replace(/&amp;/g, '&'))
}

describe('words', () => {
  it('subject, sentence and preheader', () => {
    expect(requestArrivedSubject('Dune')).toBe('Ta demande est arrivée : Dune')
    expect(arrivalSentence('film')).toBe('Bonne nouvelle : le film que tu as demandé est arrivé sur LEON.')
    expect(arrivalSentence('series')).toBe('Bonne nouvelle : la série que tu as demandée est arrivée sur LEON.')
    expect(arrivalSentence('unknown')).toBe('Bonne nouvelle : le titre que tu as demandé est arrivé sur LEON.')
    expect(requestArrivedPreheader('Dune', 'film')).toBe('Dune t’attend sur LEON : il ne reste plus qu’à lancer la lecture.')
    expect(requestArrivedPreheader('Severance', 'series')).toContain('Severance t’attend sur LEON')
  })

  it('a title is put on one line and cut when very long', () => {
    expect(cleanTitle('Un\ntitre\t  sur  deux lignes')).toBe('Un titre sur deux lignes')
    expect(cleanTitle('   ')).toBe('Sans titre')
    const long = cleanTitle('mot '.repeat(80))
    expect(long.length).toBeLessThanOrEqual(121)
    expect(long.endsWith('…')).toBe(true)
    expect(requestArrivedSubject('Un\r\nsujet')).not.toMatch(/[\r\n]/)
  })

  it('meta: year, length or seasons, rating', () => {
    expect(titleMeta(FILM)).toBe('2024 · 2h 46min · ★ 8,1/10')
    expect(titleMeta(SERIES)).toBe('2022 · 2 saisons · ★ 8,4/10')
    expect(titleMeta({ ...SERIES, seasons: 1, rating: null, year: null })).toBe('1 saison')
  })
})

describe('the film email, with its wide picture', () => {
  const email = buildRequestArrivedEmail(input())

  it('says hello, the good news, the title in capitals, the meta, the summary and the button', () => {
    expect(email.subject).toBe('Ta demande est arrivée : Dune : Deuxième partie')
    expect(email.html).toContain('Salut Marie,')
    expect(email.html).toContain('Bonne nouvelle : le film que tu as demandé est arrivé sur LEON.')
    expect(email.html).toContain('DUNE : DEUXIÈME PARTIE')
    expect(email.html).toContain('2024 · 2h 46min · ★ 8,1/10')
    expect(email.html).toContain(BUTTON_LABEL)
    expect(email.html).toContain('Bon visionnage !')
    expect(email.html).toContain('Tu reçois ce courriel parce que tu as demandé ce titre sur LEON.')
    // The rust square of the logo and the rust triangle of the button
    expect(email.html).toContain('background-color:#ec4624')
    expect(email.html).toContain('border-left:10px solid #ec4624')
  })

  it('cuts the summary at about three lines', () => {
    expect(email.html).toContain('Paul Atreides s’unit à Chani')
    expect(email.html).not.toContain('empêcher un terrible futur')
  })

  it('leads to the sheet, links to leon.direct only, pictures from TMDB only', () => {
    const all = addresses(email.html)
    expect(all).toContain(`https://leon.direct/films?fiche=${FILM.id}`)
    expect(all).toContain('https://image.tmdb.org/t/p/w1280/wide.jpg')
    for (const address of all) {
      expect(address.startsWith('https://leon.direct') || address.startsWith('https://image.tmdb.org/')).toBe(true)
    }
    expect(email.html).toContain('aria-label="Image de Dune : Deuxième partie (2024)"')
  })

  it('has no unsubscribe link nor header', () => {
    expect(email.headers).toEqual({})
    expect(email.html).not.toMatch(/désabonn/i)
    expect(email.text).not.toMatch(/désabonn/i)
  })

  it('weighs less than 100 KB', () => {
    expect(Buffer.byteLength(email.html, 'utf8')).toBeLessThan(MAX_HTML_BYTES)
    expect(Buffer.byteLength(email.html, 'utf8')).toBeLessThan(30 * 1024)
  })

  it('has a faithful plain-text version', () => {
    expect(email.text).toBe([
      'LEON',
      '',
      'Salut Marie,',
      '',
      'Bonne nouvelle : le film que tu as demandé est arrivé sur LEON.',
      '',
      'TA DEMANDE',
      '',
      'Dune : Deuxième partie',
      '2024 · 2h 46min · ★ 8,1/10',
      '',
      email.text.split('\n')[11],
      '',
      `Regarder sur LEON : https://leon.direct/films?fiche=${FILM.id}`,
      '',
      'Bon visionnage !',
      '',
      '—',
      'Tu reçois ce courriel parce que tu as demandé ce titre sur LEON.',
      'LEON · https://leon.direct',
      '',
    ].join('\n'))
    expect(email.text.split('\n')[11]).toMatch(/^Paul Atreides s’unit à Chani/)
  })

  it('carries the preheader, hidden', () => {
    expect(email.html).toContain('display:none')
    expect(email.html).toContain(email.preheader)
  })
})

describe('without a wide picture: the poster', () => {
  it('a series shows its poster beside its title, with a text alternative', () => {
    const email = buildRequestArrivedEmail(input({ title: SERIES, request: { title: 'Severance', year: 2022, mediaType: 'tv', posterUrl: null } }))
    expect(email.html).toContain('la série que tu as demandée')
    expect(email.html).toContain('src="https://image.tmdb.org/t/p/w342/sev.jpg"')
    expect(email.html).toContain('alt="Affiche de Severance (2022)"')
    expect(email.html).toContain('width="160" height="240"')
    expect(email.html).toContain('SEVERANCE')
    expect(email.html).toContain(`https://leon.direct/series?fiche=${SERIES.id}`)
    expect(email.html).not.toContain('background="')
  })

  it('a title not found keeps the request\'s poster and leads to Films', () => {
    const email = buildRequestArrivedEmail(input({ title: null, displayName: 'lionel42' }))
    expect(email.html).toContain('Salut,')
    expect(email.html).toContain('DUNE 2')
    expect(email.html).toContain('src="https://image.tmdb.org/t/p/w342/request.jpg"')
    const toFilms = addresses(email.html).filter((address) => address.includes('leon.direct/films'))
    // Poster, title, and the button (with its Outlook version)
    expect(toFilms.length).toBeGreaterThanOrEqual(3)
    expect(new Set(toFilms)).toEqual(new Set(['https://leon.direct/films']))
  })

  it('no picture at all: the words alone', () => {
    const email = buildRequestArrivedEmail(input({ title: null, request: { title: 'Un titre', year: null, mediaType: null, posterUrl: null } }))
    expect(email.html).not.toContain('<img')
    expect(email.html).toContain('UN TITRE')
    expect(email.html).toContain('le titre que tu as demandé')
  })

  it('a picture outside TMDB is dropped', () => {
    const email = buildRequestArrivedEmail(input({
      title: { ...FILM, backdropUrl: 'https://evil.example/wide.jpg', posterUrl: 'http://image.tmdb.org/t/p/w500/x.jpg' },
      request: { title: 'Dune', year: 2024, mediaType: 'movie', posterUrl: 'https://evil.example/p.jpg' },
    }))
    expect(email.html).not.toContain('evil.example')
    expect(email.html).not.toContain('<img')
  })

  it('escapes what it shows', () => {
    const email = buildRequestArrivedEmail(input({ title: { ...FILM, title: '<script>x</script>', overview: 'a < b & c' } }))
    expect(email.html).not.toContain('<script>')
    expect(email.html).toContain('a &lt; b &amp; c')
  })
})

// ─── Matching ────────────────────────────────────────────────────────────────

const CANDIDATES: Candidates = {
  films: [
    { id: 'f-1', tmdbId: 10, title: 'Le Film', originalTitle: 'The Film', year: 2001, playable: true },
    { id: 'f-2', tmdbId: 20, title: 'Pas fini', originalTitle: null, year: 2002, playable: false },
    { id: 'f-3', tmdbId: 30, title: 'Homonyme', originalTitle: null, year: 2010, playable: true },
  ],
  series: [
    { id: 's-1', tmdbId: 30, title: 'La Série', originalTitle: 'The Show', year: 2015, playableEpisodes: 4 },
    { id: 's-2', tmdbId: 40, title: 'Vide', originalTitle: null, year: 2020, playableEpisodes: 0 },
  ],
}

describe('matchRequest', () => {
  it('film, series and their watchable rule', () => {
    expect(matchRequest({ tmdbId: 10, mediaType: 'movie', title: 'x', year: null }, CANDIDATES)).toEqual({ kind: 'film', id: 'f-1' })
    expect(matchRequest({ tmdbId: 20, mediaType: 'movie', title: 'x', year: null }, CANDIDATES)).toBeNull()
    expect(matchRequest({ tmdbId: 30, mediaType: 'tv', title: 'x', year: null }, CANDIDATES)).toEqual({ kind: 'series', id: 's-1' })
    expect(matchRequest({ tmdbId: 40, mediaType: 'tv', title: 'x', year: null }, CANDIDATES)).toBeNull()
    expect(matchRequest({ tmdbId: null, mediaType: null, title: 'x', year: null }, CANDIDATES)).toBeNull()
  })

  it('empty type, both answer: the requested title, then its year, then the film', () => {
    expect(matchRequest({ tmdbId: 30, mediaType: null, title: 'The Show', year: null }, CANDIDATES)).toEqual({ kind: 'series', id: 's-1' })
    expect(matchRequest({ tmdbId: 30, mediaType: null, title: 'Homonyme', year: null }, CANDIDATES)).toEqual({ kind: 'film', id: 'f-3' })
    expect(matchRequest({ tmdbId: 30, mediaType: null, title: 'Autre', year: 2015 }, CANDIDATES)).toEqual({ kind: 'series', id: 's-1' })
    expect(matchRequest({ tmdbId: 30, mediaType: null, title: 'Autre', year: null }, CANDIDATES)).toEqual({ kind: 'film', id: 'f-3' })
  })

  it('normalizeTitle ignores accents, case and punctuation', () => {
    expect(normalizeTitle('Amélie : Le Fabuleux Destin !')).toBe('amelie le fabuleux destin')
  })
})
