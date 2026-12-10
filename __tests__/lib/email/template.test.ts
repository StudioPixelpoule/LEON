/**
 * The shared email layout: structure, links, pictures, plain text and weight.
 */

import { describe, it, expect } from 'vitest'
import { MAX_NOTE_LENGTH, MAX_POSTERS, escapeHtml, keptNote, renderEmail, type EmailContent, type EmailPoster } from '@/lib/email/template'
import { MAX_HTML_BYTES } from '@/lib/email/send'

const TOKEN = 'b'.repeat(64)

function poster(index: number, overrides: Partial<EmailPoster> = {}): EmailPoster {
  return {
    title: `Film numéro ${index}`,
    year: 2000 + index,
    imageUrl: `https://image.tmdb.org/t/p/w342/poster${index}.jpg`,
    href: 'https://leon.direct/films',
    ...overrides,
  }
}

function content(overrides: Partial<EmailContent> = {}): EmailContent {
  return {
    preheader: 'Trois films et une série cette semaine.',
    title: 'Les nouveautés de la semaine',
    intro: 'Voici ce qui est arrivé sur LEON.',
    posters: [poster(1), poster(2), poster(3)],
    reason: 'Tu reçois ce courriel parce que tu as un compte sur LEON.',
    unsubscribeUrl: `https://leon.direct/desabonnement?jeton=${TOKEN}`,
    ...overrides,
  }
}

function hrefs(html: string): string[] {
  return Array.from(html.matchAll(/href="([^"]+)"/g), (match) => match[1])
}

function sources(html: string): string[] {
  return Array.from(html.matchAll(/<img[^>]+src="([^"]+)"/g), (match) => match[1])
}

