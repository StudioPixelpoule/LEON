/**
 * The warm layout of the Friday digest (COURRIELS-2c), validated by Lionel on
 * a mock-up on 10 December 2026. Pure: from the words and pictures chosen by
 * lib/email/digest-email.ts to HTML and plain text, in this order, on the
 * black page of the identity, 600 px at most:
 *
 *   1. « LEON » and its rust square; the Friday's date on the right
 *   2. « Salut Marie, » and one sentence of welcome
 *   3. « Le film de la semaine », full width: its wide picture darkened at
 *      the bottom, with the small legend, the title in large wide capitals,
 *      « année · durée · ★ note/10 » on it; under it, the summary (its first
 *      sentence brighter) and the light pill « Regarder sur LEON »
 *   4. « Le mot de Lionel », with a rust rule on its left
 *   5. « Aussi arrivés cette semaine »: the other new titles as posters
 *   6. « À découvrir »: one line per title, a 16:9 picture on the left
 *   7. a rule, « Bon visionnage, et à vendredi prochain. », then the footer
 *
 * Mail-client rules are those of lib/email/template.ts (tables, inline
 * styles, Outlook's ghost tables and VML button, absolute pictures with a
 * text alternative and their sizes, links to leon.direct only). The wide
 * picture of the film of the week is a background, so that its title can sit
 * on it: Outlook on Windows draws it with VML, and a client that shows no
 * background keeps the dark cell, on which the title stays readable. Every
 * dark area is also a bgcolor attribute, so a client that forces a light
 * page around the email keeps the letter dark and readable.
 *
 * The welcome, the wide picture with its title, the play button and the
 * paragraphs are exported, unchanged, for the shorter email « Ta demande est
 * arrivée » (lib/email/request-arrived-email.ts, COURRIELS-3).
 */

import { SITE_URL } from './config'
import { isLeonLink, isTmdbImage } from './links'
import {
  COLORS,
  CONTENT_WIDTH,
  DISPLAY_FONT,
  FONT,
  LETTER_WIDTH,
  MAX_DIGEST_POSTERS,
  emailDocument,
  escapeHtml,
  footerNotesRow,
  keptPosters,
  logoTable,
  posterGrid,
  ruleRow,
  type EmailPoster,
  type RenderedEmail,
} from './template'

/** « Le film de la semaine ». */
export interface FeatureBlock {
  title: string
  /** Its sheet on leon.direct */
  href: string
  /** Absolute TMDB address of its wide picture */
  imageUrl: string
  /** Text alternative of the picture */
  imageAlt: string
  /** « LE FILM DE LA SEMAINE » (given in normal case) */
  legend: string
  /** « 2025 · 1h 55min · ★ 7,4/10 », empty when nothing is known */
  meta: string
  /** First sentence of the summary, brighter; may be empty */
  lead: string
  /** The rest of the summary, already cut; may be empty */
  rest: string
  button: { label: string; href: string }
}

/** A line of « À découvrir ». */
export interface DiscoveryLine {
  title: string
  href: string
  /** Absolute TMDB address of a 16:9 picture, or null (dark frame) */
  imageUrl: string | null
  imageAlt: string
  /** « Drame · 2019 · ★ 8,2 » */
  meta: string
}

export interface DigestLayout {
  /** Document title */
  title: string
  preheader: string
  /** « Vendredi 11 décembre » */
  date: string
  /** « Salut Marie, » */
  greeting: string
  intro: string
  feature: FeatureBlock | null
  /** Lionel's word, plain text; null when empty */
  note: { legend: string; text: string } | null
  arrivals: { heading: string; posters: EmailPoster[]; footnote: string | null } | null
  discoveries: { heading: string; intro: string; lines: DiscoveryLine[] } | null
  closing: string
  /** Footer: why this person gets this email */
  reason: string
  unsubscribeUrl: string | null
}

// Picture sizes
const FEATURE_HEIGHT = 338
const DISCOVERY_IMAGE_WIDTH = 120
const DISCOVERY_IMAGE_HEIGHT = 68

