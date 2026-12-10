/**
 * The Friday digest as an email: pure, from the content of an edition to a
 * subject, a preheader, HTML and plain text. Nothing is read or sent here.
 *
 * Since COURRIELS-2c the email is warmer (lib/email/digest-layout.ts lays it
 * out): it greets the person by their first name when their display name
 * looks like one (lib/email/greeting.ts), puts « Le film de la semaine »
 * forward on its wide picture (lib/email/featured.ts chooses it), then
 * Lionel's word, the other new titles as posters, « À découvrir » as lines,
 * and says goodbye until next Friday.
 *
 * Every picture and title leads to its sheet (/films?fiche=… or
 * /series?fiche=…, see lib/sheet-link.ts). Emails speak to the person as
 * « tu »; the site itself says « vous ».
 */

import { tmdbImageUrl, isTmdbImageUrl } from '@/lib/images/tmdb-image'
import { formatRating, splitLeadSentence } from '@/lib/media-format'
import { sheetPath } from '@/lib/sheet-link'
import { SITE_URL } from './config'
import { DIGEST_TIME_ZONE, joinFrench, newEpisodesLine, type DigestEntry, type Discovery } from './digest'
import { renderDigestLayout, type DiscoveryLine, type FeatureBlock } from './digest-layout'
import { featureCandidate, resolveFeaturedKey } from './featured'
import { greeting } from './greeting'
import { listUnsubscribeHeaders, unsubscribePageUrl } from './links'
import { MAX_DIGEST_POSTERS, type EmailPoster, type RenderedEmail } from './template'

/** Posters are shown about 160 px wide: TMDB's 342 px size covers 2x screens. */
const POSTER_REQUEST_WIDTH = 342
/** The film of the week is 600 px wide: 1,200 px covers 2x screens (TMDB answers 1280). */
const FEATURE_REQUEST_WIDTH = 1200
/** « À découvrir » pictures are 120 px wide: 240 px covers 2x screens (TMDB answers 300). */
const DISCOVERY_REQUEST_WIDTH = 240
/** How many titles the preheader names before « et N autres ». */
const PREHEADER_TITLES = 2
/** About three lines of the summary, at 15 px on 520 px. */
export const SUMMARY_MAX_LENGTH = 220

export const DIGEST_TITLE = 'Cette semaine sur LEON'
export const FEATURE_LEGEND = 'Le film de la semaine'
export const FEATURE_BUTTON = 'Regarder sur LEON'
export const NOTE_LEGEND = 'Le mot de Lionel'
export const ARRIVALS_HEADING = 'Aussi arrivés cette semaine'
/** The grid's heading when no title is put forward: there is no « aussi » then. */
export const ARRIVALS_HEADING_ALONE = 'Arrivés cette semaine'
export const DISCOVERY_HEADING = 'À découvrir'
export const CLOSING = 'Bon visionnage, et à vendredi prochain.'

export interface DigestEmailInput {
  newArrivals: readonly DigestEntry[]
  discoveries: readonly Discovery[]
  /** A word from Lionel, plain text. Nothing when empty. */
  note?: string | null
  /**
   * Key of the title Lionel or LEON put forward (`film:<id>`…). Missing,
   * unknown or without a wide picture: LEON's choice among the new titles.
   */
  featured?: string | null
  /** The Friday 17:00 of the edition: its date heads the email */
  sendAt: Date
  /** The person's display name; the greeting uses it only when it looks like a first name */
  displayName?: string | null
  /** The person's unsubscribe token (or an inert one for a test) */
  unsubscribeToken: string
}

export interface DigestEmail extends RenderedEmail {
  subject: string
  preheader: string
  headers: Record<string, string>
}

const COUNT_WORDS = ['Aucune', 'Une', 'Deux', 'Trois', 'Quatre', 'Cinq']

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many
}

// ─── Words ───────────────────────────────────────────────────────────────────

/**
 * « Cette semaine sur LEON : 13 nouveautés, dont Sirāt »; a single title:
 * « Cette semaine sur LEON : Sirāt »; nothing put forward: « … : 13
 * nouveautés ».
 */
export function digestSubject(newCount: number, featuredTitle: string | null = null, onlyTitle: string | null = null): string {
  const single = newCount === 1 ? onlyTitle ?? featuredTitle : null
  if (single) return `${DIGEST_TITLE} : ${single}`
  const count = `${newCount} ${plural(newCount, 'nouveauté', 'nouveautés')}`
  return featuredTitle ? `${DIGEST_TITLE} : ${count}, dont ${featuredTitle}` : `${DIGEST_TITLE} : ${count}`
}

function namedList(titles: readonly string[]): string {
  const named = titles.slice(0, PREHEADER_TITLES)
  const others = titles.length - named.length
  return others > 0 ? `${named.join(', ')} et ${others} ${plural(others, 'autre', 'autres')}` : joinFrench(named)
}

