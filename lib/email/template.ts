/**
 * The shared layout of LEON's emails: a letter in LEON's identity, black and
 * airy, built for mail clients (Gmail, Apple Mail, Outlook):
 *
 *   1. « LEON » and its rust square
 *   2. a large title, bold, wide capitals (Archivo Expanded is not available
 *      in mail clients, Arial Black comes close; no picture of text)
 *   3. one sentence of introduction
 *   4. a grid of posters, 3 per row on a computer, 2 on a phone (title and
 *      year under each)
 *   5. a light pill button « Voir sur LEON »
 *   6. a quiet footer: why the person gets this email, and the unsubscribe
 *      link when it applies
 *
 * Mail-client rules followed here: layout tables and inline styles, 600 px
 * at most, ghost tables for Outlook on Windows, a VML button for it too, a
 * hidden preheader, fixed picture sizes with a text alternative, and a plain
 * text version carrying the same words and links.
 *
 * The page is dark by design and says so (color-scheme: dark), so Apple Mail
 * leaves it as it is. A client that forces a light background still gets
 * readable text: every coloured area is also a bgcolor attribute, the rust
 * square is a coloured cell, and the light button has an outline.
 *
 * Posters keep a 2:3 frame where the client knows aspect-ratio and
 * object-fit (Apple Mail); elsewhere they keep their own shape, never
 * stretched (a rare poster that is not 2:3 then makes its row uneven).
 *
 * Only links to leon.direct and posters from TMDB are kept: anything else
 * given to this function is dropped (see lib/email/links.ts).
 */

import { SITE_URL } from './config'
import { isLeonLink, isTmdbImage } from './links'

export interface EmailPoster {
  title: string
  year: number | null
  /** Absolute https address of a TMDB picture */
  imageUrl: string
  /** Absolute https address of a page of leon.direct */
  href: string
}

export interface EmailContent {
  /** Words shown after the subject in the inbox list */
  preheader: string
  /** Large title, shown in capitals */
  title: string
  /** One sentence under the title */
  intro: string
  posters?: EmailPoster[]
  /** Main button. « Voir sur LEON », towards the films, by default */
  button?: { label: string; href: string }
  /** Footer sentence: why this person gets this email */
  reason: string
  /** Unsubscribe page, when the email is one a person can stop */
  unsubscribeUrl?: string | null
}

export interface RenderedEmail {
  html: string
  text: string
}

/** A grid of more posters than this would weigh too much (and say too much). */
export const MAX_POSTERS = 12

const COLORS = {
  page: '#08090a',
  strong: '#f7f8f8',
  text: '#8a8f98',
  rule: '#1d1e20',
  placeholder: '#161718',
  rust: '#ec4624',
  buttonOutline: '#c9ccd1',
}

const FONT = "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Helvetica, Arial, sans-serif"
const DISPLAY_FONT = "'Archivo Expanded', 'Arial Black', 'Helvetica Neue', Helvetica, Arial, sans-serif"

const DEFAULT_BUTTON = { label: 'Voir sur LEON', href: `${SITE_URL}/films` }

// Grid sizes: 600 px letter, 40 px margins, 12 px half-gutter around each poster
const CONTENT_WIDTH = 520
const GUTTER = 12
const GRID_WIDTH = CONTENT_WIDTH + 2 * GUTTER
const COLUMNS = 3
const CELL_WIDTH = Math.floor(GRID_WIDTH / COLUMNS)
const IMAGE_WIDTH = CELL_WIDTH - 2 * GUTTER
const IMAGE_HEIGHT = Math.round(IMAGE_WIDTH * 1.5)

/** Escape text for HTML content and attribute values. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Posters that may be shown: allowed picture and link, a title, at most MAX_POSTERS. */
export function keptPosters(posters: EmailPoster[] | undefined): EmailPoster[] {
  return (posters ?? [])
    .filter((poster) => poster.title.trim() !== '' && isTmdbImage(poster.imageUrl) && isLeonLink(poster.href))
    .slice(0, MAX_POSTERS)
}

function posterAlt(poster: EmailPoster): string {
  return poster.year ? `Affiche de ${poster.title} (${poster.year})` : `Affiche de ${poster.title}`
}