/** Wide capitals of Arial Black are about this wide, per em, letter spacing included. */
const DISPLAY_CHAR_EM = 0.8
const PHONE_CONTENT_WIDTH = 335

/**
 * Size of the film's title so that its longest word fits on one line: the
 * site fits its title the same way (useFitTitle). Between `min` and `max`.
 */
export function featureTitleSize(title: string, width: number, min: number, max: number): number {
  const longest = Math.max(1, ...title.split(/\s+/).map((word) => Array.from(word).length))
  return Math.max(min, Math.min(max, Math.floor(width / (longest * DISPLAY_CHAR_EM))))
}

export function legendStyle(color: string = COLORS.strong): string {
  return `margin:0;font-family:${FONT};font-size:12px;line-height:16px;font-weight:600;letter-spacing:0.16em;text-transform:uppercase;color:${color};`
}

function legend(text: string, color?: string): string {
  return `<p style="${legendStyle(color)}">${escapeHtml(text.toLocaleUpperCase('fr-FR'))}</p>`
}

// ─── Rows ────────────────────────────────────────────────────────────────────

function headerRow(date: string): string {
  return `<tr><td class="pad top" style="padding:44px 40px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle">${logoTable()}</td>
<td align="right" valign="middle" style="font-family:${FONT};font-size:13px;line-height:20px;color:${COLORS.text};text-align:right;">${escapeHtml(date)}</td>
</tr></table>
</td></tr>`
}

export function welcomeRows(greeting: string, intro: string): string {
  return `<tr><td class="pad welcome" style="padding:56px 40px 0;">
<h1 style="margin:0;font-family:${FONT};font-size:26px;line-height:34px;font-weight:500;color:${COLORS.strong};">${escapeHtml(greeting)}</h1>
<p style="margin:12px 0 0;font-family:${FONT};font-size:16px;line-height:26px;color:${COLORS.text};">${escapeHtml(intro)}</p>
</td></tr>`
}

/** The rust triangle of the play button, drawn with borders (no emoji, no picture). */
function triangle(): string {
  return `<span style="display:inline-block;width:0;height:0;border-top:6px solid transparent;border-bottom:6px solid transparent;border-left:10px solid ${COLORS.rust};vertical-align:-1px;margin-right:10px;font-size:0;line-height:0;"></span>`
}

export function playButton(button: { label: string; href: string }): string {
  const href = escapeHtml(button.href)
  const label = escapeHtml(button.label)
  return `<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:46px;v-text-anchor:middle;width:230px;" arcsize="50%" strokecolor="${COLORS.buttonOutline}" fillcolor="${COLORS.strong}"><w:anchorlock/><center style="color:${COLORS.page};font-family:Arial,sans-serif;font-size:15px;font-weight:bold;"><span style="color:${COLORS.rust};">&#9654;</span>&nbsp;&nbsp;${label}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr><td bgcolor="${COLORS.strong}" style="border-radius:9999px;background-color:${COLORS.strong};">
<a href="${href}" style="display:inline-block;padding:12px 28px 12px 24px;font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;color:${COLORS.page};text-decoration:none;border:1px solid ${COLORS.buttonOutline};border-radius:9999px;">${triangle()}${label}</a>
</td></tr></table><!--<![endif]-->`
}

