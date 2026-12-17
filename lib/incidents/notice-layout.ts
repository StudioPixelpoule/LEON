/**
 * The layout of the short notices LEON sends to its administrator
 * (ALERTES-1): an incident, a new version. Same letter as the other emails of
 * LEON (lib/email/template.ts: dark page, « LEON » and its rust square, wide
 * capitals, light pill button, quiet footer), without posters:
 *
 *   1. « LEON » and its rust square
 *   2. a title in wide capitals
 *   3. one or two sentences
 *   4. a few facts, a label and a value per line (Qui, Titre, Problème…)
 *   5. an optional list of links (the pull requests of a new version)
 *   6. an optional technical detail, small
 *   7. the button, an optional second link under it (« Voir dans l'admin »),
 *      then the footer
 *
 * Pure: from a NoticeContent to HTML and plain text. Every text is escaped.
 * The button and the second link go to leon.direct only (a second link
 * elsewhere is left out); the links of the list are built by the caller from
 * known addresses (GitHub's pages of LEON's repository).
 */

import { SITE_URL } from '@/lib/email/config'
import { isLeonLink } from '@/lib/email/links'
import {
  COLORS,
  DISPLAY_FONT,
  FONT,
  buttonRow,
  emailDocument,
  escapeHtml,
  footerNotesRow,
  logoTable,
  ruleRow,
  type RenderedEmail,
} from '@/lib/email/template'

export interface NoticeFact {
  label: string
  value: string
}

export interface NoticeLink {
  text: string
  href: string
}

export interface NoticeContent {
  /** The document's title and the words shown after the subject in the inbox */
  title: string
  preheader: string
  /** One or two sentences under the title */
  paragraphs: string[]
  facts: NoticeFact[]
  /** A heading and links, such as the pull requests of a version */
  list?: { heading: string; links: NoticeLink[]; empty?: string } | null
  /** Small technical words at the end, such as a route's refusal */
  detail?: string | null
  button: { label: string; href: string }
  /** A quieter link under the button, such as « Voir dans l'admin » */
  secondary?: { label: string; href: string } | null
  /** Why this email came */
  reason: string
}

const DEFAULT_BUTTON = { label: 'Ouvrir LEON', href: SITE_URL }
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"

function paragraphRow(text: string, top: number): string {
  return `<tr><td class="pad" style="padding:${top}px 40px 0;">
<p style="margin:0;font-family:${FONT};font-size:16px;line-height:26px;color:${COLORS.text};">${escapeHtml(text)}</p>
</td></tr>`
}

function factsRow(facts: NoticeFact[]): string {
  if (facts.length === 0) return ''
  const lines = facts.map((fact) => `<tr>
<td valign="top" width="110" style="width:110px;padding:6px 12px 6px 0;font-family:${FONT};font-size:14px;line-height:20px;color:${COLORS.text};">${escapeHtml(fact.label)}</td>
<td valign="top" style="padding:6px 0;font-family:${FONT};font-size:15px;line-height:21px;font-weight:500;color:${COLORS.strong};">${escapeHtml(fact.value)}</td>
</tr>`).join('\n')
  return `<tr><td class="pad" style="padding:28px 40px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${lines}
</table>
</td></tr>`
}

function listRows(list: NonNullable<NoticeContent['list']>): string {
  const heading = `<tr><td class="pad" style="padding:32px 40px 0;">
<p style="margin:0;font-family:${FONT};font-size:14px;line-height:20px;font-weight:600;letter-spacing:0.04em;color:${COLORS.strong};">${escapeHtml(list.heading)}</p>
</td></tr>`
  if (list.links.length === 0) {
    return `${heading}\n${list.empty ? paragraphRow(list.empty, 8) : ''}`
  }
  const items = list.links.map((link) => `<p style="margin:8px 0 0;font-family:${FONT};font-size:15px;line-height:22px;color:${COLORS.strong};"><a href="${escapeHtml(link.href)}" style="color:${COLORS.strong};text-decoration:underline;">${escapeHtml(link.text)}</a></p>`).join('\n')
  return `${heading}
<tr><td class="pad" style="padding:4px 40px 0;">
${items}
</td></tr>`
}

function detailRow(detail: string): string {
  return `<tr><td class="pad" style="padding:28px 40px 0;">
<p style="margin:0;font-family:${MONO};font-size:12px;line-height:18px;color:${COLORS.text};word-break:break-word;">${escapeHtml(detail)}</p>
</td></tr>`
}

function secondaryRow(link: { label: string; href: string }): string {
  return `<tr><td class="pad" style="padding:16px 40px 0;">
<p style="margin:0;font-family:${FONT};font-size:14px;line-height:20px;color:${COLORS.text};"><a href="${escapeHtml(link.href)}" style="color:${COLORS.strong};text-decoration:underline;">${escapeHtml(link.label)}</a></p>
</td></tr>`
}

/** Build the HTML and plain-text versions of a notice. */
export function renderNotice(content: NoticeContent): RenderedEmail {
  const button = isLeonLink(content.button.href) && content.button.label.trim() ? content.button : DEFAULT_BUTTON
  const secondary = content.secondary && isLeonLink(content.secondary.href) && content.secondary.label.trim()
    ? content.secondary
    : null
  const title = content.title.toLocaleUpperCase('fr-FR')
  const detail = content.detail?.trim() || null

  const rows = `<tr><td class="pad top" style="padding:44px 40px 0;">
${logoTable()}
</td></tr>
<tr><td class="pad title-row" style="padding:56px 40px 0;">
<h1 class="title" style="margin:0;font-family:${DISPLAY_FONT};font-size:28px;line-height:34px;font-weight:900;letter-spacing:0.02em;color:${COLORS.strong};">${escapeHtml(title)}</h1>
</td></tr>
${content.paragraphs.map((text, index) => paragraphRow(text, index === 0 ? 20 : 12)).join('\n')}
${factsRow(content.facts)}
${content.list ? listRows(content.list) : ''}
${detail ? detailRow(detail) : ''}
<tr><td style="padding:24px 0 0;font-size:0;line-height:0;">&nbsp;</td></tr>
${buttonRow(button)}
${secondary ? secondaryRow(secondary) : ''}
${ruleRow(48)}
${footerNotesRow(content.reason, null)}`

  const html = emailDocument({ title: content.title, preheader: content.preheader, rows })

  const lines: string[] = ['LEON', '', content.title, '', ...content.paragraphs.flatMap((text) => [text, '']), '']
  for (const fact of content.facts) lines.push(`${fact.label} : ${fact.value}`)
  if (content.facts.length > 0) lines.push('')
  if (content.list) {
    lines.push(content.list.heading)
    if (content.list.links.length === 0 && content.list.empty) lines.push(content.list.empty)
    for (const link of content.list.links) lines.push(`- ${link.text} : ${link.href}`)
    lines.push('')
  }
  if (detail) lines.push(`Détail technique : ${detail}`, '')
  lines.push(`${button.label} : ${button.href}`)
  if (secondary) lines.push(`${secondary.label} : ${secondary.href}`)
  lines.push('', '—', content.reason, `LEON · ${SITE_URL}`)

  return { html, text: `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n` }
}
