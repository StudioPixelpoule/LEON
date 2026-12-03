/**
 * TMDB image sizing: the single place that decides which TMDB size is
 * requested for each kind of image.
 *
 * Stored URLs look like https://image.tmdb.org/t/p/<size>/<file>.jpg
 * (posters in w500, backdrops in "original"). This module swaps the size
 * segment and leaves every other URL untouched (Supabase uploads, local
 * placeholders, empty or malformed values).
 *
 * Pure module: no React, no Next.js, safe on server and client.
 */

export type TmdbImageKind = 'poster' | 'backdrop' | 'profile' | 'still'

/**
 * Widths requested from TMDB for each kind, smallest first. The last entry is
 * the cap: "original" is never requested.
 * - poster: w780 exists but w500 already covers a 240px card at 2x.
 * - backdrop: full-screen backdrops are capped at w1280 on purpose.
 * - profile: w185 covers every cast photo LEON shows (<= 80px wide at 2x).
 * - still: TMDB lists w92/w185/w300; w500 is what LEON stores today and
 *   TMDB serves it, so dense screens keep today's sharpness.
 */
export const TMDB_WIDTH_LADDERS: Readonly<Record<TmdbImageKind, readonly number[]>> = {
  poster: [92, 154, 185, 342, 500],
  backdrop: [300, 780, 1280],
  profile: [45, 185],
  still: [92, 185, 300, 500],
}

const TMDB_PREFIX = 'https://image.tmdb.org/t/p/'
// <size>/<file> where size is "original", "wNNN" or "hNNN" and file is a single path segment
const TMDB_PATH_RE = /^(original|w\d+|h\d+)(\/[^/?#\s]+\.[A-Za-z0-9]+)$/

export interface ParsedTmdbImageUrl {
  size: string
  filePath: string
}

/** Splits a stored TMDB URL into its size and file path, or null if it is not one. */
export function parseTmdbImageUrl(url: unknown): ParsedTmdbImageUrl | null {
  if (typeof url !== 'string' || !url.startsWith(TMDB_PREFIX)) return null
  const match = TMDB_PATH_RE.exec(url.slice(TMDB_PREFIX.length))
  if (!match) return null
  return { size: match[1], filePath: match[2] }
}

export function isTmdbImageUrl(url: unknown): url is string {
  return parseTmdbImageUrl(url) !== null
}

/**
 * Smallest TMDB width of the kind's ladder that is at least `requestedWidth`,
 * or the ladder's cap when the request is larger. Invalid requests get the cap.
 */
export function pickTmdbWidth(kind: TmdbImageKind, requestedWidth: number): number {
  const ladder = TMDB_WIDTH_LADDERS[kind]
  const cap = ladder[ladder.length - 1]
  if (!Number.isFinite(requestedWidth) || requestedWidth <= 0) return cap
  return ladder.find((w) => w >= requestedWidth) ?? cap
}

/** Replaces the size segment of a TMDB URL; any other URL is returned unchanged. */
export function withTmdbSize(url: string, size: string): string {
  const parsed = parseTmdbImageUrl(url)
  if (!parsed) return url
  return `${TMDB_PREFIX}${size}${parsed.filePath}`
}

/** TMDB URL sized for an image of `kind` rendered `requestedWidth` device pixels wide. */
export function tmdbImageUrl(url: string, kind: TmdbImageKind, requestedWidth: number): string {
  return withTmdbSize(url, `w${pickTmdbWidth(kind, requestedWidth)}`)
}

/** Largest size of the kind (used for full-screen video posters, which are not next/image). */
export function tmdbImageUrlAtCap(url: string, kind: TmdbImageKind): string {
  const ladder = TMDB_WIDTH_LADDERS[kind]
  return withTmdbSize(url, `w${ladder[ladder.length - 1]}`)
}

/** URL of the same image through LEON's /api/proxy-image detour. */
export function proxyImageUrl(url: string): string {
  return `/api/proxy-image?url=${encodeURIComponent(url)}`
}

/**
 * next/image loader for a kind. Receives the width the browser picked from
 * srcset and returns the TMDB URL of the next size up, optionally through
 * the proxy. Non-TMDB sources are returned as they are.
 */
export function createTmdbLoader(
  kind: TmdbImageKind,
  viaProxy = false
): (params: { src: string; width: number }) => string {
  return ({ src, width }) => {
    if (!isTmdbImageUrl(src)) return src
    const sized = tmdbImageUrl(src, kind, width)
    return viaProxy ? proxyImageUrl(sized) : sized
  }
}
