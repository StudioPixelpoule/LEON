/**
 * « Ma liste »: what can be put in it, shared by the favorites routes and the
 * pages. A favorite is a row of the favorites table: (user_id, media_id,
 * media_type), where media_type says which table media_id points to: a film
 * (media) or a series (series).
 */

/** The two kinds of titles a user can put in « Ma liste » */
export const FAVORITE_TYPES = ['movie', 'series'] as const
export type FavoriteType = (typeof FAVORITE_TYPES)[number]

/** Read filter of GET /api/favorites: one kind, or both mixed */
export type FavoriteListFilter = FavoriteType | 'all'

/**
 * The kind of a favorite as sent by the client, or null when it is not one
 * LEON knows. Absent means a film, as before series could be added.
 */
export function parseFavoriteType(value: unknown): FavoriteType | null {
  if (value === undefined || value === null || value === '') return 'movie'
  return (FAVORITE_TYPES as readonly unknown[]).includes(value) ? (value as FavoriteType) : null
}

/** The read filter of the list, or null when it is not one LEON knows. Absent means films only. */
export function parseFavoriteListFilter(value: string | null): FavoriteListFilter | null {
  if (value === 'all') return 'all'
  return parseFavoriteType(value)
}

/** Fields shared by every item of « Ma liste » */
interface FavoriteItemBase {
  id: string
  title: string
  original_title: string | null
  year: number | null
  poster_url: string | null
  backdrop_url: string | null
  overview: string | null
  genres: string[]
  rating: number | null
  tmdb_id: number | null
  trailer_url: string | null
  favorite_id: string
  favorited_at: string | null
}

/** A film of « Ma liste » (the fields the film sheet reads) */
export interface FavoriteMovieItem extends FavoriteItemBase {
  media_type: 'movie'
  duration: number | null
  formatted_runtime: string | null
  file_size: string | null
  quality: string | null
  release_date: string | null
  vote_count: number | null
  tagline: string | null
  pcloud_fileid: string
}

/** A series of « Ma liste » (the fields of a series card and of its sheet) */
export interface FavoriteSeriesItem extends FavoriteItemBase {
  media_type: 'series'
  first_air_date: string | null
}

export type FavoriteItem = FavoriteMovieItem | FavoriteSeriesItem

/** Year of a date as the database keeps it ("2019-04-14"), or null */
export function yearOf(date: string | null | undefined): number | null {
  if (!date) return null
  const year = Number.parseInt(date.slice(0, 4), 10)
  return Number.isFinite(year) && year > 0 ? year : null
}

/** Most recently added first; titles without a date go last */
export function compareFavoritedLatestFirst(a: { favorited_at: string | null }, b: { favorited_at: string | null }): number {
  const time = (value: string | null) => {
    const parsed = value ? Date.parse(value) : Number.NaN
    return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed
  }
  const ta = time(a.favorited_at)
  const tb = time(b.favorited_at)
  if (ta === tb) return 0
  return tb > ta ? 1 : -1
}
