/**
 * The body of a report sent by the browser to POST /api/incidents
 * (ALERTES-1), checked: a kind of the closed list, at most one title id (a
 * UUID of a film or of an episode), an optional detail, cleaned and cut.
 * Pure.
 */

import { cleanDetail, isCatalogueId, isIncidentKind, type IncidentKind } from './kinds'
import type { TitleLookup } from './store'

export interface ParsedReport {
  kind: IncidentKind
  title: TitleLookup | null
  detail: string | null
}

/** The report, or null when its content is not acceptable. */
export function parseReport(body: unknown): ParsedReport | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const { kind, mediaId, episodeId, detail } = body as Record<string, unknown>
  if (!isIncidentKind(kind)) return null
  if (mediaId !== undefined && mediaId !== null && !isCatalogueId(mediaId)) return null
  if (episodeId !== undefined && episodeId !== null && !isCatalogueId(episodeId)) return null
  if (isCatalogueId(mediaId) && isCatalogueId(episodeId)) return null
  if (detail !== undefined && detail !== null && typeof detail !== 'string') return null

  const title: TitleLookup | null = isCatalogueId(mediaId)
    ? { mediaId }
    : isCatalogueId(episodeId)
      ? { episodeId }
      : null
  return { kind, title, detail: cleanDetail(detail) }
}
