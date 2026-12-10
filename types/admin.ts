/**
 * Types partagés pour l'interface d'administration LEON
 */

// ============================================
// VUES ET SYSTEME
// ============================================

/** View shown by each of the five entries of the admin */
export type AdminView = 'dashboard' | 'library' | 'transcode' | 'people' | 'email'

// ============================================
// TOAST
// ============================================

export type ToastType = 'success' | 'error' | 'info' | 'warning'

export interface Toast {
  id: string
  type: ToastType
  title: string
  message?: string
  leaving?: boolean
}

// ============================================
// UTILISATEURS ADMIN
// ============================================

export interface InProgressItem {
  media_id: string
  title: string
  poster_url: string | null
  media_type: 'movie' | 'episode'
  position: number
  duration: number | null
  progress_percent: number
  updated_at: string
  season_number?: number
  episode_number?: number
  series_title?: string
}

export interface AdminUser {
  id: string
  email: string
  display_name: string | null
  created_at: string
  last_sign_in_at: string | null
  email_confirmed: boolean
  /** Date of the last invitation email, null for accounts that were never invited. */
  invited_at: string | null
  /** Invited, and the person has not chosen a password yet. */
  invitation_pending: boolean
  in_progress_count: number
  completed_count: number
  total_watch_time_minutes: number
  in_progress_items: InProgressItem[]
  /** Address listed in ADMIN_EMAILS (ADMIN-5: never deletable from the admin). */
  is_admin: boolean
  /** The account of the administrator who asked for the list. */
  is_self: boolean
  /** Latest title seen, from playback positions and watch history (null when none). */
  last_watched: LastWatched | null
}

/** Latest title a person watched (ADMIN-5, "Activité" column of Personnes). */
export interface LastWatched {
  /** Film title, or series title for an episode */
  title: string
  /** "S1E3" for an episode, null for a film */
  episode: string | null
  /** ISO date of the position update or of the history line */
  at: string
}

// ============================================
// MEDIATHEQUE
// ============================================

/**
 * One catalogue entry as the Médiathèque detail window shows it
 * (MediaDetailModal, useMediaEdit, useLibraryList).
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

/** One TMDB search result as the poster window shows it (PosterEditModal, LibraryScreen) */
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
