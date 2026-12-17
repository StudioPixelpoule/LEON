/**
 * The email « un membre a vu un message d'erreur » (ALERTES-1), for Lionel:
 * pure, from what was noted to a subject, HTML and plain text.
 *
 *   Subject   « Dune : la lecture ne démarre pas »
 *   Title     LA LECTURE NE DÉMARRE PAS
 *   Words     who, which title, when (Toronto), how many times today when
 *             there were repetitions before this email
 *   Facts     Qui, Titre, Problème, Heure, Origine
 *   Detail    the short technical detail, small
 *   Button    « Voir la fiche » (the film's sheet, or the series' sheet of an
 *             episode), « Ouvrir LEON » without a title
 *   Link      « Voir dans l'admin », the list of the incidents not settled
 *             yet on the admin dashboard, where « Réglé » is (ALERTES-3)
 */

import { SITE_URL } from '@/lib/email/config'
import { adminIncidentsHref } from '@/lib/admin-navigation'
import { sheetPath } from '@/lib/sheet-link'
import { INCIDENT_SENTENCES, type IncidentKind, type IncidentSource } from './kinds'
import { renderNotice } from './notice-layout'
import type { IncidentTitle } from './store'
import { torontoDate, torontoTime } from './toronto'
import type { RenderedEmail } from '@/lib/email/template'

export interface IncidentEmailInput {
  kind: IncidentKind
  source: IncidentSource
  title: IncidentTitle | null
  /** The member's name; null when unknown or when no member is concerned */
  personName: string | null
  /** Whether a member is concerned at all */
  hasPerson: boolean
  occurredAt: Date
  /** Incidents of this kind and title today, this one included */
  countToday: number
  detail: string | null
}

export interface IncidentEmail extends RenderedEmail {
  subject: string
}

export const INCIDENT_REASON =
  'Tu reçois ce courriel parce que tu es l’administrateur de LEON. Au plus un courriel par titre et par problème chaque jour.'

/** The sentence with a small first letter, to follow « Dune : ». */
function lowerFirst(text: string): string {
  return text.charAt(0).toLocaleLowerCase('fr-FR') + text.slice(1)
}

/** The incidents of the admin dashboard, where Lionel settles them. */
export function incidentAdminUrl(): string {
  return `${SITE_URL}${adminIncidentsHref()}`
}

/** The sheet the email links to: the film, or the series of an episode. */
export function incidentSheetUrl(title: IncidentTitle | null): string | null {
  if (!title) return null
  if (title.kind === 'film' && title.mediaId) return `${SITE_URL}${sheetPath('film', title.mediaId)}`
  if (title.kind === 'episode' && title.seriesId) return `${SITE_URL}${sheetPath('series', title.seriesId)}`
  return null
}

export function incidentSubject(kind: IncidentKind, title: IncidentTitle | null): string {
  const sentence = lowerFirst(INCIDENT_SENTENCES[kind])
  const name = title?.label.replace(/\s+/g, ' ').trim().slice(0, 120) || 'LEON'
  return `${name} : ${sentence}`
}

function whoText(input: IncidentEmailInput): string {
  if (!input.hasPerson) return 'Personne en particulier'
  return input.personName?.trim() || 'Un membre sans nom'
}

function firstSentence(input: IncidentEmailInput, who: string, time: string): string {
  const titlePart = input.title ? ` pour « ${input.title.label} »` : ''
  if (input.source === 'server') {
    return input.hasPerson
      ? `LEON a refusé une demande de lecture de ${who}${titlePart}, à ${time} (heure de Toronto).`
      : `LEON a refusé une demande de lecture${titlePart}, à ${time} (heure de Toronto).`
  }
  return input.hasPerson
    ? `${who} a vu un message d’erreur${titlePart}, à ${time} (heure de Toronto).`
    : `Un message d’erreur s’est affiché${titlePart}, à ${time} (heure de Toronto).`
}

/** « C’est arrivé 3 fois aujourd’hui… », only when there were repetitions. */
export function repetitionSentence(countToday: number): string | null {
  if (countToday <= 1) return null
  return `C’est arrivé ${countToday} fois aujourd’hui pour ce titre et ce problème.`
}

export function buildIncidentEmail(input: IncidentEmailInput): IncidentEmail {
  const sentence = INCIDENT_SENTENCES[input.kind]
  const who = whoText(input)
  const time = torontoTime(input.occurredAt)
  const sheet = incidentSheetUrl(input.title)
  const repetition = repetitionSentence(input.countToday)

  const facts = [
    { label: 'Qui', value: who },
    { label: 'Titre', value: input.title?.label ?? 'Aucun titre en particulier' },
    { label: 'Problème', value: sentence },
    { label: 'Heure', value: `${time}, ${torontoDate(input.occurredAt)} (Toronto)` },
    { label: 'Origine', value: input.source === 'server' ? 'Le serveur de LEON' : 'Le navigateur du membre' },
  ]
  if (repetition) facts.splice(4, 0, { label: 'Aujourd’hui', value: `${input.countToday} fois` })

  const rendered = renderNotice({
    title: sentence,
    preheader: firstSentence(input, who, time),
    paragraphs: [firstSentence(input, who, time), ...(repetition ? [repetition] : [])],
    facts,
    detail: input.detail,
    button: sheet ? { label: 'Voir la fiche', href: sheet } : { label: 'Ouvrir LEON', href: SITE_URL },
    secondary: { label: 'Voir dans l’admin', href: incidentAdminUrl() },
    reason: INCIDENT_REASON,
  })

  return { ...rendered, subject: incidentSubject(input.kind, input.title) }
}
