/**
 * The closed list of problems LEON notes (ALERTES-1), the same list as the
 * check of the incidents table (supabase/migrations/20261216_incidents.sql),
 * with the sentence the email says for each.
 *
 * Pure module, no server dependency: the browser's report function
 * (lib/incidents/report.ts) and the route use the same list.
 */

export const INCIDENT_KINDS = [
  'playback_start',
  'playback_stopped',
  'segment_missing',
  'audio_track',
  'subtitles',
  'track_list',
  'sheet',
  'page',
  'other',
] as const

export type IncidentKind = (typeof INCIDENT_KINDS)[number]

export type IncidentSource = 'browser' | 'server'

/** What the email says of each problem: a plain sentence, never a code. */
export const INCIDENT_SENTENCES: Record<IncidentKind, string> = {
  playback_start: 'La lecture ne démarre pas',
  playback_stopped: 'La lecture s’est arrêtée en cours de route',
  segment_missing: 'Un morceau de la vidéo est introuvable',
  audio_track: 'La piste de langue choisie ne fonctionne pas',
  subtitles: 'Les sous-titres ne s’affichent pas',
  track_list: 'La liste des langues et des sous-titres ne se charge pas',
  sheet: 'La fiche du titre ne s’affiche pas',
  page: 'Une page ne s’affiche pas',
  other: 'Un message d’erreur s’est affiché',
}

export function isIncidentKind(value: unknown): value is IncidentKind {
  return typeof value === 'string' && (INCIDENT_KINDS as readonly string[]).includes(value)
}

/** Catalogue ids are UUIDs (media.id, episodes.id). */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isCatalogueId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

/** A technical detail longer than this is cut. */
export const MAX_DETAIL_LENGTH = 300

/** The detail on one line, without control characters, cut; null when empty. */
export function cleanDetail(value: unknown, max: number = MAX_DETAIL_LENGTH): string | null {
  if (typeof value !== 'string') return null
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!text) return null
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}
