/**
 * Hook partagé : useContinueWatching
 * Gère le chargement et la suppression des médias en cours de visionnage.
 * Utilisé par ContinueWatchingRow et ma-liste/page.tsx.
 *
 * Fonctionnalités :
 * - Chargement depuis /api/media/in-progress
 * - Suppression optimiste avec rollback en cas d'erreur
 * - Filtrage par type (films, épisodes, tous)
 * - loadFailure: why the last load failed, so that a page tells a failed load
 *   from an empty list (ALERTES-2)
 */

import { useState, useCallback, useRef } from 'react'
import type { GroupedMedia } from '@/app/api/media/grouped/route'
import { sessionFetch } from '@/lib/session-client'
import { describeLoadFailure, type LoadFailure } from '@/lib/incidents/page'

export interface MediaWithProgress extends GroupedMedia {
  position: number
  saved_duration: number | null
  progress_percent: number
  playback_updated_at: string
  content_type?: 'movie' | 'episode'
  subtitle?: string
  series_id?: string
  season_number?: number
  episode_number?: number
}

export type ContinueWatchingFilter = 'all' | 'movies' | 'episodes'

interface UseContinueWatchingOptions {
  userId: string | null | undefined
  filter?: ContinueWatchingFilter
}

interface UseContinueWatchingReturn {
  media: MediaWithProgress[]
  loading: boolean
  /** Why the last load failed; null when it did not */
  loadFailure: LoadFailure | null
  /** Charger/rafraîchir les données. `silent` = pas de loading state. */
  refresh: (silent?: boolean) => Promise<void>
  /** Supprimer un élément (optimiste avec rollback) */
  remove: (mediaId: string) => Promise<void>
}

export function useContinueWatching({
  userId,
  filter = 'all'
}: UseContinueWatchingOptions): UseContinueWatchingReturn {
  const [media, setMedia] = useState<MediaWithProgress[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null)
  const deletedIdsRef = useRef<Set<string>>(new Set())
  const isMountedRef = useRef(true)

  // Garder isMounted à jour
  // (le composant parent doit appeler refresh dans un useEffect pour déclencher le chargement)

  const applyFilter = useCallback((items: MediaWithProgress[]): MediaWithProgress[] => {
    let filtered = items
    if (filter === 'movies') {
      filtered = items.filter(m => m.content_type !== 'episode')
    } else if (filter === 'episodes') {
      filtered = items.filter(m => m.content_type === 'episode')
    }

    // Exclure les éléments supprimés localement
    if (deletedIdsRef.current.size > 0) {
      filtered = filtered.filter(m => !deletedIdsRef.current.has(m.id))
    }

    return filtered
  }, [filter])

  const refresh = useCallback(async (silent = false) => {
    if (!userId) return

    const route = '/api/media/in-progress'
    let status: number | null = null
    try {
      if (!silent) setLoading(true)
      const response = await sessionFetch(route)
      status = response.status

      if (!response.ok) {
        console.error(`[CONTINUE] Erreur API: ${response.status}`)
        setLoadFailure(describeLoadFailure(route, response.status, null))
        return
      }

      const data = await response.json()

      if (!data.success) {
        setLoadFailure(describeLoadFailure(route, response.status, new Error('réponse sans succès')))
      } else {
        const allItems = data.media as MediaWithProgress[]
        setMedia(applyFilter(allItems))
        setLoadFailure(null)

        // Nettoyer les IDs supprimés qui ont bien été pris en compte côté serveur
        if (deletedIdsRef.current.size > 0) {
          const serverIds = new Set(allItems.map(m => m.id))
          for (const deletedId of deletedIdsRef.current) {
            if (!serverIds.has(deletedId)) {
              deletedIdsRef.current.delete(deletedId)
            }
          }
        }
      }
    } catch (error) {
      console.error('[CONTINUE] Erreur chargement:', error)
      setLoadFailure(describeLoadFailure(route, status, error))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [userId, applyFilter])

  const remove = useCallback(async (mediaId: string) => {
    if (!userId) return

    // Suppression optimiste
    deletedIdsRef.current.add(mediaId)
    setMedia(prev => prev.filter(m => m.id !== mediaId))

    try {
      const params = new URLSearchParams({ mediaId })
      const response = await sessionFetch(`/api/playback-position?${params.toString()}`, {
        method: 'DELETE',
      })

      if (!response.ok) {
        console.error(`[CONTINUE] Erreur suppression: ${response.status}`)
        // Rollback
        deletedIdsRef.current.delete(mediaId)
        refresh(true)
      }
    } catch (error) {
      console.error('[CONTINUE] Erreur réseau suppression:', error)
      // Rollback
      deletedIdsRef.current.delete(mediaId)
      refresh(true)
    }
  }, [userId, refresh])

  return { media, loading, loadFailure, refresh, remove }
}
