/**
 * Admin Courriel screen (COURRIELS-2b): what the screen receives from
 * GET /api/admin/email-digest, what it sends back, and its French sentences.
 * Pure and safe in the browser: no database, no clock (the caller passes the
 * instants), every date shown in Toronto time, the time of the Friday send.
 */

export type EditionStatusView = 'draft' | 'sending' | 'sent' | 'nothing_new' | 'suspended' | 'missed'

import { resolveFeaturedKey } from '@/lib/email/featured'

export interface EditionEntryView {
  /** `film:<id>`, `series:<id>` or `episodes:<seriesId>` */
  key: string
  kind: 'film' | 'series' | 'episodes'
  id: string
  title: string
  year: number | null
  /** Small TMDB poster, or null */
  posterUrl: string | null
  /** « Saison 1 : 3 nouveaux épisodes », « Nouvelle série », « Série » */
  detail: string | null
  /** Added by the administrator from the catalogue */
  pick: boolean
  /** TMDB rating, for « Le film de la semaine » (COURRIELS-2c) */
  rating: number | null
  /** Has a wide picture, so it can be « Le film de la semaine » */
  wide: boolean
  /** Postponed by an earlier week, hence first (COURRIELS-2c) */
  carried?: boolean
}

export interface DiscoveryView {
  kind: 'film' | 'series'
  id: string
  title: string
  year: number | null
  posterUrl: string | null
}

export interface EditionSummaryView {
  sendAt: string
  status: EditionStatusView
  /** When the sending ended (or the edition was closed) */
  completedAt: string | null
  titles: number
  /** People it was meant for */
  recipients: number | null
  sent: number
  refused: number
}

export interface UpcomingEditionView {
  sendAt: string
  status: EditionStatusView
  /** The administrator changed something (order, titles, « À découvrir », word, removals) */
  adjusted: boolean
  note: string
  entries: EditionEntryView[]
  discoveries: DiscoveryView[]
  /** Titles removed in this edition, already saved */
  removedCount: number
  /** Key of the entry the administrator put forward; null: LEON's choice (COURRIELS-2c) */
  featured: string | null
  /** LEON's titles held back for next week, already saved (COURRIELS-2c) */
  postponed: EditionEntryView[]
  /** People it would reach now; null when unknown */
  recipients: number | null
}

export interface DigestScreenView {
  setup: 'ready'
  /** The server's clock when it answered */
  now: string
  edition: UpcomingEditionView
  /** The edition of the latest Friday, while it can still leave or has just left (until Saturday's end) */
  recent: EditionSummaryView | null
  /** LEON's draw for « Autre tirage » */
  pool: DiscoveryView[]
  history: EditionSummaryView[]
}

export type DigestScreenAnswer = DigestScreenView | { setup: 'missing' }

/** What the screen sends to save, preview or send to oneself. */
export interface DigestDraft {
  sendAt: string
  /** Keys of the new titles, in the chosen order (added titles included) */
  order: string[]
  /** Keys of LEON's titles removed since the last save */
  removed: string[]
  /** Keys of titles added from the catalogue (`film:<id>`, `series:<id>`) */
  added: string[]
  discoveries: Array<{ kind: 'film' | 'series'; id: string }>
  note: string
  /** Key of the entry put forward as « Le film de la semaine »; null: LEON's choice */
  featured: string | null
  /** Keys of LEON's titles held back for next week (not removed: announced next week, first) */
  postponed: string[]
}

export interface CatalogueTitleView {
  kind: 'film' | 'series'
  id: string
  title: string
  year: number | null
  posterUrl: string | null
  /** TMDB rating (COURRIELS-2c) */
  rating?: number | null
  /** Has a wide picture: can be « Le film de la semaine » once added */
  wide?: boolean
}

export const NOTE_MAX_LENGTH = 500
export const SETUP_MISSING_MESSAGE =
  'La mise en place du résumé n’est pas terminée : sa table n’existe pas encore dans la base. Rien ne part le vendredi tant qu’elle manque.'
export const EMAIL_FOOTER =
  'Le résumé part le vendredi à 17 h (heure de Toronto), seulement s’il y a du nouveau, aux comptes activés qui ne se sont pas désabonnés. Sans modification de votre part, il part tel que LEON l’a préparé.'

const TIME_ZONE = 'America/Toronto'

