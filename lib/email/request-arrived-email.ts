/**
 * The email « Ta demande est arrivée » (COURRIELS-3): pure, from the title
 * found (or the request alone) to a subject, a preheader, HTML and plain
 * text. Nothing is read or sent here.
 *
 * Same language as the warm Friday digest (lib/email/digest-layout.ts, whose
 * pieces are reused), shorter, in this order:
 *
 *   1. « LEON » and its rust square
 *   2. « Salut Marie, » and « Bonne nouvelle : le film que tu as demandé est
 *      arrivé sur LEON. » (« la série que tu as demandée » for a series)
 *   3. the title's wide picture with its name in large capitals, the year,
 *      the length or the number of seasons, and the rating; without a wide
 *      picture, its poster beside the same words; with neither, the words
 *   4. the summary, cut at about three lines
 *   5. the pill « Regarder sur LEON » with the rust triangle, to its sheet
 *      (to Films or Séries when the title was not found in the catalogue)
 *   6. « Bon visionnage ! » and the footer, which says why this email came.
 *
 * It answers the person's own request: it carries no unsubscribe link and no
 * List-Unsubscribe header, and it leaves even if they unsubscribed from the
 * Friday digest. Links go to leon.direct only, pictures come from TMDB only
 * (anything else is dropped), each with a text alternative. Emails say
 * « tu »; the site says « vous ».
 */

import { formatRating } from '@/lib/media-format'
import { isTmdbImageUrl, tmdbImageUrl } from '@/lib/images/tmdb-image'
import { sheetPath } from '@/lib/sheet-link'
import { SITE_URL } from './config'
import { cutText, summaryParts } from './digest-email'
import {
  featurePhoneCss,
  featureRows,
  featureTitleSize,
  legendStyle,
  paragraphRow,
  playButton,
  welcomeRows,
  type FeatureBlock,
} from './digest-layout'
import { greeting } from './greeting'
import { isLeonLink, isTmdbImage } from './links'
import type { MatchKind, RequestMediaType } from './request-arrived-match'
import {
  COLORS,
  CONTENT_WIDTH,
  DISPLAY_FONT,
  FONT,
  emailDocument,
  escapeHtml,
  footerNotesRow,
  logoTable,
  ruleRow,
  type RenderedEmail,
} from './template'

/** A title of the catalogue, as the email shows it. */
export interface ArrivedTitle {
  kind: MatchKind
  /** media.id or series.id: the sheet's id */
  id: string
  title: string
  year: number | null
  posterUrl: string | null
  backdropUrl: string | null
  overview: string | null
  rating: number | null
  /** A film's length, « 1h 55min » */
  runtime: string | null
  /** A series' number of seasons with a watchable episode */
  seasons: number | null
}

/** What the email knows of the request itself, when its title was not found. */
export interface RequestedTitle {
  title: string
  year: number | null
  mediaType: RequestMediaType
  posterUrl: string | null
  /** The kind found earlier, if any (the title may have gone since) */
  matchedKind?: MatchKind | null
}

export interface RequestArrivedInput {
  /** The title found in the catalogue; null when it could not be */
  title: ArrivedTitle | null
  request: RequestedTitle
  /** The person's display name: the greeting uses it only when it looks like a first name */
  displayName?: string | null
}

export interface RequestArrivedEmail extends RenderedEmail {
  subject: string
  preheader: string
  /** No header: this email is not one of a list (no List-Unsubscribe) */
  headers: Record<string, string>
}

export const SUBJECT_PREFIX = 'Ta demande est arrivée'
export const LEGEND = 'Ta demande'
export const BUTTON_LABEL = 'Regarder sur LEON'
export const CLOSING = 'Bon visionnage !'
export const REASON = 'Tu reçois ce courriel parce que tu as demandé ce titre sur LEON.'
/** Added to the subject of the admin's sample, so it is never taken for a real answer. */
export const SAMPLE_SUFFIX = ' (exemple)'

/** A title longer than this is cut in the subject and the preheader. */
const MAX_TITLE_IN_SUBJECT = 120
/** The wide picture is 600 px wide: 1,200 px covers 2x screens. */
const BACKDROP_REQUEST_WIDTH = 1200
/** The poster is shown 160 px wide: 342 px covers 2x screens. */
const POSTER_REQUEST_WIDTH = 342
const POSTER_WIDTH = 160
const POSTER_HEIGHT = 240
const POSTER_GAP = 24
const PHONE_CONTENT_WIDTH = 335

type Kind = MatchKind | 'unknown'

/** The title on one line, without control characters, cut when very long. */
export function cleanTitle(title: string, max: number = MAX_TITLE_IN_SUBJECT): string {
  // eslint-disable-next-line no-control-regex
  const text = title.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return text ? cutText(text, max) : 'Sans titre'
}

