/**
 * When a film or an episode is watchable in LEON, and since when
 * (DISPONIBLE-1). Pure functions only: no database, no disk, no clock, so
 * that the pages, the API routes, the Friday digest and the server jobs share
 * the very same rule.
 *
 * THE RULE: a title is watchable once its conversion is finished, which the
 * database records as `is_transcoded = true` (lib/transcoding/db-sync.ts sets
 * it when the `.done` marker is written, or when a finished folder is found
 * on disk). The catalogue only lists those titles: a file that the browser
 * could read directly (an .mp4, through /api/stream) is still hidden until
 * its conversion ends, so there is no « watchable without conversion » case.
 * `NULL` counts as not watchable, as on the Films and Séries pages.
 *
 * SINCE WHEN: `available_at`, written when the title becomes watchable and
 * emptied when it stops being watchable (lib/availability-store.ts). Before
 * the migration is applied, or for a title not filled yet, the time a list
 * sorts by falls back to `created_at`, the arrival of the file: exactly what
 * LEON did before.
 */

/** The column that says a title is watchable, and the value that means it. */
export const PLAYABLE_COLUMN = 'is_transcoded'
export const PLAYABLE_VALUE = true

/** The column that says since when. */
export const AVAILABLE_AT_COLUMN = 'available_at'

/** The two tables whose rows can be watched: films (media) and episodes. */
export type AvailabilityTable = 'media' | 'episodes'

/** A row as the rule reads it. */
export interface PlayableRow {
  is_transcoded?: boolean | null
}

/** A row as the « latest available » order reads it. */
export interface AvailabilityDates {
  /** When it became watchable; null or absent when unknown */
  available_at?: string | null
  /** When its file reached LEON */
  created_at?: string | null
}

/** The one rule: a film or an episode is watchable once its conversion is finished. */
export function isPlayable(row: PlayableRow): boolean {
  return row.is_transcoded === PLAYABLE_VALUE
}

/**
 * A date read from the database, or null when it is absent or not a date.
 * Read as UTC when it carries no offset: created_at of series and episodes
 * is a timestamp without time zone, written in UTC by the database, while
 * available_at carries its offset. Both must compare on the same clock.
 */
export function parseAvailabilityDate(value: string | null | undefined): Date | null {
  if (!value) return null
  const trimmed = value.trim()
  const hasOffset = /(?:[zZ]|[+-]\d{2}(?::?\d{2})?)$/.test(trimmed)
  const date = new Date(hasOffset ? trimmed : `${trimmed}Z`)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * Since when a title can be watched, as a date: `available_at`, else
 * `created_at` (column not there yet, or title not filled yet). null when
 * neither is known.
 */
export function availableSince(row: AvailabilityDates): Date | null {
  return parseAvailabilityDate(row.available_at) ?? parseAvailabilityDate(row.created_at)
}

/** The same, as an ISO string, for the code that keeps dates as strings. */
export function availableSinceValue(row: AvailabilityDates): string | null {
  return availableSince(row)?.toISOString() ?? null
}

/**
 * « Latest available first »: the order of « Derniers ajouts ». Titles
 * without any date go last; equal dates keep their order (Array.sort is
 * stable), so an equal pair never swaps between two visits.
 */
export function compareLatestAvailableFirst(a: AvailabilityDates, b: AvailabilityDates): number {
  const timeA = availableSince(a)?.getTime() ?? Number.NEGATIVE_INFINITY
  const timeB = availableSince(b)?.getTime() ?? Number.NEGATIVE_INFINITY
  if (timeA === timeB) return 0
  return timeB > timeA ? 1 : -1
}

/** A copy of a list, latest available first. */
export function sortLatestAvailableFirst<T extends AvailabilityDates>(rows: readonly T[]): T[] {
  return [...rows].sort(compareLatestAvailableFirst)
}

/**
 * When a series last gained a watchable episode: the latest `available_at`
 * of its watchable episodes. null when none of them has one (column not there
 * yet, or not filled yet): the series is then ordered by its own arrival.
 */
export function latestEpisodeAvailableAt(episodes: ReadonlyArray<PlayableRow & { available_at?: string | null }>): string | null {
  let latest: Date | null = null
  for (const episode of episodes) {
    if (!isPlayable(episode)) continue
    const date = parseAvailabilityDate(episode.available_at)
    if (date && (!latest || date.getTime() > latest.getTime())) latest = date
  }
  return latest?.toISOString() ?? null
}

/**
 * The time to give a title that was already watchable before LEON kept this
 * information (filling at start-up): the end of its conversion read on disk,
 * else its arrival. Never before its arrival: a film recreated in the
 * database over an old conversion became watchable in LEON when its row was
 * created. null when neither is known.
 */
export function backfilledAvailableAt(finishedOnDisk: Date | null, createdAt: string | null): string | null {
  const created = parseAvailabilityDate(createdAt)
  if (finishedOnDisk && created) {
    return new Date(Math.max(finishedOnDisk.getTime(), created.getTime())).toISOString()
  }
  return (finishedOnDisk ?? created)?.toISOString() ?? null
}
