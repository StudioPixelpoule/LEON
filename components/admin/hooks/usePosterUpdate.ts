/**
 * One TMDB search result as the poster window shows it (PosterEditModal,
 * LibraryScreen). The poster hook of the former Affiches sub-tab was removed
 * with that screen (ADMIN-6A).
 */

export interface TMDBResult {
  id: number
  title: string
  name?: string
  release_date: string
  first_air_date?: string
  poster_path: string
  overview: string
  vote_average: number
}