describe('renderEmail: HTML', () => {
  it('has the parts of the letter in order', () => {
    const { html } = renderEmail(content())

    const order = ['LEON', 'LES NOUVEAUTÉS DE LA SEMAINE', 'Voici ce qui est arrivé', 'Film numéro 1', 'Voir sur LEON', 'Tu reçois ce courriel', 'Se désabonner']
    const positions = order.map((text) => html.indexOf(text))
    expect(positions.every((position) => position > 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
  })

  it('is a dark page that says so, 600 px at most, in French', () => {
    const { html } = renderEmail(content())

    expect(html).toMatch(/^<!DOCTYPE html>/)
    expect(html).toContain('<html lang="fr"')
    expect(html).toContain('<meta name="color-scheme" content="dark">')
    expect(html).toContain('bgcolor="#08090a"')
    expect(html).toContain('max-width:600px')
    // The rust square is a coloured cell, not a picture
    expect(html).toContain('bgcolor="#ec4624"')
  })

  it('starts with the preheader, hidden', () => {
    const { html } = renderEmail(content())
    const body = html.slice(html.indexOf('<body'))

    expect(body).toMatch(/<div style="display:none;[^"]*">Trois films et une série cette semaine\./)
  })

  it('gives each poster fixed dimensions and a text alternative', () => {
    const { html } = renderEmail(content())
    const images = html.match(/<img [^>]+>/g) ?? []

    expect(images).toHaveLength(3)
    for (const image of images) {
      expect(image).toMatch(/ width="\d+"/)
      expect(image).toMatch(/ height="\d+"/)
      expect(image).toMatch(/ alt="Affiche de Film numéro \d \(\d{4}\)"/)
    }
  })

  it('lays the grid out 3 per row for Outlook and 2 per row on phones', () => {
    const { html } = renderEmail(content({ posters: [1, 2, 3, 4, 5].map((i) => poster(i)) }))

    // Ghost table: a new row after the third poster
    expect(html.match(/<!--\[if mso\]><\/td><\/tr><tr>/g)).toHaveLength(1)
    expect(html).toMatch(/@media only screen and \(max-width: 520px\)[\s\S]*\.poster \{ width: 50% !important;/)
  })

  it('links only to leon.direct, and shows only TMDB pictures', () => {
    const { html } = renderEmail(content())

    expect(hrefs(html).length).toBeGreaterThan(0)
    for (const link of hrefs(html)) expect(link.startsWith('https://leon.direct')).toBe(true)
    for (const source of sources(html)) expect(source.startsWith('https://image.tmdb.org/')).toBe(true)
  })

  it('drops posters, buttons and unsubscribe links that lead elsewhere', () => {
    const { html, text } = renderEmail(content({
      posters: [
        poster(1),
        poster(2, { href: 'https://bit.ly/abc' }),
        poster(3, { imageUrl: 'https://tracker.example/pixel.gif' }),
        poster(4, { href: 'http://leon.direct/films' }),
        poster(5, { title: '  ' }),
      ],
      button: { label: 'Cliquez ici', href: 'https://example.com' },
      unsubscribeUrl: 'https://example.com/unsubscribe',
    }))

    expect(html.match(/<img /g)).toHaveLength(1)
    expect(html).toContain('Voir sur LEON')
    expect(html).not.toContain('Cliquez ici')
    expect(html).not.toContain('Se désabonner')
    expect(html + text).not.toMatch(/bit\.ly|tracker\.example|example\.com/)
  })

  it('escapes what it is given', () => {
    const { html } = renderEmail(content({
      intro: '<script>alert(1)</script> & "guillemets"',
      posters: [poster(1, { title: 'Tom & Jerry <le film>' })],
    }))

    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;guillemets&quot;')
    expect(html).toContain('Tom &amp; Jerry &lt;le film&gt;')
    expect(escapeHtml(`'"<>&`)).toBe('&#39;&quot;&lt;&gt;&amp;')
  })

  it('has no footer unsubscribe link when the email is not one a person can stop', () => {
    const { html, text } = renderEmail(content({ unsubscribeUrl: null }))

    expect(html).not.toContain('Se désabonner')
    expect(text).not.toContain('Se désabonner')
    expect(html).toContain('Tu reçois ce courriel')
  })

  it('stays well under 100 KB with a full grid of long titles', () => {
    const posters = Array.from({ length: MAX_POSTERS + 5 }, (_, i) => poster(i, { title: `Un titre de film vraiment très long, numéro ${i}` }))
    const { html } = renderEmail(content({ posters }))

    expect(html.match(/<img /g)).toHaveLength(MAX_POSTERS)
    expect(Buffer.byteLength(html, 'utf8')).toBeLessThan(MAX_HTML_BYTES / 2)
  })

  it('works without posters', () => {
    const { html } = renderEmail(content({ posters: [] }))

    expect(html).not.toContain('<img ')
    expect(html).toContain('Voir sur LEON')
  })
})

describe('renderEmail: sections, details and note (COURRIELS-2a)', () => {
  it('shows a detail line under the year, in the HTML and the text', () => {
    const { html, text } = renderEmail(content({ posters: [poster(1, { detail: 'Saison 1 : 8 nouveaux épisodes' })] }))
    expect(html).toContain('Saison 1 : 8 nouveaux épisodes')
    expect(text).toContain('Film numéro 1 (2001)\nSaison 1 : 8 nouveaux épisodes\nhttps://leon.direct/films')
  })

  it('keeps a title without poster in a dark frame, never a foreign picture', () => {
    const { html } = renderEmail(content({ posters: [poster(1, { imageUrl: null }), poster(2, { imageUrl: 'https://tracker.example/p.gif' })] }))
    expect(html).not.toContain('<img ')
    expect(html).toContain('Film numéro 1')
    expect(html).not.toContain('Film numéro 2')
  })

  it('adds titled sections after the main grid, with their own posters', () => {
    const { html, text } = renderEmail(content({
      sections: [{ heading: 'À découvrir', intro: 'Trois titres.', posters: [poster(7)] }, { heading: 'Vide', posters: [] }],
    }))
    expect(html).toContain('À DÉCOUVRIR</h2>')
    expect(html).not.toContain('VIDE')
    expect(html.indexOf('Film numéro 3')).toBeLessThan(html.indexOf('À DÉCOUVRIR'))
    expect(text).toContain('À découvrir\n\nTrois titres.\n\nFilm numéro 7 (2007)')
  })

  it('cuts the note, and shows none when it is blank', () => {
    expect(keptNote({ text: '   ', signature: 'Lionel' })).toBeNull()
    expect(keptNote(null)).toBeNull()
    expect(keptNote({ text: 'x'.repeat(MAX_NOTE_LENGTH + 50), signature: 'Lionel' })?.text).toHaveLength(MAX_NOTE_LENGTH)
    expect(keptNote({ text: 'Un\r\ndeux', signature: 'Lionel' })?.text).toBe('Un\ndeux')
  })
})

describe('renderEmail: plain text', () => {
  it('carries the same words and links, without capitals everywhere', () => {
    const { text } = renderEmail(content())

    expect(text).toContain('Les nouveautés de la semaine')
    expect(text).not.toContain('LES NOUVEAUTÉS')
    expect(text).toContain('Voici ce qui est arrivé sur LEON.')
    expect(text).toContain('Film numéro 1 (2001)\nhttps://leon.direct/films')
    expect(text).toContain('Voir sur LEON : https://leon.direct/films')
    expect(text).toContain('Tu reçois ce courriel parce que tu as un compte sur LEON.')
    expect(text).toContain(`Se désabonner du résumé du vendredi : https://leon.direct/desabonnement?jeton=${TOKEN}`)
    expect(text).not.toMatch(/<[a-z]/i)
  })
})