function kindOf(input: RequestArrivedInput): Kind {
  if (input.title) return input.title.kind
  if (input.request.matchedKind) return input.request.matchedKind
  if (input.request.mediaType === 'movie') return 'film'
  if (input.request.mediaType === 'tv') return 'series'
  return 'unknown'
}

/** « Ta demande est arrivée : Dune ». */
export function requestArrivedSubject(title: string): string {
  return `${SUBJECT_PREFIX} : ${cleanTitle(title)}`
}

/** « Bonne nouvelle : le film que tu as demandé est arrivé sur LEON. » */
export function arrivalSentence(kind: Kind): string {
  if (kind === 'film') return 'Bonne nouvelle : le film que tu as demandé est arrivé sur LEON.'
  if (kind === 'series') return 'Bonne nouvelle : la série que tu as demandée est arrivée sur LEON.'
  return 'Bonne nouvelle : le titre que tu as demandé est arrivé sur LEON.'
}

/** Words shown after the subject in the inbox. */
export function requestArrivedPreheader(title: string, kind: Kind): string {
  const name = cleanTitle(title)
  if (kind === 'series') return `${name} t’attend sur LEON : tous les épisodes disponibles sont prêts à regarder.`
  return `${name} t’attend sur LEON : il ne reste plus qu’à lancer la lecture.`
}

/** « 3 saisons », « 1 saison ». */
export function seasonsLabel(count: number): string {
  return count === 1 ? '1 saison' : `${count} saisons`
}

/** « 2024 · 2h 46min · ★ 8,1/10 »; a series: « 2017 · 3 saisons · ★ 8,4/10 ». */
export function titleMeta(title: Pick<ArrivedTitle, 'kind' | 'year' | 'runtime' | 'seasons' | 'rating'>): string {
  const parts: string[] = []
  if (title.year) parts.push(String(title.year))
  if (title.kind === 'film' && title.runtime?.trim()) parts.push(title.runtime.trim())
  if (title.kind === 'series' && title.seasons && title.seasons > 0) parts.push(seasonsLabel(title.seasons))
  if (typeof title.rating === 'number' && title.rating > 0) parts.push(`★ ${formatRating(title.rating)}/10`)
  return parts.join(' · ')
}

/** The sheet of the title, or the Films / Séries page when it was not found. */
export function buttonHref(input: RequestArrivedInput): string {
  if (input.title) {
    const href = `${SITE_URL}${sheetPath(input.title.kind, input.title.id)}`
    if (isLeonLink(href)) return href
  }
  return kindOf(input) === 'series' ? `${SITE_URL}/series` : `${SITE_URL}/films`
}

function picture(url: string | null | undefined, kind: 'poster' | 'backdrop', width: number): string | null {
  if (!url || !isTmdbImageUrl(url)) return null
  const sized = tmdbImageUrl(url, kind, width)
  return isTmdbImage(sized) ? sized : null
}

function withYear(title: string, year: number | null): string {
  return year ? `${title} (${year})` : title
}

// ─── Rows ────────────────────────────────────────────────────────────────────

function headerRow(): string {
  return `<tr><td class="pad top" style="padding:44px 40px 0;">
${logoTable()}
</td></tr>`
}

interface Display {
  title: string
  year: number | null
  meta: string
  lead: string
  rest: string
  href: string
  backdrop: string | null
  poster: string | null
}

/** The title beside its poster (no wide picture), or alone (no picture at all). */
function posterRows(display: Display): string {
  const href = escapeHtml(display.href)
  const textWidth = display.poster ? CONTENT_WIDTH - POSTER_WIDTH - POSTER_GAP : CONTENT_WIDTH
  const size = featureTitleSize(display.title, textWidth, 20, 34)
  const words = `<p style="${legendStyle()}">${escapeHtml(LEGEND.toLocaleUpperCase('fr-FR'))}</p>
<h2 class="arrived-title" style="margin:10px 0 0;font-family:${DISPLAY_FONT};font-size:${size}px;line-height:${Math.round(size * 1.1)}px;font-weight:900;letter-spacing:0.02em;color:${COLORS.strong};"><a href="${href}" style="color:${COLORS.strong};text-decoration:none;">${escapeHtml(display.title.toLocaleUpperCase('fr-FR'))}</a></h2>
${display.meta ? `<p style="margin:10px 0 0;font-family:${FONT};font-size:14px;line-height:20px;color:${COLORS.strong};">${escapeHtml(display.meta)}</p>` : ''}`

  if (!display.poster) {
    return `<tr><td class="pad section" style="padding:48px 40px 0;">
${words}
</td></tr>`
  }

  const alt = escapeHtml(`Affiche de ${withYear(display.title, display.year)}`)
  return `<tr><td class="pad section" style="padding:48px 40px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="stack" width="${POSTER_WIDTH}" valign="bottom" style="width:${POSTER_WIDTH}px;"><a href="${href}" style="text-decoration:none;"><img src="${escapeHtml(display.poster)}" width="${POSTER_WIDTH}" height="${POSTER_HEIGHT}" alt="${alt}" style="display:block;width:${POSTER_WIDTH}px;height:${POSTER_HEIGHT}px;object-fit:cover;border:0;border-radius:8px;background-color:${COLORS.placeholder};color:${COLORS.text};font-family:${FONT};font-size:12px;"></a></td>
<td class="stack stack-text" valign="bottom" style="padding:0 0 0 ${POSTER_GAP}px;">
${words}
</td>
</tr></table>
</td></tr>`
}

