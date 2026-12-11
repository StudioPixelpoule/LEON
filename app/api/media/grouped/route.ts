/**
 * API Route: Récupération des médias (films uniquement)
 * Optimisé avec cache côté serveur
 *
 * Answers carry a weak ETag (lib/http/catalog-etag.ts): the browser keeps the
 * list and gets a 304 without a body while nothing has changed.
 * `nocache=true` (skip server memory) and `all=true` (also list movies not
 * converted yet) are honoured for administrators only, and silently ignored
 * for everyone else.
 */

import { NextResponse } from 'next/server'
import type { PostgrestError } from '@supabase/supabase-js'
import { requireAuth, authErrorResponse, isAdminUser } from '@/lib/api-auth'

// Forcer le rendu dynamique (évite le prerendering statique)
export const dynamic = 'force-dynamic'
import { createSupabaseAdmin, type Media } from '@/lib/supabase'
import { getLastInvalidation } from '@/lib/cache-invalidation'
import { catalogResponse, computeCatalogEtag, createEtagMemo } from '@/lib/http/catalog-etag'
import { compareLatestAvailableFirst, PLAYABLE_COLUMN, PLAYABLE_VALUE } from '@/lib/availability'
import { withAvailabilityColumn } from '@/lib/availability-store'
import {
  toCatalogCast,
  toCatalogDirector,
  type CatalogCastMember,
  type CatalogDirector,
} from '@/lib/catalog/catalog-credits'

export interface GroupedMedia {
  id: string
  title: string
  original_title: string | null
  year: number | null
  poster_url: string | null
  backdrop_url: string | null
  overview: string | null
  rating: number | null
  tmdb_id: number | null
  release_date: string | null
  genres: string[] | null
  pcloud_fileid: string
  duration: number | null
  formatted_runtime: string | null
  /** Leading cast members only, reduced to the fields the screens read (see lib/catalog/catalog-credits.ts) */
  movie_cast: CatalogCastMember[] | null
  /** Director name only, as a string or { name } */
  director: CatalogDirector | null
  subtitles: any | null
  quality: string | null
  created_at: string | null
  /** When the film became watchable (DISPONIBLE-1); absent until the migration is applied */
  available_at?: string | null
  trailer_url: string | null
  // Champs optionnels pour la compatibilité avec les séries
  type?: 'movie' | 'tv'
  series_name?: string | null
  media_type?: string | null
  season_count?: number | null
  episode_count?: number | null
}

/** Columns the list reads; available_at is added once the database has it (DISPONIBLE-1). */
const MOVIE_COLUMNS = 'id, title, original_title, year, poster_url, backdrop_url, overview, rating, tmdb_id, release_date, genres, pcloud_fileid, duration, formatted_runtime, movie_cast, director, subtitles, quality, created_at, trailer_url'

type MovieRow = Pick<Media, 'id' | 'title' | 'original_title' | 'year' | 'poster_url' | 'backdrop_url' | 'overview'
  | 'rating' | 'tmdb_id' | 'release_date' | 'genres' | 'pcloud_fileid' | 'duration' | 'formatted_runtime'
  | 'movie_cast' | 'director' | 'subtitles' | 'quality' | 'created_at' | 'trailer_url'> & { available_at?: string | null }

// Cache en mémoire côté serveur (5 minutes)
let cachedMovies: GroupedMedia[] | null = null
let cacheTimestamp = 0
const CACHE_DURATION = 5 * 60 * 1000 // 5 minutes
// ETags of the answers served from the current memory, by parameters
const etagMemo = createEtagMemo()