export function featureRows(feature: FeatureBlock): string {
  const href = escapeHtml(feature.href)
  const image = escapeHtml(feature.imageUrl)
  const title = escapeHtml(feature.title.toLocaleUpperCase('fr-FR'))
  const size = featureTitleSize(feature.title, CONTENT_WIDTH, 26, 44)
  const lineHeight = Math.round(size * 1.08)
  const meta = feature.meta
    ? `<p style="margin:10px 0 0;font-family:${FONT};font-size:14px;line-height:20px;color:${COLORS.strong};text-shadow:0 1px 8px rgba(0,0,0,0.5);">${escapeHtml(feature.meta)}</p>`
    : ''
  const shadow = 'text-shadow:0 1px 12px rgba(0,0,0,0.55);'
  const gradient = 'background-image:linear-gradient(180deg, rgba(8,9,10,0) 0%, rgba(8,9,10,0.72) 42%, rgba(8,9,10,0.96) 100%);'

  const summary = feature.lead || feature.rest
    ? `<tr><td class="pad" style="padding:24px 40px 0;">
<p style="margin:0;font-family:${FONT};font-size:15px;line-height:24px;color:${COLORS.text};">${feature.lead ? `<span style="color:${COLORS.strong};">${escapeHtml(feature.lead)}</span>` : ''}${feature.lead && feature.rest ? ' ' : ''}${escapeHtml(feature.rest)}</p>
</td></tr>`
    : ''

  return `<tr><td class="feature-top" style="padding:48px 0 0;font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td class="feature" background="${image}" bgcolor="${COLORS.page}" valign="bottom" style="background-color:${COLORS.page};background-image:url(${image});background-position:center center;background-size:cover;background-repeat:no-repeat;">
<!--[if gte mso 9]><v:rect xmlns:v="urn:schemas-microsoft-com:vml" fill="true" stroke="false" style="width:${LETTER_WIDTH}px;height:${FEATURE_HEIGHT}px;"><v:fill type="frame" src="${image}" color="${COLORS.page}" /><v:textbox style="mso-fit-shape-to-text:true" inset="0,0,0,0"><![endif]-->
<div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="feature-space" height="150" style="height:150px;font-size:0;line-height:0;"><a href="${href}" class="feature-space" role="img" aria-label="${escapeHtml(feature.imageAlt)}" title="${escapeHtml(feature.imageAlt)}" style="display:block;height:150px;text-decoration:none;">&nbsp;</a></td></tr>
<tr><td class="pad feature-text" style="padding:48px 40px 28px;${gradient}">
<!--[if mso]><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${COLORS.page}" style="padding:16px 0 0;"><![endif]-->
<p style="${legendStyle()}${shadow}">${escapeHtml(feature.legend.toLocaleUpperCase('fr-FR'))}</p>
<h2 class="feature-title" style="margin:10px 0 0;font-family:${DISPLAY_FONT};font-size:${size}px;line-height:${lineHeight}px;font-weight:900;letter-spacing:0.02em;color:${COLORS.strong};${shadow}"><a href="${href}" style="color:${COLORS.strong};text-decoration:none;">${title}</a></h2>
${meta}
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</div>
<!--[if gte mso 9]></v:textbox></v:rect><![endif]-->
</td></tr>
${summary}
<tr><td class="pad" style="padding:24px 40px 0;">
${playButton(feature.button)}
</td></tr>`
}

/** The phone size of the film's title, computed for this title. */
export function featurePhoneCss(feature: FeatureBlock | null): string {
  if (!feature) return ''
  const size = featureTitleSize(feature.title, PHONE_CONTENT_WIDTH, 22, 32)
  return `  .feature-title { font-size: ${size}px !important; line-height: ${Math.round(size * 1.1)}px !important; }`
}

function noteRows(note: { legend: string; text: string }): string {
  const text = note.text.split('\n').map(escapeHtml).join('<br>')
  return `<tr><td class="pad section" style="padding:48px 40px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="2" bgcolor="${COLORS.rust}" style="width:2px;background-color:${COLORS.rust};font-size:0;line-height:0;">&nbsp;</td>
<td style="padding:2px 0 2px 18px;">
${legend(note.legend)}
<p style="margin:10px 0 0;font-family:${FONT};font-size:15px;line-height:24px;color:${COLORS.strong};">${text}</p>
</td>
</tr></table>
</td></tr>`
}

function headingRow(text: string): string {
  return `<tr><td class="pad section" style="padding:56px 40px 0;">
${legend(text)}
</td></tr>`
}