const dayFormatter = new Intl.DateTimeFormat('fr-FR', { timeZone: TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long' })
const timeFormatter = new Intl.DateTimeFormat('fr-FR', { timeZone: TIME_ZONE, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
const shortFormatter = new Intl.DateTimeFormat('fr-FR', { timeZone: TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric' })

/** « vendredi 11 décembre » */
export function frenchDay(iso: string): string {
  return dayFormatter.format(new Date(iso))
}

/** « 17 h », « 17 h 02 » */
export function frenchTime(iso: string): string {
  const parts = timeFormatter.formatToParts(new Date(iso))
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0)
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0)
  return minute === 0 ? `${hour} h` : `${hour} h ${String(minute).padStart(2, '0')}`
}

/** « 11 décembre 2026 » */
export function frenchDate(iso: string): string {
  return shortFormatter.format(new Date(iso))
}

export function people(count: number): string {
  return `${count} ${count === 1 ? 'personne' : 'personnes'}`
}

function refusals(count: number): string {
  return count > 0 ? ` (${count} refus)` : ''
}

/** The sentence of the edition being prepared. */
export function upcomingSentence(edition: UpcomingEditionView): string {
  if (edition.status === 'suspended') return 'Suspendu cette semaine.'
  if (edition.status === 'sending') return 'Envoi en cours.'
  if (edition.entries.length === 0) return 'Rien de nouveau cette semaine : pas d’envoi.'
  const when = `${frenchDay(edition.sendAt)} à ${frenchTime(edition.sendAt)}`
  return edition.recipients === null ? `Envoi prévu ${when}.` : `Envoi prévu ${when}, à ${people(edition.recipients)}.`
}

/** The sentence of an edition whose Friday has come. */
export function pastSentence(edition: EditionSummaryView): string {
  switch (edition.status) {
    case 'sent': {
      const at = edition.completedAt ?? edition.sendAt
      return `Envoyé le ${frenchDay(at)} à ${frenchTime(at)} à ${people(edition.sent)}${refusals(edition.refused)}.`
    }
    case 'sending':
    case 'draft':
      return 'Envoi en cours.'
    case 'nothing_new':
      return 'Rien de nouveau cette semaine : pas d’envoi.'
    case 'suspended':
      return 'Suspendu cette semaine.'
    case 'missed':
      return 'Non envoyé : LEON était arrêté. Ses titres seront annoncés la semaine suivante.'
  }
}

export interface Headline {
  strong: string
  soft: string | null
}

/**
 * The top of the screen: the week of the latest Friday while it is recent
 * (sent this Friday, or leaving), then the edition being prepared;
 * otherwise the edition being prepared alone.
 */
export function screenHeadline(view: DigestScreenView): Headline {
  if (view.recent) {
    const next = view.edition.status === 'suspended'
      ? `Le résumé du ${frenchDay(view.edition.sendAt)} est suspendu.`
      : `Le prochain se prépare ci-dessous : ${frenchDay(view.edition.sendAt)} à ${frenchTime(view.edition.sendAt)}.`
    return { strong: pastSentence(view.recent), soft: next }
  }
  const soft = view.edition.status === 'draft' && view.edition.entries.length === 0
    ? `Si un titre devient disponible d’ici ${frenchDay(view.edition.sendAt)} à ${frenchTime(view.edition.sendAt)}, le résumé partira.`
    : null
  return { strong: upcomingSentence(view.edition), soft }
}

const STATUS_LABELS: Record<EditionStatusView, string> = {
  draft: 'En préparation',
  sending: 'Envoi en cours',
  sent: 'Envoyé',
  nothing_new: 'Sans nouveauté',
  suspended: 'Suspendu',
  missed: 'Non envoyé',
}

export function statusLabel(status: EditionStatusView): string {
  return STATUS_LABELS[status]
}

/** « 12 titres », « 1 titre », « — » for an edition that announced nothing. */
export function titlesLabel(count: number): string {
  if (count === 0) return '—'
  return `${count} ${count === 1 ? 'titre' : 'titres'}`
}

/** « 5 personnes », « 5 personnes, 1 refus », « — » when nobody was meant to get it. */
export function deliveryLabel(edition: EditionSummaryView): string {
  if (edition.status !== 'sent' && edition.status !== 'sending') return '—'
  const base = people(edition.sent)
  return edition.refused > 0 ? `${base}, ${edition.refused} refus` : base
}

export function removedLabel(count: number): string {
  return count === 1
    ? 'Un titre retiré cette semaine ne sera plus proposé. « Revenir à la proposition de LEON » le remet.'
    : `${count} titres retirés cette semaine ne seront plus proposés. « Revenir à la proposition de LEON » les remet.`
}

/** Moves an item of a list one place up (-1) or down (+1); the same list when it cannot move. */
export function moveItem<T>(items: readonly T[], index: number, offset: -1 | 1): T[] {
  const target = index + offset
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) return [...items]
  const copy = [...items]
  ;[copy[index], copy[target]] = [copy[target], copy[index]]
  return copy
}

/**
 * The line put forward as « Le film de la semaine » on the screen, as the
 * email will show it: the administrator's choice when it is still there with
 * a wide picture, else LEON's (best rated with a wide picture). Null: the
 * email will show its grid alone.
 */
export function featuredLine(entries: readonly EditionEntryView[], chosen: string | null): string | null {
  return resolveFeaturedKey(entries.map((entry) => ({ key: entry.key, rating: entry.rating, wide: entry.wide })), chosen)
}

/** What « Reporter » and « Retirer » do, said once under the list of new titles. */
export const POSTPONE_HELP =
  '« Reporter » garde le titre pour vendredi prochain, en tête des nouveautés. « Retirer » l’écarte pour de bon : il ne sera plus proposé.'
export const POSTPONE_TOOLTIP = 'Annoncer ce titre vendredi prochain, en tête des nouveautés'
export const REMOVE_TOOLTIP = 'Ne jamais annoncer ce titre'
export const CARRIED_LABEL = 'Reporté de la semaine dernière'

/** « Film de la semaine, choisi par LEON » or « …, choisi par vous ». */
export function featuredLabel(byAdministrator: boolean): string {
  return byAdministrator ? 'Film de la semaine, choisi par vous' : 'Film de la semaine, choisi par LEON'
}

/** Characters of the word, as the server counts them. */
export function noteLength(note: string): number {
  return Array.from(note.replace(/\r\n?/g, '\n').trim()).length
}