function summaryRow(display: Display): string {
  if (!display.lead && !display.rest) return ''
  return `<tr><td class="pad" style="padding:24px 40px 0;">
<p style="margin:0;font-family:${FONT};font-size:15px;line-height:24px;color:${COLORS.text};">${display.lead ? `<span style="color:${COLORS.strong};">${escapeHtml(display.lead)}</span>` : ''}${display.lead && display.rest ? ' ' : ''}${escapeHtml(display.rest)}</p>
</td></tr>`
}

function buttonRow(href: string): string {
  return `<tr><td class="pad" style="padding:24px 40px 0;">
${playButton({ label: BUTTON_LABEL, href })}
</td></tr>`
}

function display(input: RequestArrivedInput): Display {
  const found = input.title
  const title = cleanTitle(found?.title ?? input.request.title, 200)
  const year = found ? found.year : input.request.year
  const { lead, rest } = summaryParts(found?.overview)
  return {
    title,
    year,
    meta: found ? titleMeta(found) : (year ? String(year) : ''),
    lead,
    rest,
    href: buttonHref(input),
    backdrop: picture(found?.backdropUrl, 'backdrop', BACKDROP_REQUEST_WIDTH),
    // The request kept the poster chosen at request time: used when the title was not found
    poster: picture(found?.posterUrl ?? input.request.posterUrl, 'poster', POSTER_REQUEST_WIDTH),
  }
}

function featureOf(view: Display): FeatureBlock | null {
  if (!view.backdrop) return null
  return {
    title: view.title,
    href: view.href,
    imageUrl: view.backdrop,
    imageAlt: `Image de ${withYear(view.title, view.year)}`,
    legend: LEGEND,
    meta: view.meta,
    lead: view.lead,
    rest: view.rest,
    button: { label: BUTTON_LABEL, href: view.href },
  }
}

// ─── Plain text ──────────────────────────────────────────────────────────────

function renderText(hello: string, sentence: string, view: Display): string {
  const lines = ['LEON', '', hello, '', sentence, '', LEGEND.toLocaleUpperCase('fr-FR'), '', view.title]
  if (view.meta) lines.push(view.meta)
  const summary = [view.lead, view.rest].filter(Boolean).join(' ')
  if (summary) lines.push('', summary)
  lines.push('', `${BUTTON_LABEL} : ${view.href}`, '', CLOSING, '', '—', REASON, `LEON · ${SITE_URL}`)
  return `${lines.join('\n')}\n`
}

// ─── The email ───────────────────────────────────────────────────────────────

export function buildRequestArrivedEmail(input: RequestArrivedInput): RequestArrivedEmail {
  const kind = kindOf(input)
  const view = display(input)
  const hello = greeting(input.displayName)
  const sentence = arrivalSentence(kind)
  const subject = requestArrivedSubject(view.title)
  const preheader = requestArrivedPreheader(view.title, kind)
  const feature = featureOf(view)

  const rows = [
    headerRow(),
    welcomeRows(hello, sentence),
    feature ? featureRows(feature) : `${posterRows(view)}\n${summaryRow(view)}\n${buttonRow(view.href)}`,
    ruleRow(48),
    paragraphRow(CLOSING, 28, COLORS.strong),
    footerNotesRow(REASON, null),
  ].join('\n')

  const titleSize = featureTitleSize(view.title, PHONE_CONTENT_WIDTH, 20, 30)
  const phoneCss = [
    '  .welcome { padding-top: 40px !important; }',
    '  .feature-top { padding-top: 32px !important; }',
    '  .feature-space { height: 96px !important; }',
    '  .feature-text { padding-top: 40px !important; padding-bottom: 22px !important; }',
    featurePhoneCss(feature),
    '  .stack { display: block !important; width: 100% !important; }',
    '  .stack-text { padding: 20px 0 0 !important; }',
    `  .arrived-title { font-size: ${titleSize}px !important; line-height: ${Math.round(titleSize * 1.1)}px !important; }`,
  ].filter(Boolean).join('\n')

  return {
    html: emailDocument({ title: subject, preheader, rows, phoneCss }),
    text: renderText(hello, sentence, view),
    subject,
    preheader,
    headers: {},
  }
}
