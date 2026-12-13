/**
 * API Route: « Ma liste » (table favorites)
 * GET    - the signed-in user's list: ?type=movie (default), series, or all
 *          (films and series mixed), most recently added first
 * POST   - add a film or a series: { mediaId, mediaType: 'movie' | 'series' }
 * DELETE - remove one: ?mediaId=…&mediaType=movie|series
 *
 * The user always comes from the verified session (a userId sent by the client
 * is ignored), and every query is filtered on that user. Any other kind than
 * a film or a series is refused (400).
 *
 * The list only gives titles that still exist and that can be watched, by the
 * rule of lib/availability.ts: a film once converted, a series once at least
 * one of its episodes is converted (as on the Séries page).
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, authErrorResponse } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'
import { isPlayable, PLAYABLE_COLUMN, PLAYABLE_VALUE } from '@/lib/availability'
import {
  compareFavoritedLatestFirst,
  parseFavoriteListFilter,
  parseFavoriteType,
  yearOf,
  type FavoriteItem,
  type FavoriteMovieItem,
  type FavoriteSeriesItem,
  type FavoriteType,
} from '@/lib/favorites'

// Forcer le rendu dynamique (évite le prerendering statique)
export const dynamic = 'force-dynamic'

const TYPE_ERROR = 'mediaType doit valoir « movie » ou « series »'

/** A row of the favorites table, as read here */
interface FavoriteRow {
  id: string
  media_id: string
  media_type: string | null
  created_at: string | null
}

/** A film row, as read here */
interface MovieRow {
  id: string
  title: string | null
  original_title: string | null
  year: number | null
  duration: number | null
  formatted_runtime: string | null
  file_size: string | null
  quality: string | null
  tmdb_id: number | null
  poster_url: string | null
  backdrop_url: string | null
  overview: string | null
  genres: string[] | null
  release_date: string | null
  rating: number | null
  vote_count: number | null
  tagline: string | null
  trailer_url: string | null
  pcloud_fileid: string | null
}

/** A series row with the conversion state of its episodes, as read here */
interface SeriesRow {
  id: string
  title: string | null
  original_title: string | null
  poster_url: string | null
  backdrop_url: string | null
  overview: string | null
  genres: string[] | null
  rating: number | null
  tmdb_id: number | null
  trailer_url: string | null
  first_air_date: string | null
  episodes: Array<{ is_transcoded: boolean | null }> | null
}

const MOVIE_COLUMNS = 'id, title, original_title, year, duration, formatted_runtime, file_size, quality, tmdb_id, poster_url, backdrop_url, overview, genres, release_date, rating, vote_count, tagline, trailer_url, pcloud_fileid'
const SERIES_COLUMNS = `id, title, original_title, poster_url, backdrop_url, overview, genres, rating, tmdb_id, trailer_url, first_air_date, episodes (${PLAYABLE_COLUMN})`

/** Ids of films and series are UUIDs: anything else cannot match, and would break the whole query */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function serverError(scope: string, error: unknown): NextResponse {
  const message = error instanceof Error ? error.message : (error as { message?: string } | null)?.message ?? 'Erreur inconnue'
  console.error(`[FAVORITES] Erreur ${scope}:`, message)
  return NextResponse.json({ error: 'Erreur serveur', details: message }, { status: 500 })
}

function idsOf(favorites: FavoriteRow[], type: FavoriteType): string[] {
  return Array.from(new Set(
    favorites.filter(f => (f.media_type ?? 'movie') === type).map(f => f.media_id).filter(id => UUID.test(id))
  ))
}

function movieItem(fav: FavoriteRow, movie: MovieRow): FavoriteMovieItem {
  return {
    media_type: 'movie',
    id: movie.id,
    title: movie.title ?? '',
    original_title: movie.original_title ?? null,
    year: movie.year ?? null,
    duration: movie.duration ?? null,
    formatted_runtime: movie.formatted_runtime ?? null,
    file_size: movie.file_size ?? null,
    quality: movie.quality ?? null,
    tmdb_id: movie.tmdb_id ?? null,
    poster_url: movie.poster_url ?? null,
    backdrop_url: movie.backdrop_url ?? null,
    overview: movie.overview ?? null,
    genres: movie.genres ?? [],
    release_date: movie.release_date ?? null,
    rating: movie.rating ?? null,
    vote_count: movie.vote_count ?? null,
    tagline: movie.tagline ?? null,
    trailer_url: movie.trailer_url ?? null,
    pcloud_fileid: movie.pcloud_fileid ?? '',
    favorite_id: fav.id,
    favorited_at: fav.created_at,
  }
}

function seriesItem(fav: FavoriteRow, series: SeriesRow): FavoriteSeriesItem {
  return {
    media_type: 'series',
    id: series.id,
    title: series.title ?? '',
    original_title: series.original_title ?? null,
    year: yearOf(series.first_air_date),
    first_air_date: series.first_air_date ?? null,
    poster_url: series.poster_url ?? null,
    backdrop_url: series.backdrop_url ?? null,
    overview: series.overview ?? null,
    genres: series.genres ?? [],
    rating: series.rating ?? null,
    tmdb_id: series.tmdb_id ?? null,
    trailer_url: series.trailer_url ?? null,
    favorite_id: fav.id,
    favorited_at: fav.created_at,
  }
}

/**
 * GET - the user's list, with what the cards and the sheets need
 */
