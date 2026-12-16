/**
 * Admin dashboard (ADMIN-2): the French wording of every figure. Pure, so the
 * plurals and sentences are tested without rendering the screen.
 *
 * Tone: sober, no exclamation mark. Numbers start a sentence in words up to
 * twenty ("Trois choses demandent votre attention."); elsewhere they are
 * written in figures with the French thousands separator.
 */

import { REQUESTS_ANCHOR, adminHref, adminLocationForView } from '@/lib/admin-navigation'
import type { IncidentGroup } from '@/lib/admin-incidents'
import { INCIDENT_SENTENCES } from '@/lib/incidents/kinds'
import { torontoDateTime } from '@/lib/incidents/toronto'
import { sheetPath } from '@/lib/sheet-link'
import type {
  CatalogReading,
  FollowUp,
  OverviewTranscode,
  OverviewVolume,
  OverviewWatching,
} from '@/lib/admin-overview'

const FRENCH = 'fr-FR'
const TEBIBYTE = 1024 ** 4
const GIBIBYTE = 1024 ** 3

const WORDS = [
  'zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix',
  'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf', 'vingt',
]

const integerFormat = new Intl.NumberFormat(FRENCH, { maximumFractionDigits: 0 })
const oneDecimalFormat = new Intl.NumberFormat(FRENCH, { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** 2181 → "2 181" (narrow no-break space, as French typesetting wants) */
export function formatCount(value: number): string {
  return integerFormat.format(value)
}

/** 0.92 → "92 %" (built by hand: ICU versions disagree on the space before %) */
export function formatPercent(ratio: number): string {
  return `${formatCount(Math.round(ratio * 100))}\u202f%`
}

/** Number in words up to twenty, in figures beyond; `feminine` gives "une" */
export function numberInWords(value: number, feminine = false): string {
  if (value === 1 && feminine) return 'une'
  return WORDS[value] ?? formatCount(value)
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** French plural: 0 and 1 take the singular */
function plural(count: number, singular: string, pluralForm: string): string {
  return count > 1 ? pluralForm : singular
}

/** "522 films", "1 film", "0 film" */
export function countLabel(count: number, singular: string, pluralForm: string): string {
  return `${formatCount(count)} ${plural(count, singular, pluralForm)}`
}

// ─── Sizes ──────────────────────────────────────────────────────────────────

interface SizeParts {
  number: string
  unit: 'To' | 'Go'
}

/** Volume sizes in binary units, as DSM shows them: "1,2 To", "850 Go" */
function sizeParts(bytes: number): SizeParts {
  if (bytes >= TEBIBYTE) return { number: oneDecimalFormat.format(bytes / TEBIBYTE), unit: 'To' }
  return { number: integerFormat.format(bytes / GIBIBYTE), unit: 'Go' }
}

export function formatSize(bytes: number): string {
  const { number, unit } = sizeParts(bytes)
  return `${number} ${unit}`
}

// ─── Page title and summary ─────────────────────────────────────────────────

export function headline(attentionCount: number): string {
  if (attentionCount <= 0) return 'Tout va bien.'
  if (attentionCount === 1) return 'Une chose demande votre attention.'
  return `${capitalize(numberInWords(attentionCount, true))} choses demandent votre attention.`
}

function viewersClause(activeViewers: number): string {
  if (activeViewers <= 0) return 'personne ne regarde en ce moment'
  if (activeViewers === 1) return 'une personne regarde en ce moment'
  return `${numberInWords(activeViewers, true)} personnes regardent en ce moment`
}

function conversionClause(transcode: OverviewTranscode): string {
  if (transcode.active > 0) {
    const films = transcode.queueSize
    return films === 1
      ? 'un film est en cours de conversion'
      : `${numberInWords(films)} films sont en cours de conversion`
  }
  if (transcode.pending > 0) {
    return transcode.pending === 1
      ? 'un film attend sa conversion'
      : `${numberInWords(transcode.pending)} films attendent leur conversion`
  }
  return "aucune conversion n'est en cours"
}

/** Grey sentence under the title: who is watching, whether a conversion runs */
export function summary(watching: OverviewWatching | null, transcode: OverviewTranscode | null): string {
  const clauses: string[] = []
  if (watching) clauses.push(viewersClause(watching.activeViewers))
  if (transcode) clauses.push(conversionClause(transcode))
  if (clauses.length === 0) return ''
  return `${capitalize(clauses.join(', et '))}.`
}

// ─── Columns ────────────────────────────────────────────────────────────────

export interface ColumnText {
  value: string
  details: string[]
}

export function catalogColumn(catalog: CatalogReading): ColumnText {
  const details = [
    `${countLabel(catalog.series, 'série', 'séries')}, ${countLabel(catalog.episodes, 'épisode', 'épisodes')}`,
  ]
  if (catalog.pendingConversion > 0) {
    details.push(`${formatCount(catalog.pendingConversion)} en attente de conversion`)
  }
  return { value: countLabel(catalog.films, 'film', 'films'), details }
}

export function volumeColumn(volume: OverviewVolume): ColumnText {
  const free = formatSize(volume.availableBytes)
  const used = sizeParts(volume.usedBytes)
  const total = sizeParts(volume.totalBytes)
  // "sur 7,3" when both sizes share their unit, as in the mock-up
  const totalText = used.unit === total.unit ? total.number : `${total.number} ${total.unit}`
  return {
    value: `${free} ${plural(Math.round(volume.availableBytes / GIBIBYTE), 'libre', 'libres')}`,
    details: [`${used.number} ${used.unit} ${plural(Math.round(volume.usedBytes / GIBIBYTE), 'utilisé', 'utilisés')} sur ${totalText}`],
  }
}

export function watchingColumn(watching: OverviewWatching): ColumnText {
  const accounts = watching.accounts <= 0
    ? "Personne n'a de compte"
    : watching.accounts === 1
      ? '1 personne a un compte'
      : `${formatCount(watching.accounts)} personnes ont un compte`
  return { value: countLabel(watching.activeViewers, 'lecture', 'lectures'), details: [accounts] }
}

export function transcodeColumn(transcode: OverviewTranscode): ColumnText {
  const pending = transcode.pending > 0 ? `${formatCount(transcode.pending)} en attente` : 'aucune en attente'
  const failed = transcode.failed > 0 ? countLabel(transcode.failed, 'échec', 'échecs') : 'aucun échec'
  return {
    value: transcode.active > 0 ? `${formatCount(transcode.active)} en cours` : 'Aucune',
    details: [`${pending}, ${failed}`],
  }
}

// ─── "À suivre" list ────────────────────────────────────────────────────────

export const NOTHING_TO_REPORT = 'Rien à signaler'

export interface FollowUpLine {
  key: string
  tone: 'signal' | 'neutral'
  text: string
  action: { label: string; href: string } | null
}

/** Id of the "Demandes" section of the Médiathèque list (ADMIN-4B), defined with the addresses */
export { REQUESTS_ANCHOR }

/** The pending requests are handled at the top of the Médiathèque list, no longer in the former sub-tab */
const REQUESTS_HREF = `${adminHref(adminLocationForView('library'))}#${REQUESTS_ANCHOR}`
const TRANSCODE_HREF = adminHref(adminLocationForView('transcode'))

/** "« A », « B », « C » et 2 autres" */
function quotedTitles(titles: string[], shown = 3): string {
  const quoted = titles.slice(0, shown).map((title) => `« ${title} »`).join(', ')
  const rest = titles.length - shown
  return rest > 0 ? `${quoted} et ${countLabel(rest, 'autre', 'autres')}` : quoted
}

export function followUpLine(followUp: FollowUp): FollowUpLine {
  switch (followUp.kind) {
    case 'pending-requests':
      return {
        key: followUp.kind,
        tone: 'signal',
        text: followUp.count === 1
          ? '1 demande de film en attente'
          : `${formatCount(followUp.count)} demandes de films en attente`,
        action: { label: 'Ouvrir la médiathèque', href: REQUESTS_HREF },
      }
    case 'failed-conversions':
      return {
        key: followUp.kind,
        tone: 'signal',
        text: `${countLabel(followUp.count, 'conversion', 'conversions')} en échec`,
        action: { label: 'Voir la file', href: TRANSCODE_HREF },
      }
    case 'volume-full':
      return {
        key: followUp.kind,
        tone: 'signal',
        text: `Le NAS est plein à ${formatPercent(followUp.usedRatio)}`,
        action: null,
      }
    case 'series-cleanup-refused':
      return {
        key: followUp.kind,
        tone: 'signal',
        text: `Nettoyage des séries suspendu. ${followUp.message}`,
        action: null,
      }
    case 'series-cleanup-ignored':
      return {
        key: followUp.kind,
        tone: 'signal',
        text: `${followUp.titles.length === 1
          ? '1 série laissée de côté'
          : `${formatCount(followUp.titles.length)} séries laissées de côté`} par le nettoyage des doublons, ` +
          `hors du dossier des séries ou sans série principale : ${quotedTitles(followUp.titles)}`,
        action: null,
      }
    case 'conversion-running':
      return {
        key: followUp.kind,
        tone: 'neutral',
        text: `${followUp.title}, ${formatPercent(followUp.progress / 100)}`,
        action: { label: 'Voir la file', href: TRANSCODE_HREF },
      }
  }
}

// ─── Error messages seen by members (ALERTES-3) ─────────────────────────────

export const INCIDENTS_LABEL = 'Messages d’erreur vus par les membres'
export const NO_INCIDENTS = 'Aucun message d’erreur à régler'
export const INCIDENTS_UNAVAILABLE = 'Indisponible pour le moment'
export const RESOLVE_LABEL = 'Réglé'

/** The sentence with a small first letter, to follow « Dune : » (as the email subject) */
function lowerFirst(text: string): string {
  return text.charAt(0).toLocaleLowerCase(FRENCH) + text.slice(1)
}

/** « Dune : la lecture ne démarre pas », the words of the email; the problem alone without a title */
export function incidentText(group: Pick<IncidentGroup, 'kind' | 'titleLabel'>): string {
  const sentence = INCIDENT_SENTENCES[group.kind]
  const title = group.titleLabel?.replace(/\s+/g, ' ').trim()
  return title ? `${title} : ${lowerFirst(sentence)}` : sentence
}

function timesText(count: number): string {
  return `${formatCount(count)} fois`
}

function membersText(members: number): string {
  if (members <= 0) return 'aucun membre identifié'
  return countLabel(members, 'membre', 'membres')
}

/**
 * « 3 fois, 2 membres, la dernière le 16 décembre 2026 à 14 h 32 (heure de
 * Toronto) ». When the route could not read every row, the figures are lower
 * bounds: « au moins 3 fois ».
 */
export function incidentDetails(group: Pick<IncidentGroup, 'count' | 'members' | 'lastAt'>, complete = true): string {
  const atLeast = complete ? '' : 'au moins '
  const parts = [`${atLeast}${timesText(group.count)}`, `${group.members > 0 ? atLeast : ''}${membersText(group.members)}`]
  const last = new Date(group.lastAt)
  if (!Number.isNaN(last.getTime())) {
    const when = `${torontoDateTime(last)} (heure de Toronto)`
    parts.push(group.count === 1 && complete ? when : `la dernière ${when}`)
  }
  return parts.join(', ')
}

/** The sheet of the title, opened over the catalogue; null without a title still in the catalogue */
export function incidentSheetLink(group: Pick<IncidentGroup, 'sheet'>): { label: string; href: string } | null {
  if (!group.sheet) return null
  return { label: 'Voir la fiche', href: sheetPath(group.sheet.kind, group.sheet.id) }
}

/** Name of the « Réglé » button for a screen reader */
export function resolveButtonName(group: Pick<IncidentGroup, 'kind' | 'titleLabel'>): string {
  return `Marquer « ${incidentText(group)} » comme réglé`
}

/** Said after « Réglé » */
export function resolvedNote(group: Pick<IncidentGroup, 'kind' | 'titleLabel'>): string {
  return `« ${incidentText(group)} » est marqué comme réglé.`
}

// ─── Bottom of the navigation column ────────────────────────────────────────

/** "a1b2c3d4e5…" → "a1b2c3d" */
export function shortVersion(version: string): string {
  return /^[0-9a-f]{8,}$/i.test(version) ? version.slice(0, 7) : version
}

/** "en ligne depuis le 6 décembre à 13 h 40" (timeZone for the tests; the browser's by default) */
export function onlineSince(startedAt: string, timeZone?: string): string | null {
  const date = new Date(startedAt)
  if (Number.isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat(FRENCH, {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  return `en ligne depuis le ${part('day')} ${part('month')} à ${Number(part('hour'))} h ${part('minute')}`
}