export async function GET(request: Request) {
  // Signed-in users only
  const authResult = await requireAuth(request)
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }

  try {
    const supabase = createSupabaseAdmin()
    const { searchParams } = new URL(request.url)
    const sortBy = searchParams.get('sort') || 'recent'
    const limit = parseInt(searchParams.get('limit') || '0', 10)
    // Admin-only switches: ignored for other users rather than refused, so that
    // an old link or bookmark keeps working
    const isAdmin = isAdminUser(authResult.user)
    const noCache = isAdmin && searchParams.get('nocache') === 'true'
    const allMedia = isAdmin && searchParams.get('all') === 'true'
    const now = Date.now()

    // Every parameter that shapes the answer, as actually applied: two requests
    // that get the same list share the same ETag (nocache only decides where
    // the list comes from, not what it is)
    const etagParams = {
      type: searchParams.get('type') ?? '',
      sort: sortBy,
      limit: limit > 0 ? limit : 0,
      all: allMedia,
    }
    
    // Utiliser le cache si valide (invalidé par actions admin et fins de conversion)
    const cacheValid = !noCache && !allMedia && cachedMovies 
      && (now - cacheTimestamp) < CACHE_DURATION
      && cacheTimestamp > getLastInvalidation()
    if (cacheValid) {
      let results = [...(cachedMovies || [])]
      
      // Trier si nécessaire
      if (sortBy === 'rating') {
        results.sort((a, b) => (b.rating || 0) - (a.rating || 0))
      } else if (sortBy === 'title') {
        results.sort((a, b) => a.title.localeCompare(b.title))
      }
      
      if (limit > 0) {
        results = results.slice(0, limit)
      }
      
      const etag = etagMemo.get(cacheTimestamp, JSON.stringify(etagParams), () =>
        computeCatalogEtag(etagParams, results)
      )
      return catalogResponse(request, etag, () => ({
        success: true,
        count: results.length,
        media: results,
        cached: true
      }))
    }
    
    // Requête optimisée : seulement les colonnes nécessaires pour l'affichage
    // Filtre is_transcoded : n'affiche que les médias transcodés (sauf si all=true pour l'admin)
    // « recent » means latest available first (DISPONIBLE-1), arrival as a tie-break,
    // and arrival alone while the database has no available_at yet.
    const { result: { data: movies, error }, withAvailability } = await withAvailabilityColumn((withColumn) => {
      const query = supabase
        .from('media')
        .select(withColumn ? `${MOVIE_COLUMNS}, available_at` : MOVIE_COLUMNS)

      if (!allMedia) {
        query.eq(PLAYABLE_COLUMN, PLAYABLE_VALUE)
      }

      if (sortBy === 'recent') {
        if (withColumn) query.order('available_at', { ascending: false, nullsFirst: false })
        query.order('created_at', { ascending: false })
      } else if (sortBy === 'rating') {
        query.order('rating', { ascending: false, nullsFirst: false })
      } else if (sortBy === 'title') {
        query.order('title', { ascending: true })
      }

      if (limit > 0) {
        query.limit(limit)
      }

      return query as unknown as PromiseLike<{ data: MovieRow[] | null; error: PostgrestError | null }>
    })
    
    if (error) {
      console.error('[API] Erreur récupération films:', error)
      return NextResponse.json(
        { error: 'Erreur lors de la récupération des films' },
        { status: 500 }
      )
    }
    
    const results: GroupedMedia[] = movies?.map(movie => ({
      id: movie.id,
      title: movie.title,
      original_title: movie.original_title,
      year: movie.year,
      poster_url: movie.poster_url,
      backdrop_url: movie.backdrop_url,
      overview: movie.overview,
      rating: movie.rating,
      tmdb_id: movie.tmdb_id,
      release_date: movie.release_date,
      genres: movie.genres,
      pcloud_fileid: movie.pcloud_fileid,
      duration: movie.duration,
      formatted_runtime: movie.formatted_runtime,
      movie_cast: toCatalogCast(movie.movie_cast),
      director: toCatalogDirector(movie.director),
      subtitles: movie.subtitles,
      quality: movie.quality,
      created_at: movie.created_at,
      ...(withAvailability ? { available_at: movie.available_at ?? null } : {}),
      trailer_url: movie.trailer_url,
    })) || []

    // The database cannot order by « available_at, else created_at »: the
    // final order is the shared rule, so that memory and database agree
    if (sortBy === 'recent') results.sort(compareLatestAvailableFirst)
    
    // Mettre à jour le cache (derniers disponibles d'abord, par défaut) : seulement avec
    // la liste complète des films visibles. Une liste tronquée (limit) ou incluant
    // les films non convertis (all) servirait sinon de catalogue aux visites suivantes.
    if (!allMedia && limit <= 0) {
      cachedMovies = [...results].sort(compareLatestAvailableFirst)
      cacheTimestamp = now
    }
    
    let finalResults = [...results]
    if (limit > 0) {
      finalResults = finalResults.slice(0, limit)
    }
    
    // Not memoized: this list may not be the one kept in memory (limit, all)
    const etag = computeCatalogEtag(etagParams, finalResults)
    return catalogResponse(request, etag, () => ({
      success: true,
      count: finalResults.length,
      media: finalResults,
      cached: false
    }))
    
  } catch (error) {
    console.error('[API] Erreur API grouped media:', error)
    return NextResponse.json(
      { error: 'Erreur lors de la récupération des médias' },
      { status: 500 }
    )
  }
}
