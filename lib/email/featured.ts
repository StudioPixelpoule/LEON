/**
 * « Le film de la semaine » of the Friday digest (COURRIELS-2c): pure and
 * safe in the browser, shared by the email, the edition and the admin's
 * Courriel screen, so that all three put the same title forward.
 *
 * - By default LEON puts forward the best rated new title that has a wide
 *   picture (a TMDB backdrop). Equal ratings: the first in the digest's
 *   order. A title without rating comes after every rated one.
 * - Lionel's choice wins, as long as the title is still among the new ones
 *   and has a wide picture; otherwise LEON's choice applies.
 * - No new title with a wide picture: nothing is put forward, and the
 *   email shows its grid alone.
 */

import { isTmdbImageUrl } from '@/lib/images/tmdb-image'
import type { DigestEntry } from './digest'

/** What the choice needs to know of a new title. */
export interface FeatureCandidate {
  /** `film:<id>`, `series:<id>` or `episodes:<seriesId>` */
  key: string
  rating?: number | null
  /** Has a wide picture that the email can show */
  wide: boolean
}

function ratingOf(candidate: FeatureCandidate): number {
  return typeof candidate.rating === 'number' && Number.isFinite(candidate.rating) ? candidate.rating : -1
}

/** LEON's choice: the best rated title with a wide picture, or null when none has one. */
export function defaultFeaturedKey(candidates: readonly FeatureCandidate[]): string | null {
  let best: FeatureCandidate | null = null
  for (const candidate of candidates) {
    if (!candidate.wide) continue
    // Strictly better only: on a tie, the first in the digest's order stays
    if (!best || ratingOf(candidate) > ratingOf(best)) best = candidate
  }
  return best?.key ?? null
}

/** The title put forward: Lionel's choice when it can be shown, else LEON's. */
export function resolveFeaturedKey(candidates: readonly FeatureCandidate[], chosen: string | null | undefined): string | null {
  if (chosen && candidates.some((candidate) => candidate.key === chosen && candidate.wide)) return chosen
  return defaultFeaturedKey(candidates)
}

/** A wide picture the email can show: a TMDB backdrop. */
export function hasWidePicture(url: string | null | undefined): boolean {
  return isTmdbImageUrl(url)
}

/** A new title of the digest as a candidate. */
export function featureCandidate(entry: Pick<DigestEntry, 'kind' | 'id' | 'rating' | 'backdropUrl'>): FeatureCandidate {
  return { key: `${entry.kind}:${entry.id}`, rating: entry.rating ?? null, wide: hasWidePicture(entry.backdropUrl) }
}
