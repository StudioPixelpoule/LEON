/**
 * The Friday digest as an email (COURRIELS-2a): pure, from the content chosen
 * by lib/email/digest.ts to a subject, a preheader, HTML and plain text in
 * the shared layout (lib/email/template.ts). Nothing is read or sent here.
 *
 *   « Cette semaine sur LEON »   the new titles, latest first, in a grid of
 *                                posters (title, year, and for a series the
 *                                line of its new episodes)
 *   (a word from Lionel)         optional, plain text, empty for now
 *   « À découvrir »              three titles of the catalogue
 *
 * Every poster and title leads to its sheet (/films?fiche=… or
 * /series?fiche=…, see lib/sheet-link.ts). Emails speak to the person as
 * « tu »; the site itself says « vous ».
 */

import { tmdbImageUrl, isTmdbImageUrl } from '@/lib/images/tmdb-image'
import { sheetPath } from '@/lib/sheet-link'
import { SITE_URL } from './config'
import { joinFrench, newEpisodesLine, type DigestEntry, type Discovery } from './digest'
import { listUnsubscribeHeaders, unsubscribePageUrl } from './links'
import { MAX_DIGEST_POSTERS, renderEmail, type EmailPoster, type RenderedEmail } from './template'

/** Posters are shown about 160 px wide: TMDB's 342 px size covers 2x screens. */
const POSTER_REQUEST_WIDTH = 342
/** How many titles the preheader names before « et N autres ». */
const PREHEADER_TITLES = 2

export const DIGEST_TITLE = 'Cette semaine sur LEON'
export const DISCOVERY_HEADING = 'À découvrir'
export const NOTE_SIGNATURE = 'Lionel'

export interface DigestEmailInput {
  newArrivals: readonly DigestEntry[]
  discoveries: readonly Discovery[]
  /** A word from Lionel shown at the top, plain text. Nothing when empty. */
  note?: string | null
  /** The person's unsubscribe token (or an inert one for a test) */
  unsubscribeToken: string
}

export interface DigestEmail extends RenderedEmail {
  subject: string
  preheader: string
  headers: Record<string, string>
}

const COUNT_WORDS = ['Aucun titre', 'Un titre', 'Deux titres', 'Trois titres', 'Quatre titres', 'Cinq titres']

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many
}

/** « Cette semaine sur LEON : 5 nouveautés » */
export function digestSubject(newCount: number): string {
  return `${DIGEST_TITLE} : ${newCount} ${plural(newCount, 'nouveauté', 'nouveautés')}`
}

/**
 * Words shown after the subject in the inbox: the latest titles, then the
 * count of the others. « Toy Story 5, OVNI(s) et 11 autres, à voir dès
 * maintenant. »
 */
export function digestPreheader(newArrivals: readonly DigestEntry[]): string {
  const named = newArrivals.slice(0, PREHEADER_TITLES).map((entry) => entry.title)
  const others = newArrivals.length - named.length
  const list = others > 0
    ? `${named.join(', ')} et ${others} ${plural(others, 'autre', 'autres')}`
    : joinFrench(named)
  return `${list}, à voir dès maintenant sur LEON.`
}

function digestIntro(newCount: number): string {
  return newCount === 1
    ? 'Une nouveauté est arrivée depuis vendredi dernier. Bonne séance !'
    : `${newCount} nouveautés sont arrivées depuis vendredi dernier. Bonne séance !`
}

function discoveryIntro(count: number): string {
  const words = COUNT_WORDS[count] ?? `${count} titres`
  return `${words} du catalogue à voir ou à revoir, parmi les mieux notés.`
}

function overflowFootnote(hidden: number): string | null {
  if (hidden <= 0) return null
  return hidden === 1
    ? 'Et une autre nouveauté t’attend sur LEON.'
    : `Et ${hidden} autres nouveautés t’attendent sur LEON.`
}

/** A TMDB poster at the email's size; null otherwise (the layout shows a dark frame). */
function emailPoster(url: string | null): string | null {
  return url && isTmdbImageUrl(url) ? tmdbImageUrl(url, 'poster', POSTER_REQUEST_WIDTH) : null
}

function sheetUrl(kind: 'film' | 'series', id: string): string {
  return `${SITE_URL}${sheetPath(kind, id)}`
}

function entryDetail(entry: DigestEntry): string | null {
  if (entry.kind === 'episodes') return newEpisodesLine(entry.seasons, entry.episodeCount)
  // A series Lionel added from the catalogue is not new: just « Série »
  if (entry.kind === 'series') return entry.pick ? 'Série' : 'Nouvelle série'
  return null
}

function arrivalPoster(entry: DigestEntry): EmailPoster {
  return {
    title: entry.title,
    year: entry.year,
    imageUrl: emailPoster(entry.posterUrl),
    href: sheetUrl(entry.kind === 'film' ? 'film' : 'series', entry.id),
    detail: entryDetail(entry),
  }
}

function discoveryPoster(discovery: Discovery): EmailPoster {
  return {
    title: discovery.title,
    year: discovery.year,
    imageUrl: emailPoster(discovery.posterUrl),
    href: sheetUrl(discovery.kind, discovery.id),
    detail: discovery.kind === 'series' ? 'Série' : null,
  }
}

/**
 * The digest email. `newArrivals` must not be empty (lib/email/digest.ts
 * shouldSendDigest decides): an empty digest is never built.
 */
export function buildDigestEmail(input: DigestEmailInput): DigestEmail {
  const count = input.newArrivals.length
  if (count === 0) throw new Error('A digest without new titles is never built')

  const shown = input.newArrivals.slice(0, MAX_DIGEST_POSTERS)
  const preheader = digestPreheader(input.newArrivals)
  const note = (input.note ?? '').trim()

  const rendered = renderEmail({
    preheader,
    title: DIGEST_TITLE,
    intro: digestIntro(count),
    note: note ? { text: note, signature: NOTE_SIGNATURE } : null,
    posters: shown.map(arrivalPoster),
    footnote: overflowFootnote(count - shown.length),
    sections: input.discoveries.length > 0
      ? [{
          heading: DISCOVERY_HEADING,
          intro: discoveryIntro(input.discoveries.length),
          posters: input.discoveries.map(discoveryPoster),
        }]
      : [],
    reason: 'Tu reçois ce résumé parce que tu as un compte sur LEON. Il part le vendredi, seulement quand il y a du nouveau.',
    unsubscribeUrl: unsubscribePageUrl(input.unsubscribeToken),
  }, { maxPosters: MAX_DIGEST_POSTERS })

  return {
    ...rendered,
    subject: digestSubject(count),
    preheader,
    headers: listUnsubscribeHeaders(input.unsubscribeToken),
  }
}
