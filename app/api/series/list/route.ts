/**
 * API: Liste toutes les séries avec leurs épisodes
 * GET /api/series/list
 * Optimisé avec cache et requête unique
 *
 * Answers carry a weak ETag (lib/http/catalog-etag.ts): the browser keeps the
 * list and gets a 304 without a body while nothing has changed.
 * `nocache=true` (skip server memory) is honoured for administrators only and
 * silently ignored for everyone else. The memory is emptied by the same events
 * as the movie list (lib/cache-invalidation.ts).
 */

import { NextResponse } from 'next/server'
import { requireAuth, authErrorResponse, isAdminUser } from '@/lib/api-auth'

// Forcer le rendu dynamique (évite le prerendering statique)
export const dynamic = 'force-dynamic'
import { createSupabaseAdmin } from '@/lib/supabase'
import { getLastInvalidation } from '@/lib/cache-invalidation'
import { catalogResponse, computeCatalogEtag, createEtagMemo } from '@/lib/http/catalog-etag'
import { isPlayable, latestEpisodeAvailableAt } from '@/lib/availability'
import { withAvailabilityColumn } from '@/lib/availability-store'

// Cache en mémoire côté serveur (5 minutes)
interface CachedSeries {
  data: any[]
  timestamp: number
}
let seriesCache: CachedSeries | null = null
const CACHE_DURATION = 5 * 60 * 1000 // 5 minutes
// ETag of the answer served from the current memory
const etagMemo = createEtagMemo()
// No parameter changes the series list: the ETag only depends on its content
const ETAG_PARAMS = {}

export async function GET(request: Request) {
  // Signed-in users only
  const authResult = await requireAuth(request)
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }

  try {
    const supabase = createSupabaseAdmin()
    const { searchParams } = new URL(request.url)
    // Admin-only switch: ignored for other users rather than refused
    const noCache = isAdminUser(authResult.user) && searchParams.get('nocache') === 'true'
    const now = Date.now()
    
    // Utiliser le cache si valide (invalidé par actions admin)
    const cacheValid = !noCache && seriesCache 
      && (now - seriesCache.timestamp) < CACHE_DURATION
      && seriesCache.timestamp > getLastInvalidation()
    if (cacheValid && seriesCache) {
      const cache = seriesCache
      const etag = etagMemo.get(cache.timestamp, 'list', () => computeCatalogEtag(ETAG_PARAMS, cache.data))
      return catalogResponse(request, etag, () => ({
        success: true,
        count: cache.data.length,
        series: cache.data,
        cached: true
      }))
    }

    // Requête optimisée : récupérer séries ET épisodes transcodés en une seule requête
    // (with each episode's availability time once the database has it: DISPONIBLE-1)
    const { result: { data: series, error: seriesError }, withAvailability } = await withAvailabilityColumn((withColumn) =>
      supabase
        .from('series')
        .select(`
          *,
          episodes (
            season_number,
            episode_number,
            is_transcoded${withColumn ? ', available_at' : ''}
          )
        `)
        .order('title', { ascending: true })
    )

    if (seriesError) {
      console.error('Erreur récupération séries:', seriesError)
      return NextResponse.json(
        { error: 'Erreur lors de la récupération des séries' },
        { status: 500 }
      )
    }

    // Transformer les données — affichage par saison dès qu'un épisode est transcodé
    const seriesWithEpisodes = (series || [])
      .map((serie: any) => {
        const allEpisodes = serie.episodes || []
        if (allEpisodes.length === 0) return null

        // Grouper par saison
        const seasonMap: Record<number, { transcoded: number; total: number }> = {}
        allEpisodes.forEach((ep: any) => {
          const s = ep.season_number
          if (!seasonMap[s]) seasonMap[s] = { transcoded: 0, total: 0 }
          seasonMap[s].total++
          if (isPlayable(ep)) {
            seasonMap[s].transcoded++
          }
        })

        // Saisons visibles : au moins 1 épisode transcodé
        const visibleSeasons = Object.entries(seasonMap)
          .filter(([, counts]) => counts.transcoded > 0)
          .map(([season, counts]) => ({
            season: parseInt(season),
            episodeCount: counts.transcoded,
            total: counts.total,
            complete: counts.transcoded === counts.total
          }))
          .sort((a, b) => a.season - b.season)

        // Saisons sans aucun épisode transcodé
        const pendingSeasons = Object.entries(seasonMap)
          .filter(([, counts]) => counts.transcoded === 0)
          .map(([season, counts]) => ({
            season: parseInt(season),
            ready: 0,
            total: counts.total
          }))

        if (visibleSeasons.length === 0) return null

        const totalReadyEpisodes = visibleSeasons.reduce((acc, s) => acc + s.episodeCount, 0)

        const { episodes: _, ...serieWithoutEpisodes } = serie

        return {
          ...serieWithoutEpisodes,
          // When its latest watchable episode became watchable: the order of « Récemment ajoutées »
          ...(withAvailability ? { latest_available_at: latestEpisodeAvailableAt(allEpisodes) } : {}),
          seasons: visibleSeasons,
          totalEpisodes: totalReadyEpisodes,
          ...(pendingSeasons.length > 0 ? { pendingSeasons } : {})
        }
      })
      .filter((serie: any) => serie !== null)
    
    // Mettre à jour le cache
    seriesCache = {
      data: seriesWithEpisodes,
      timestamp: now
    }

    const etag = etagMemo.get(now, 'list', () => computeCatalogEtag(ETAG_PARAMS, seriesWithEpisodes))
    return catalogResponse(request, etag, () => ({
      success: true,
      count: seriesWithEpisodes.length,
      series: seriesWithEpisodes,
      cached: false
    }))

  } catch (error) {
    console.error('Erreur API series list:', error)
    return NextResponse.json(
      { error: 'Erreur serveur' },
      { status: 500 }
    )
  }
}