export async function GET(request: NextRequest) {
  const { user: authUser, error: authError } = await requireAuth(request)
  if (authError || !authUser) return authErrorResponse(authError || 'Non authentifié')

  const filter = parseFavoriteListFilter(request.nextUrl.searchParams.get('type'))
  if (!filter) {
    return NextResponse.json({ error: 'type doit valoir « movie », « series » ou « all »' }, { status: 400 })
  }

  try {
    const supabase = createSupabaseAdmin()

    let favQuery = supabase
      .from('favorites')
      .select('id, media_id, media_type, created_at')
      .eq('user_id', authUser.id)
    if (filter !== 'all') favQuery = favQuery.eq('media_type', filter)
    const { data: favData, error: favError } = await favQuery.order('created_at', { ascending: false })
    if (favError) return serverError('récupération', favError)

    const favorites = (favData ?? []) as FavoriteRow[]
    if (favorites.length === 0) {
      return NextResponse.json({ success: true, favorites: [] })
    }

    const movieIds = idsOf(favorites, 'movie')
    const seriesIds = idsOf(favorites, 'series')

    // Films still in the catalogue and converted
    const movies = new Map<string, MovieRow>()
    if (movieIds.length > 0) {
      const { data, error } = await supabase
        .from('media')
        .select(MOVIE_COLUMNS)
        .in('id', movieIds)
        .eq(PLAYABLE_COLUMN, PLAYABLE_VALUE)
      if (error) return serverError('films', error)
      for (const movie of (data ?? []) as unknown as MovieRow[]) movies.set(movie.id, movie)
    }

    // Series still in the catalogue, with at least one converted episode
    const series = new Map<string, SeriesRow>()
    if (seriesIds.length > 0) {
      const { data, error } = await supabase
        .from('series')
        .select(SERIES_COLUMNS)
        .in('id', seriesIds)
      if (error) return serverError('séries', error)
      for (const serie of (data ?? []) as unknown as SeriesRow[]) {
        if ((serie.episodes ?? []).some(isPlayable)) series.set(serie.id, serie)
      }
    }

    const items: FavoriteItem[] = []
    for (const fav of favorites) {
      const type = fav.media_type ?? 'movie'
      if (type === 'movie') {
        const movie = movies.get(fav.media_id)
        if (movie?.title) items.push(movieItem(fav, movie))
      } else if (type === 'series') {
        const serie = series.get(fav.media_id)
        if (serie?.title) items.push(seriesItem(fav, serie))
      }
    }
    items.sort(compareFavoritedLatestFirst)

    return NextResponse.json({ success: true, favorites: items })
  } catch (error) {
    return serverError('GET', error)
  }
}

/**
 * POST - add a film or a series to the user's list
 */
export async function POST(request: NextRequest) {
  const { user: authUser, error: authError } = await requireAuth(request)
  if (authError || !authUser) return authErrorResponse(authError || 'Non authentifié')

  try {
    const body = (await request.json().catch(() => null)) as { mediaId?: unknown; mediaType?: unknown } | null
    const mediaId = typeof body?.mediaId === 'string' ? body.mediaId : ''
    const mediaType = parseFavoriteType(body?.mediaType)
    const userId = authUser.id // the session's user, never the client's

    if (!mediaId) {
      return NextResponse.json({ error: 'mediaId requis' }, { status: 400 })
    }
    if (!mediaType) {
      return NextResponse.json({ error: TYPE_ERROR }, { status: 400 })
    }

    const supabase = createSupabaseAdmin()

    // Already in the list
    const { data: existing } = await supabase
      .from('favorites')
      .select('id')
      .eq('media_id', mediaId)
      .eq('media_type', mediaType)
      .eq('user_id', userId)
      .limit(1)
      .maybeSingle()

    if (existing) {
      return NextResponse.json({
        success: true,
        action: 'already_exists',
        message: 'Déjà dans les favoris'
      })
    }

    const { data, error } = await supabase
      .from('favorites')
      .insert({ media_id: mediaId, media_type: mediaType, user_id: userId })
      .select()
      .single()

    if (error) return serverError('POST', error)

    console.log(`[FAVORITES] Ajouté à Ma liste: ${mediaType} ${mediaId} (user: ${userId})`)

    return NextResponse.json({ success: true, action: 'added', data })
  } catch (error) {
    return serverError('POST', error)
  }
}

/**
 * DELETE - remove a film or a series from the user's list
 */
export async function DELETE(request: NextRequest) {
  const { user: authUser, error: authError } = await requireAuth(request)
  if (authError || !authUser) return authErrorResponse(authError || 'Non authentifié')

  try {
    const searchParams = request.nextUrl.searchParams
    const mediaId = searchParams.get('mediaId')
    const mediaType = parseFavoriteType(searchParams.get('mediaType'))
    const userId = authUser.id // the session's user, never the client's

    if (!mediaId) {
      return NextResponse.json({ error: 'mediaId requis' }, { status: 400 })
    }
    if (!mediaType) {
      return NextResponse.json({ error: TYPE_ERROR }, { status: 400 })
    }

    const supabase = createSupabaseAdmin()

    const { error } = await supabase
      .from('favorites')
      .delete()
      .eq('media_id', mediaId)
      .eq('media_type', mediaType)
      .eq('user_id', userId)

    if (error) return serverError('DELETE', error)

    console.log(`[FAVORITES] Retiré de Ma liste: ${mediaType} ${mediaId} (user: ${userId})`)

    return NextResponse.json({ success: true, action: 'removed' })
  } catch (error) {
    return serverError('DELETE', error)
  }
}