export function paragraphRow(text: string, top: number, color: string = COLORS.text, size: number = 15): string {
  return `<tr><td class="pad" style="padding:${top}px 40px 0;">
<p style="margin:0;font-family:${FONT};font-size:${size}px;line-height:${Math.round(size * 1.6)}px;color:${color};">${escapeHtml(text)}</p>
</td></tr>`
}

function arrivalRows(arrivals: NonNullable<DigestLayout['arrivals']>, posters: EmailPoster[]): string {
  if (posters.length === 0) return ''
  return `${headingRow(arrivals.heading)}
${posterGrid(posters, { top: 24, titleSize: 13 })}
${arrivals.footnote ? paragraphRow(arrivals.footnote, 0) : ''}`
}

function discoveryPicture(line: DiscoveryLine, href: string): string {
  if (!line.imageUrl) {
    return `<table role="presentation" width="${DISCOVERY_IMAGE_WIDTH}" cellpadding="0" cellspacing="0" border="0"><tr><td width="${DISCOVERY_IMAGE_WIDTH}" height="${DISCOVERY_IMAGE_HEIGHT}" bgcolor="${COLORS.placeholder}" style="width:${DISCOVERY_IMAGE_WIDTH}px;height:${DISCOVERY_IMAGE_HEIGHT}px;background-color:${COLORS.placeholder};border-radius:8px;font-size:0;line-height:0;"><a href="${href}" aria-label="${escapeHtml(line.title)}" style="display:block;height:${DISCOVERY_IMAGE_HEIGHT}px;text-decoration:none;">&nbsp;</a></td></tr></table>`
  }
  return `<a href="${href}" style="text-decoration:none;"><img src="${escapeHtml(line.imageUrl)}" width="${DISCOVERY_IMAGE_WIDTH}" height="${DISCOVERY_IMAGE_HEIGHT}" alt="${escapeHtml(line.imageAlt)}" style="display:block;width:${DISCOVERY_IMAGE_WIDTH}px;height:${DISCOVERY_IMAGE_HEIGHT}px;object-fit:cover;border:0;border-radius:8px;background-color:${COLORS.placeholder};color:${COLORS.text};font-family:${FONT};font-size:11px;"></a>`
}

function discoveryRows(discoveries: NonNullable<DigestLayout['discoveries']>, lines: DiscoveryLine[]): string {
  if (lines.length === 0) return ''
  const rows = lines.map((line, index) => {
    const href = escapeHtml(line.href)
    return `<tr><td class="pad" style="padding:${index === 0 ? 24 : 16}px 40px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="${DISCOVERY_IMAGE_WIDTH}" valign="middle" style="width:${DISCOVERY_IMAGE_WIDTH}px;">${discoveryPicture(line, href)}</td>
<td valign="middle" style="padding:0 0 0 16px;">
<p style="margin:0;font-family:${FONT};font-size:15px;line-height:21px;font-weight:500;color:${COLORS.strong};"><a href="${href}" style="color:${COLORS.strong};text-decoration:none;">${escapeHtml(line.title)}</a></p>
${line.meta ? `<p style="margin:4px 0 0;font-family:${FONT};font-size:13px;line-height:18px;color:${COLORS.text};">${escapeHtml(line.meta)}</p>` : ''}
</td>
</tr></table>
</td></tr>`
  })
  return `${headingRow(discoveries.heading)}
${paragraphRow(discoveries.intro, 12)}
${rows.join('\n')}`
}

// ─── What is kept ────────────────────────────────────────────────────────────

/** The film of the week, when its sheet is on leon.direct and its picture on TMDB. */
function keptFeature(feature: FeatureBlock | null): FeatureBlock | null {
  if (!feature || !feature.title.trim() || !isLeonLink(feature.href) || !isTmdbImage(feature.imageUrl)) return null
  return isLeonLink(feature.button.href) ? feature : { ...feature, button: { ...feature.button, href: feature.href } }
}