/**
 * Words shown after the subject in the inbox. With a film of the week:
 * « Le film de la semaine : Sirāt. Et aussi Toy Story 5, OVNI(s) et 10
 * autres. » Otherwise: « Toy Story 5, OVNI(s) et 11 autres, à voir dès
 * maintenant sur LEON. »
 */
export function digestPreheader(newArrivals: readonly DigestEntry[], featured: DigestEntry | null = null): string {
  if (featured) {
    const others = newArrivals.filter((entry) => entry !== featured).map((entry) => entry.title)
    const start = `${FEATURE_LEGEND} : ${featured.title}.`
    return others.length > 0 ? `${start} Et aussi ${namedList(others)}.` : start
  }
  return `${namedList(newArrivals.map((entry) => entry.title))}, à voir dès maintenant sur LEON.`
}

/**
 * The welcome sentence, singular or plural, with or without a film of the
 * week: « 13 nouveautés sont arrivées cette semaine. De quoi remplir ton
 * week-end : voici notre coup de cœur pour commencer. »
 */
export function digestIntro(newCount: number, hasFeature: boolean): string {
  if (newCount === 1) {
    return hasFeature
      ? 'Une nouveauté est arrivée cette semaine. Notre coup de cœur, rien que pour ton week-end :'
      : 'Une nouveauté est arrivée cette semaine. La voici, pour bien commencer ton week-end.'
  }
  const first = `${newCount} nouveautés sont arrivées cette semaine.`
  return hasFeature
    ? `${first} De quoi remplir ton week-end : voici notre coup de cœur pour commencer.`
    : `${first} De quoi remplir ton week-end : les voici.`
}

/** « Trois pépites du catalogue que tu n'as peut-être pas encore vues. » */
export function discoveryIntro(count: number): string {
  if (count === 1) return 'Une pépite du catalogue que tu n’as peut-être pas encore vue.'
  return `${COUNT_WORDS[count] ?? String(count)} pépites du catalogue que tu n’as peut-être pas encore vues.`
}

/** « Et 4 autres nouveautés t'attendent sur LEON. » */
export function overflowFootnote(hidden: number): string | null {
  if (hidden <= 0) return null
  return hidden === 1
    ? 'Et une autre nouveauté t’attend sur LEON.'
    : `Et ${hidden} autres nouveautés t’attendent sur LEON.`
}

