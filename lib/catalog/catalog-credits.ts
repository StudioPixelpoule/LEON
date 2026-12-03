/**
 * Catalog credits: the cast and director sent to the browser with the movie list.
 *
 * The `media` table stores the raw TMDB credits: up to several hundred cast
 * members per movie, each with a dozen fields, and a director object of
 * eleven fields (or a plain name for movies imported by the file watcher).
 * The screens fed by /api/media/grouped only read:
 *
 * - cast: the first 10 entries for search (films page, SmartSearch), the
 *   first 8 for the movie modal; of the first 8 only `name`, `character` and
 *   `profile_path`, of the 9th and 10th only `name`;
 * - director: its name (films page search, SmartSearch), either the string
 *   itself or the `name` of the object.
 *
 * These pure functions reduce the stored credits to exactly that, so that the
 * movie list stays light without changing what the screens show or find.
 */

/** Leading cast entries whose name search reads (films page and SmartSearch). */
export const CATALOG_CAST_LIMIT = 10

/** Leading cast entries the movie modal shows, with their character and photo. */
export const CATALOG_CAST_DISPLAY_LIMIT = 8

/**
 * A cast member as the catalog screens read it. The first
 * CATALOG_CAST_DISPLAY_LIMIT members carry `character` and `profile_path`
 * (shown by the modal); the following ones, read by search only, carry just
 * their name.
 */
export interface CatalogCastMember {
  name: string
  character?: string | null
  profile_path?: string | null
}

/**
 * The director as the catalog screens read it: a plain name (movies imported
 * by the file watcher store a string) or an object carrying the name (TMDB
 * crew entry). The original shape is kept because the screens already handle
 * both.
 */
export type CatalogDirector = string | { name: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * Reduce stored cast to the leading entries and fields the screens read.
 *
 * The first CATALOG_CAST_LIMIT entries are taken in stored order (the order
 * the screens slice today), then malformed entries are dropped: an entry that
 * is not an object or has no name is skipped by search and could not be
 * shown by the modal. The first CATALOG_CAST_DISPLAY_LIMIT kept members keep
 * their character and photo for the modal, the others only their name.
 * Returns null when the stored value is not an array, which every screen
 * already treats as "no cast".
 */
export function toCatalogCast(rawCast: unknown): CatalogCastMember[] | null {
  if (!Array.isArray(rawCast)) return null

  const cast: CatalogCastMember[] = []
  for (const entry of rawCast.slice(0, CATALOG_CAST_LIMIT)) {
    if (!isRecord(entry)) continue
    const name = nonEmptyString(entry.name)
    if (!name) continue
    if (cast.length < CATALOG_CAST_DISPLAY_LIMIT) {
      cast.push({
        name,
        character: typeof entry.character === 'string' ? entry.character : null,
        profile_path: nonEmptyString(entry.profile_path),
      })
    } else {
      cast.push({ name })
    }
  }
  return cast
}

/**
 * Reduce the stored director to its name, keeping its shape (string or object).
 * Returns null when no usable name is found, which the screens treat as
 * "no director".
 */
export function toCatalogDirector(rawDirector: unknown): CatalogDirector | null {
  if (typeof rawDirector === 'string') {
    return rawDirector.length > 0 ? rawDirector : null
  }
  if (isRecord(rawDirector)) {
    const name = nonEmptyString(rawDirector.name)
    return name ? { name } : null
  }
  return null
}