function keptLines(lines: DiscoveryLine[]): DiscoveryLine[] {
  return lines
    .filter((line) => line.title.trim() !== '' && isLeonLink(line.href))
    .map((line) => (line.imageUrl === null || isTmdbImage(line.imageUrl) ? line : { ...line, imageUrl: null }))
}

// ─── Plain text ──────────────────────────────────────────────────────────────

function renderText(layout: DigestLayout, kept: Kept): string {
  const lines: string[] = [`LEON · ${layout.date}`, '', layout.greeting, '', layout.intro, '']

  if (kept.feature) {
    const feature = kept.feature
    lines.push(feature.legend.toLocaleUpperCase('fr-FR'), '', feature.title)
    if (feature.meta) lines.push(feature.meta)
    const summary = [feature.lead, feature.rest].filter(Boolean).join(' ')
    if (summary) lines.push('', summary)
    lines.push('', `${feature.button.label} : ${feature.button.href}`, '')
  }

  if (layout.note) lines.push(layout.note.legend.toLocaleUpperCase('fr-FR'), '', ...layout.note.text.split('\n'), '')

  if (layout.arrivals && kept.posters.length > 0) {
    lines.push(layout.arrivals.heading.toLocaleUpperCase('fr-FR'), '')
    for (const poster of kept.posters) {
      lines.push(poster.title)
      const detail = poster.detail?.trim() || (poster.year ? String(poster.year) : '')
      if (detail) lines.push(detail)
      lines.push(poster.href, '')
    }
    if (layout.arrivals.footnote) lines.push(layout.arrivals.footnote, '')
  }

  if (layout.discoveries && kept.lines.length > 0) {
    lines.push(layout.discoveries.heading.toLocaleUpperCase('fr-FR'), '', layout.discoveries.intro, '')
    for (const line of kept.lines) {
      lines.push(line.title)
      if (line.meta) lines.push(line.meta)
      lines.push(line.href, '')
    }
  }

  lines.push('—', '', layout.closing, '', layout.reason)
  if (kept.unsubscribeUrl) lines.push(`Se désabonner du résumé du vendredi : ${kept.unsubscribeUrl}`)
  lines.push(`LEON · ${SITE_URL}`)
  return `${lines.join('\n')}\n`
}

interface Kept {
  feature: FeatureBlock | null
  posters: EmailPoster[]
  lines: DiscoveryLine[]
  unsubscribeUrl: string | null
}

/** The digest's HTML and plain text. Links outside leon.direct and pictures outside TMDB are left out. */
export function renderDigestLayout(layout: DigestLayout): RenderedEmail {
  const kept: Kept = {
    feature: keptFeature(layout.feature),
    posters: keptPosters(layout.arrivals?.posters, MAX_DIGEST_POSTERS),
    lines: keptLines(layout.discoveries?.lines ?? []),
    unsubscribeUrl: layout.unsubscribeUrl && isLeonLink(layout.unsubscribeUrl) ? layout.unsubscribeUrl : null,
  }

  const rows = [
    headerRow(layout.date),
    welcomeRows(layout.greeting, layout.intro),
    kept.feature ? featureRows(kept.feature) : '',
    layout.note ? noteRows(layout.note) : '',
    layout.arrivals ? arrivalRows(layout.arrivals, kept.posters) : '',
    layout.discoveries ? discoveryRows(layout.discoveries, kept.lines) : '',
    ruleRow(56),
    paragraphRow(layout.closing, 32, COLORS.strong),
    footerNotesRow(layout.reason, kept.unsubscribeUrl),
  ].filter(Boolean).join('\n')

  const phoneCss = [
    '  .welcome { padding-top: 40px !important; }',
    '  .feature-top { padding-top: 32px !important; }',
    '  .feature-space { height: 96px !important; }',
    '  .feature-text { padding-top: 40px !important; padding-bottom: 22px !important; }',
    featurePhoneCss(kept.feature),
  ].filter(Boolean).join('\n')

  return {
    html: emailDocument({ title: layout.title, preheader: layout.preheader, rows, phoneCss }),
    text: renderText(layout, kept),
  }
}