function posterCell(poster: EmailPoster): string {
  const href = escapeHtml(poster.href)
  const year = poster.year
    ? `<p style="margin:2px 0 0;font-family:${FONT};font-size:13px;line-height:18px;color:${COLORS.text};">${poster.year}</p>`
    : ''
  return `<div class="poster" style="display:inline-block;vertical-align:top;width:100%;max-width:${CELL_WIDTH}px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:0 ${GUTTER}px 28px;">
<a href="${href}" style="text-decoration:none;"><img src="${escapeHtml(poster.imageUrl)}" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" alt="${escapeHtml(posterAlt(poster))}" style="display:block;width:100%;max-width:${IMAGE_WIDTH}px;height:auto;aspect-ratio:2/3;object-fit:cover;border:0;border-radius:8px;background-color:${COLORS.placeholder};color:${COLORS.text};font-family:${FONT};font-size:12px;"></a>
<p style="margin:12px 0 0;font-family:${FONT};font-size:14px;line-height:20px;font-weight:500;color:${COLORS.strong};"><a href="${href}" style="color:${COLORS.strong};text-decoration:none;">${escapeHtml(poster.title)}</a></p>
${year}</td></tr></table>
</div>`
}

function posterGrid(posters: EmailPoster[]): string {
  if (posters.length === 0) return ''

  // Outlook on Windows does not lay out inline blocks: a "ghost" table, only
  // it can see, puts three posters on each row
  const cells = posters.map((poster, index) => {
    const opening = index === 0
      ? `<!--[if mso]><table role="presentation" width="${GRID_WIDTH}" cellpadding="0" cellspacing="0" border="0"><tr><td width="${CELL_WIDTH}" valign="top"><![endif]-->`
      : index % COLUMNS === 0
        ? `<!--[if mso]></td></tr><tr><td width="${CELL_WIDTH}" valign="top"><![endif]-->`
        : `<!--[if mso]></td><td width="${CELL_WIDTH}" valign="top"><![endif]-->`
    return opening + posterCell(poster)
  })

  return `<tr><td class="grid" style="padding:40px ${40 - GUTTER}px 0;font-size:0;line-height:0;text-align:left;">
${cells.join('\n')}<!--[if mso]></td></tr></table><![endif]-->
</td></tr>`
}

function buttonRow(button: { label: string; href: string }): string {
  const href = escapeHtml(button.href)
  const label = escapeHtml(button.label)
  return `<tr><td class="pad" style="padding:12px 40px 0;">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:46px;v-text-anchor:middle;width:190px;" arcsize="50%" strokecolor="${COLORS.buttonOutline}" fillcolor="${COLORS.strong}"><w:anchorlock/><center style="color:${COLORS.page};font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">${label}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr><td bgcolor="${COLORS.strong}" style="border-radius:9999px;background-color:${COLORS.strong};">
<a href="${href}" style="display:inline-block;padding:12px 28px;font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;color:${COLORS.page};text-decoration:none;border:1px solid ${COLORS.buttonOutline};border-radius:9999px;">${label}</a>
</td></tr></table><!--<![endif]-->
</td></tr>`
}

function footerRow(reason: string, unsubscribeUrl: string | null): string {
  const unsubscribe = unsubscribeUrl
    ? `<p style="margin:12px 0 0;font-family:${FONT};font-size:12px;line-height:18px;color:${COLORS.text};"><a href="${escapeHtml(unsubscribeUrl)}" style="color:${COLORS.text};text-decoration:underline;">Se désabonner du résumé du vendredi</a></p>`
    : ''
  return `<tr><td class="pad" style="padding:56px 40px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid ${COLORS.rule};font-size:0;line-height:0;height:1px;">&nbsp;</td></tr></table></td></tr>
<tr><td class="pad" style="padding:24px 40px 48px;">
<p style="margin:0;font-family:${FONT};font-size:12px;line-height:18px;color:${COLORS.text};">${escapeHtml(reason)}</p>
${unsubscribe}
<p style="margin:12px 0 0;font-family:${FONT};font-size:12px;line-height:18px;color:${COLORS.text};"><a href="${SITE_URL}" style="color:${COLORS.text};text-decoration:none;">LEON · leon.direct</a></p>
</td></tr>`
}

