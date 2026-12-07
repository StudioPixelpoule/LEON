/**
 * One catalogue entry as the Médiathèque detail window shows it
 * (MediaDetailModal, useMediaEdit, useLibraryList). The search hook of the
 * former Bibliothèque sub-tab was removed with that screen (ADMIN-6A).
 */

export interface MediaItem {
  id: string
  title: string
  year?: number
  poster_url?: string
  backdrop_url?: string
  filepath?: string
  type: 'movie' | 'series'
  episode_count?: number
  tmdb_id?: number
  overview?: string
  trailer_url?: string
}
