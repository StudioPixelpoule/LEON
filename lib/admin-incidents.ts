/**
 * The incidents not settled yet, as the admin dashboard shows them
 * (ALERTES-3). Pure: from the rows of the incidents table to one group per
 * title and kind of problem, and the check of a « Réglé » request. No
 * database, no clock, so every rule is tested on its own.
 *
 * Rules:
 * - a group is one kind of problem for one title (title_key); the incidents
 *   without a title (a page, a refusal on an unknown path) are grouped by
 *   kind alone, their title_key being '';
 * - « membres touchés » counts the distinct members named on the rows; a row
 *   without a member (a server refusal) counts in « fois » only;
 * - the readable title, the link and the technical detail come from the most
 *   recent row that has one: a renamed title shows its last name;
 * - « Réglé » settles the rows of the group up to the newest one shown
 *   (throughId): an incident noted after the list was read stays unsettled,
 *   so the line comes back.
 */

import { isIncidentKind, type IncidentKind } from '@/lib/incidents/kinds'

/** One unsettled row, as the overview route reads it. */
export interface IncidentReading {
  id: number
  kind: IncidentKind
  /** « film:<id> », « episode:<id> » or '' */
  titleKey: string
  titleLabel: string | null
  /** The film (null for an episode, or once the film is removed) */
  mediaId: string | null
  /** The series of an episode (its sheet is the one linked) */
  seriesId: string | null
  userId: string | null
  detail: string | null
  occurredAt: string
}

/** The sheet a group links to. */
export interface IncidentSheet {
  kind: 'film' | 'series'
  id: string
}

export interface IncidentGroup {
  kind: IncidentKind
  titleKey: string
  /** Null for the incidents without a title */
  titleLabel: string | null
  sheet: IncidentSheet | null
  /** Rows of the group */
  count: number
  /** Distinct members named on the rows */
  members: number
  /** ISO date of the newest row */
  lastAt: string
  /** Technical detail of the newest row that has one */
  lastDetail: string | null
  /** Id of the newest row: « Réglé » settles the group up to it */
  lastId: number
}

export interface OverviewIncidents {
  groups: IncidentGroup[]
  /**
   * False when there were more unsettled rows than the route reads: the
   * counts are then lower bounds (« au moins »).
   */
  complete: boolean
}

/** What « Réglé » sends to POST /api/admin/incidents/resolve. */
export interface ResolveRequest {
  kind: IncidentKind
  titleKey: string
  throughId: number
}

/** Same pattern as the check of the incidents table. */
const TITLE_KEY_PATTERN = /^(film|episode):[0-9a-f-]{36}$/

export function isTitleKey(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || TITLE_KEY_PATTERN.test(value))
}

export function incidentGroupKey(group: Pick<IncidentGroup, 'kind' | 'titleKey'>): string {
  return `${group.kind}|${group.titleKey}`
}

function sheetOf(row: IncidentReading): IncidentSheet | null {
  if (row.titleKey.startsWith('film:') && row.mediaId) return { kind: 'film', id: row.mediaId }
  if (row.titleKey.startsWith('episode:') && row.seriesId) return { kind: 'series', id: row.seriesId }
  return null
}

/** The newer of two rows: the later date, then the higher id. */
function isNewer(row: IncidentReading, than: IncidentReading): boolean {
  const at = Date.parse(row.occurredAt)
  const thanAt = Date.parse(than.occurredAt)
  if (at !== thanAt && !Number.isNaN(at) && !Number.isNaN(thanAt)) return at > thanAt
  return row.id > than.id
}

interface Draft {
  rows: IncidentReading[]
  members: Set<string>
}

/** One group per kind and title, the most recent first. */
export function groupIncidents(rows: IncidentReading[]): IncidentGroup[] {
  const drafts = new Map<string, Draft>()
  for (const row of rows) {
    const key = incidentGroupKey(row)
    const draft = drafts.get(key) ?? { rows: [], members: new Set<string>() }
    draft.rows.push(row)
    if (row.userId) draft.members.add(row.userId)
    drafts.set(key, draft)
  }

  const groups: IncidentGroup[] = []
  drafts.forEach((draft) => {
    const ordered = [...draft.rows].sort((a, b) => (isNewer(a, b) ? -1 : isNewer(b, a) ? 1 : 0))
    const newest = ordered[0]
    const withLabel = ordered.find((row) => row.titleLabel?.trim())
    const withSheet = ordered.find((row) => sheetOf(row) !== null)
    const withDetail = ordered.find((row) => row.detail?.trim())
    groups.push({
      kind: newest.kind,
      titleKey: newest.titleKey,
      titleLabel: newest.titleKey ? withLabel?.titleLabel?.trim() ?? null : null,
      sheet: withSheet ? sheetOf(withSheet) : null,
      count: draft.rows.length,
      members: draft.members.size,
      lastAt: newest.occurredAt,
      lastDetail: withDetail?.detail?.trim() ?? null,
      lastId: Math.max(...draft.rows.map((row) => row.id)),
    })
  })

  return groups.sort((a, b) => {
    const difference = Date.parse(b.lastAt) - Date.parse(a.lastAt)
    return Number.isNaN(difference) || difference === 0 ? b.lastId - a.lastId : difference
  })
}

export function computeIncidents(reading: { rows: IncidentReading[]; complete: boolean }): OverviewIncidents {
  return { groups: groupIncidents(reading.rows), complete: reading.complete }
}

/** The body of a « Réglé » request, or null when it is not one. */
export function parseResolveRequest(body: unknown): ResolveRequest | null {
  if (!body || typeof body !== 'object') return null
  const { kind, titleKey, throughId } = body as Record<string, unknown>
  if (!isIncidentKind(kind) || !isTitleKey(titleKey)) return null
  if (typeof throughId !== 'number' || !Number.isSafeInteger(throughId) || throughId <= 0) return null
  return { kind, titleKey, throughId }
}