function renderHtml(content: EmailContent, posters: EmailPoster[], button: { label: string; href: string }, unsubscribeUrl: string | null): string {
  const title = content.title.toLocaleUpperCase('fr-FR')
  // Filler after the preheader, so the inbox does not show the start of the body after it
  const filler = '&#847;&zwnj;&nbsp;'.repeat(60)

  return `<!DOCTYPE html>
<html lang="fr" dir="ltr" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${escapeHtml(content.title)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
:root { color-scheme: dark; supported-color-schemes: dark; }
body { margin: 0 !important; padding: 0 !important; width: 100% !important; background-color: ${COLORS.page}; }
table { border-collapse: collapse; mso-table-lspace: 0; mso-table-rspace: 0; }
img { -ms-interpolation-mode: bicubic; }
a { text-decoration: none; }
@media only screen and (max-width: 520px) {
  .pad { padding-left: 20px !important; padding-right: 20px !important; }
  .grid { padding-left: ${20 - GUTTER}px !important; padding-right: ${20 - GUTTER}px !important; padding-top: 32px !important; }
  .poster { width: 50% !important; max-width: 50% !important; }
  .title { font-size: 26px !important; line-height: 31px !important; }
  .top { padding-top: 32px !important; }
  .title-row { padding-top: 44px !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background-color:${COLORS.page};" bgcolor="${COLORS.page}">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${COLORS.page};opacity:0;">${escapeHtml(content.preheader)}${filler}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.page}" style="background-color:${COLORS.page};">
<tr><td align="center" style="padding:0;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.page}" style="max-width:600px;margin:0 auto;background-color:${COLORS.page};">
<tr><td class="pad top" style="padding:44px 40px 0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;letter-spacing:0.18em;color:${COLORS.strong};"><a href="${SITE_URL}" style="color:${COLORS.strong};text-decoration:none;">LEON</a></td>
<td width="4" style="font-size:0;line-height:0;">&nbsp;</td>
<td valign="bottom" style="padding-bottom:5px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="6" height="6" bgcolor="${COLORS.rust}" style="width:6px;height:6px;background-color:${COLORS.rust};font-size:0;line-height:0;">&nbsp;</td></tr></table></td>
</tr></table>
</td></tr>
<tr><td class="pad title-row" style="padding:64px 40px 0;">
<h1 class="title" style="margin:0;font-family:${DISPLAY_FONT};font-size:34px;line-height:40px;font-weight:900;letter-spacing:0.02em;color:${COLORS.strong};">${escapeHtml(title)}</h1>
</td></tr>
<tr><td class="pad" style="padding:20px 40px 0;">
<p style="margin:0;font-family:${FONT};font-size:16px;line-height:26px;color:${COLORS.text};">${escapeHtml(content.intro)}</p>
</td></tr>
${posterGrid(posters)}
${buttonRow(button)}
${footerRow(content.reason, unsubscribeUrl)}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>
`
}

function renderText(content: EmailContent, posters: EmailPoster[], button: { label: string; href: string }, unsubscribeUrl: string | null): string {
  const lines: string[] = ['LEON', '', content.title, '', content.intro, '']

  for (const poster of posters) {
    lines.push(poster.year ? `${poster.title} (${poster.year})` : poster.title)
    lines.push(poster.href)
    lines.push('')
  }

  lines.push(`${button.label} : ${button.href}`, '', '—', content.reason)
  if (unsubscribeUrl) lines.push(`Se désabonner du résumé du vendredi : ${unsubscribeUrl}`)
  lines.push(`LEON · ${SITE_URL}`)

  return `${lines.join('\n')}\n`
}

/**
 * Build the HTML and plain-text versions of an email.
 * Links outside leon.direct and pictures outside TMDB are left out.
 */
export function renderEmail(content: EmailContent): RenderedEmail {
  const posters = keptPosters(content.posters)
  const button = content.button && isLeonLink(content.button.href) && content.button.label.trim()
    ? content.button
    : DEFAULT_BUTTON
  const unsubscribeUrl = content.unsubscribeUrl && isLeonLink(content.unsubscribeUrl) ? content.unsubscribeUrl : null

  return {
    html: renderHtml(content, posters, button, unsubscribeUrl),
    text: renderText(content, posters, button, unsubscribeUrl),
  }
}