const dateFormatter = new Intl.DateTimeFormat('fr-FR', { timeZone: DIGEST_TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long' })

/** « Vendredi 11 décembre », in Toronto time. */
export function digestDate(sendAt: Date): string {
  const text = dateFormatter.format(sendAt)
  return text.charAt(0).toLocaleUpperCase('fr-FR') + text.slice(1)
}

/**
 * A text cut cleanly at about `max` characters: at the end of a sentence when
 * one ends in the second half, else after a whole word, with « … ».
 */
export function cutText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  const head = clean.slice(0, max + 1)
  const sentenceEnd = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '), head.lastIndexOf('… '))
  if (sentenceEnd >= max / 2) return clean.slice(0, sentenceEnd + 1)
  const space = head.lastIndexOf(' ', max - 1)
  const words = space > 0 ? clean.slice(0, space) : clean.slice(0, max - 1)
  return `${words.replace(/[\s,;:–—-]+$/, '')}…`
}

/**
 * The summary of the film of the week, about three lines: its first sentence
 * set apart as on the site (splitLeadSentence), then the rest, cut cleanly.
 */
export function summaryParts(overview: string | null | undefined, max: number = SUMMARY_MAX_LENGTH): { lead: string; rest: string } {
  const text = (overview ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return { lead: '', rest: '' }
  const [lead, rest] = splitLeadSentence(text)
  if (!lead) return { lead: '', rest: cutText(rest, max) }
  if (lead.length >= max) return { lead: cutText(lead, max), rest: '' }
  // Room left after the lead and its space; a scrap of a few words is not worth it
  const room = max - lead.length - 1
  return { lead, rest: room >= 40 ? cutText(rest, room) : '' }
}

/** « 2025 · 1h 55min · ★ 7,4/10 »: what is known, in that order. */
export function featureMeta(entry: DigestEntry): string {
  const parts: string[] = []
  if (entry.year) parts.push(String(entry.year))
  if (entry.runtime?.trim()) parts.push(entry.runtime.trim())
  if (typeof entry.rating === 'number' && entry.rating > 0) parts.push(`★ ${formatRating(entry.rating)}/10`)
  return parts.join(' · ')
}

/** « Drame · 2019 · ★ 8,2 »; a series: « Série · 2017 · ★ 8,4 ». */
export function discoveryMeta(discovery: Discovery): string {
  const genre = discovery.kind === 'series' ? 'Série' : discovery.genres?.find((item) => item.trim())?.trim() ?? null
  const parts: string[] = []
  if (genre) parts.push(genre)
  if (discovery.year) parts.push(String(discovery.year))
  if (discovery.rating > 0) parts.push(`★ ${formatRating(discovery.rating)}`)
  return parts.join(' · ')
}

// ─── Pictures and links ──────────────────────────────────────────────────────

/** A TMDB picture at the email's size; null otherwise. */
function tmdbPicture(url: string | null | undefined, kind: 'poster' | 'backdrop', width: number): string | null {
  return url && isTmdbImageUrl(url) ? tmdbImageUrl(url, kind, width) : null
}

function sheetUrl(kind: 'film' | 'series', id: string): string {
  return `${SITE_URL}${sheetPath(kind, id)}`
}

function entrySheet(entry: DigestEntry): string {
  return sheetUrl(entry.kind === 'film' ? 'film' : 'series', entry.id)
}

/** Under a poster: the line of new episodes, « Nouvelle série », or nothing (a film shows its year). */
function entryDetail(entry: DigestEntry): string | null {
  if (entry.kind === 'episodes') return newEpisodesLine(entry.seasons, entry.episodeCount)
  // A series Lionel added from the catalogue is not new: just « Série »
  if (entry.kind === 'series') return entry.pick ? 'Série' : 'Nouvelle série'
  return null
}

function arrivalPoster(entry: DigestEntry): EmailPoster {
  return {
    title: entry.title,
    // Only a film shows its year; a series shows what is new about it instead
    year: entry.kind === 'film' ? entry.year : null,
    imageUrl: tmdbPicture(entry.posterUrl, 'poster', POSTER_REQUEST_WIDTH),
    href: entrySheet(entry),
    detail: entryDetail(entry),
  }
}

function withYear(title: string, year: number | null): string {
  return year ? `${title} (${year})` : title
}

function featureBlock(entry: DigestEntry): FeatureBlock | null {
  const imageUrl = tmdbPicture(entry.backdropUrl, 'backdrop', FEATURE_REQUEST_WIDTH)
  if (!imageUrl) return null
  const href = entrySheet(entry)
  const { lead, rest } = summaryParts(entry.overview)
  return {
    title: entry.title,
    href,
    imageUrl,
    imageAlt: `Image de ${withYear(entry.title, entry.year)}`,
    legend: FEATURE_LEGEND,
    meta: featureMeta(entry),
    lead,
    rest,
    button: { label: FEATURE_BUTTON, href },
  }
}

function discoveryLine(discovery: Discovery): DiscoveryLine {
  return {
    title: discovery.title,
    href: sheetUrl(discovery.kind, discovery.id),
    imageUrl: tmdbPicture(discovery.backdropUrl, 'backdrop', DISCOVERY_REQUEST_WIDTH),
    imageAlt: `Image de ${withYear(discovery.title, discovery.year)}`,
    meta: discoveryMeta(discovery),
  }
}

/** The new title put forward, or null when none can be (no wide picture). */
export function featuredEntry(newArrivals: readonly DigestEntry[], chosen: string | null | undefined): DigestEntry | null {
  const key = resolveFeaturedKey(newArrivals.map(featureCandidate), chosen)
  return key ? newArrivals.find((entry) => featureCandidate(entry).key === key) ?? null : null
}

// ─── The email ───────────────────────────────────────────────────────────────

/**
 * The digest email. `newArrivals` must not be empty (an empty digest is never
 * built: nothing leaves when nothing is new).
 */
export function buildDigestEmail(input: DigestEmailInput): DigestEmail {
  const count = input.newArrivals.length
  if (count === 0) throw new Error('A digest without new titles is never built')

  const chosen = featuredEntry(input.newArrivals, input.featured)
  const feature = chosen ? featureBlock(chosen) : null
  const featured = feature ? chosen : null
  const others = input.newArrivals.filter((entry) => entry !== featured)
  const shown = others.slice(0, MAX_DIGEST_POSTERS)
  const preheader = digestPreheader(input.newArrivals, featured)
  const note = (input.note ?? '').trim()

  const rendered = renderDigestLayout({
    title: DIGEST_TITLE,
    preheader,
    date: digestDate(input.sendAt),
    greeting: greeting(input.displayName),
    intro: digestIntro(count, feature !== null),
    feature,
    note: note ? { legend: NOTE_LEGEND, text: note } : null,
    arrivals: shown.length > 0
      ? {
          heading: feature ? ARRIVALS_HEADING : ARRIVALS_HEADING_ALONE,
          posters: shown.map(arrivalPoster),
          footnote: overflowFootnote(others.length - shown.length),
        }
      : null,
    discoveries: input.discoveries.length > 0
      ? {
          heading: DISCOVERY_HEADING,
          intro: discoveryIntro(input.discoveries.length),
          lines: input.discoveries.map(discoveryLine),
        }
      : null,
    closing: CLOSING,
    reason: 'Tu reçois ce résumé parce que tu as un compte sur LEON. Il part le vendredi, seulement quand il y a du nouveau.',
    unsubscribeUrl: unsubscribePageUrl(input.unsubscribeToken),
  })

  return {
    ...rendered,
    subject: digestSubject(count, featured?.title ?? null, count === 1 ? input.newArrivals[0].title : null),
    preheader,
    headers: listUnsubscribeHeaders(input.unsubscribeToken),
  }
}
