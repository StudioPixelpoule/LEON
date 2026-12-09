/**
 * Composant: ContinueWatchingRow
 * Affiche les films ET épisodes en cours de visionnage : affiche avec barre de
 * progression, boutons « i » (fiche) et × (retirer), titre et temps restant
 * sous l'affiche.
 *
 * Optimisations :
 * - Refresh intelligent via document.visibilitychange (pas de polling en arrière-plan)
 * - Suppression optimiste avec rollback propre (sans hack removedIdsRef)
 * - Debounce sur le refresh pour éviter les appels multiples
 */

'use client'

import { useState, useEffect, useRef, useCallback, memo } from 'react'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import PosterRow from '@/components/PosterRow/PosterRow'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import { formatEpisodeLabel, formatRemaining } from '@/lib/media-format'
import { X } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import type { GroupedMedia } from '@/app/api/media/grouped/route'
import styles from './ContinueWatchingRow.module.css'
import { sessionFetch } from '@/lib/session-client'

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
  /** Episodes only: file to play and episode still, as sent by /api/media/in-progress */
  filepath?: string
  still_url?: string | null
}

interface ContinueWatchingRowProps {
  /** Opens the movie details sheet ("i" button, and poster fallback when onMoviePlay is absent) */
  onMovieClick: (movie: GroupedMedia) => void
  /** Resumes the movie directly in the player (poster click) */
  onMoviePlay?: (movie: GroupedMedia) => void
  /** Resumes the episode directly in the player (poster click) */
  onEpisodePlay?: (episode: MediaWithProgress) => void
  /** Opens the series details sheet of the episode ("i" button) */
  onEpisodeInfo?: (episode: MediaWithProgress) => void
  onRefresh: () => void
  refreshKey?: number
  filter?: 'all' | 'movies' | 'episodes'
}

const REFRESH_INTERVAL = 30_000 // 30s entre les refresh automatiques
const DEBOUNCE_DELAY = 500 // Debounce sur le refresh

/** Spoken name of a card: "Series, S1E3 · Episode title" or the movie title */
function itemLabel(item: MediaWithProgress): string {
  return item.content_type === 'episode' && item.subtitle
    ? `${item.title}, ${item.subtitle}`
    : item.title
}

/** Written under the poster: the movie title, or "Series, S1 É3" for an episode */
function captionTitle(item: MediaWithProgress): string {
  return item.content_type === 'episode' && item.season_number && item.episode_number
    ? formatEpisodeLabel(item.title, item.season_number, item.episode_number)
    : item.title
}

/** Poster with its progress bar; the title on a dark ground when it has none */
function ProgressPoster({ item }: { item: MediaWithProgress }) {
  const [failed, setFailed] = useState(false)
  const hasPoster = Boolean(item.poster_url) && !failed

  return (
    <>
      {hasPoster && item.poster_url ? (
        <TmdbImage
          src={item.poster_url}
          kind="poster"
          sizes={IMAGE_SIZES.rowPoster}
          alt=""
          width={240}
          height={360}
          className={styles.posterImage}
          onError={() => setFailed(true)}
        />
      ) : (
        <span className={styles.posterFallback} aria-hidden="true">{item.title}</span>
      )}
      <div className={styles.progressBar} aria-hidden="true">
        <div className={styles.progressFill} style={{ width: `${item.progress_percent}%` }} />
      </div>
    </>
  )
}

function ContinueWatchingRowComponent({
  onMovieClick,
  onMoviePlay,
  onEpisodePlay,
  onEpisodeInfo,
  onRefresh,
  refreshKey,
  filter = 'all'
}: ContinueWatchingRowProps) {
  const [media, setMedia] = useState<MediaWithProgress[]>([])
  const [loading, setLoading] = useState(true)
  const { user } = useAuth()
  const userId = user?.id

  // Ref pour le set d'IDs supprimés localement (suppression optimiste)
  const deletedIdsRef = useRef<Set<string>>(new Set())

  // Refs pour le refresh intelligent
  const lastRefreshRef = useRef<number>(0)
  const refreshTimerRef = useRef<NodeJS.Timeout | null>(null)
  const isMountedRef = useRef(true)

  // Chargement des données avec debounce
  const loadInProgressMedia = useCallback(async (silent = false) => {
    if (!userId || !isMountedRef.current) return

    // Debounce : ne pas rafraîchir si le dernier refresh était il y a moins de DEBOUNCE_DELAY
    const now = Date.now()
    if (silent && now - lastRefreshRef.current < DEBOUNCE_DELAY) return
    lastRefreshRef.current = now

    try {
      if (!silent) setLoading(true)
      const response = await sessionFetch('/api/media/in-progress')

      if (!response.ok) {
        console.error(`[CONTINUE] Erreur API: ${response.status}`)
        return
      }

      const data = await response.json()

      if (!isMountedRef.current) return

      if (data.success) {
        let filtered = data.media as MediaWithProgress[]

        if (filter === 'movies') {
          filtered = filtered.filter(m => m.content_type !== 'episode')
        } else if (filter === 'episodes') {
          filtered = filtered.filter(m => m.content_type === 'episode')
        }

        // Exclure les IDs supprimés localement (le temps que l'API se synchronise)
        if (deletedIdsRef.current.size > 0) {
          filtered = filtered.filter(m => !deletedIdsRef.current.has(m.id))
        }

        setMedia(filtered)

        // Vider les IDs supprimés qui ne sont plus dans la réponse API
        // (la suppression a été prise en compte côté serveur)
        if (deletedIdsRef.current.size > 0) {
          const serverIds = new Set((data.media as MediaWithProgress[]).map(m => m.id))
          for (const deletedId of deletedIdsRef.current) {
            if (!serverIds.has(deletedId)) {
              deletedIdsRef.current.delete(deletedId)
            }
          }
        }
      }
    } catch (error) {
      console.error('[CONTINUE] Erreur chargement médias en cours:', error)
    } finally {
      if (!silent && isMountedRef.current) setLoading(false)
    }
  }, [userId, filter])

  // Chargement initial + refresh quand refreshKey change
  useEffect(() => {
    if (userId) {
      loadInProgressMedia()
    }
  }, [refreshKey, userId, loadInProgressMedia])

  // Refresh intelligent : visibilitychange + intervalle conditionnel
  useEffect(() => {
    if (!userId) return

    // Planifier le prochain refresh automatique
    const scheduleRefresh = () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = setTimeout(() => {
        // Ne rafraîchir que si l'onglet est visible
        if (document.visibilityState === 'visible') {
          loadInProgressMedia(true)
        }
        scheduleRefresh() // Planifier le suivant
      }, REFRESH_INTERVAL)
    }

    // Rafraîchir quand l'utilisateur revient sur l'onglet
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        loadInProgressMedia(true)
        scheduleRefresh() // Redémarrer le timer
      } else {
        // Arrêter le timer quand l'onglet est masqué
        if (refreshTimerRef.current) {
          clearTimeout(refreshTimerRef.current)
          refreshTimerRef.current = null
        }
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    scheduleRefresh()

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current)
        refreshTimerRef.current = null
      }
    }
  }, [userId, loadInProgressMedia])

  // Cleanup au démontage
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  // Suppression optimiste avec rollback propre
  async function handleRemove(mediaId: string, mediaType: string | undefined) {
    if (!userId) return

    console.log(`[REMOVE] Suppression de ${mediaId} (type: ${mediaType}) pour user ${userId}`)

    // Suppression optimiste immédiate
    deletedIdsRef.current.add(mediaId)
    setMedia(prev => prev.filter(m => m.id !== mediaId))

    try {
      const params = new URLSearchParams({ mediaId })
      const response = await sessionFetch(`/api/playback-position?${params.toString()}`, {
        method: 'DELETE',
      })

      if (response.ok) {
        const result = await response.json()
        console.log(`[REMOVE] Supprimé:`, result)
        // L'ID sera retiré de deletedIdsRef au prochain refresh quand l'API
        // confirmera que l'item n'existe plus
      } else {
        // Rollback : l'API a rejeté la suppression
        console.error(`[REMOVE] Erreur API: ${response.status}`)
        deletedIdsRef.current.delete(mediaId)
        loadInProgressMedia(true)
      }
    } catch (error) {
      // Rollback : erreur réseau
      console.error('[REMOVE] Erreur réseau:', error)
      deletedIdsRef.current.delete(mediaId)
      loadInProgressMedia(true)
    }
  }

  // Poster click: resume playback directly
  function handlePlay(item: MediaWithProgress) {
    if (item.content_type === 'episode') {
      if (onEpisodePlay) onEpisodePlay(item)
      else onEpisodeInfo?.(item)
    } else if (onMoviePlay) {
      onMoviePlay(item)
    } else {
      onMovieClick(item)
    }
  }

  // "i" button: open the details sheet (movie or series)
  function handleInfo(item: MediaWithProgress) {
    if (item.content_type === 'episode') {
      onEpisodeInfo?.(item)
    } else {
      onMovieClick(item)
    }
  }

  if (!loading && media.length === 0) return null

  if (loading) {
    return (
      <PosterRow title="Continuer le visionnage" itemCount={0}>
        <p className={styles.loading}>Chargement…</p>
      </PosterRow>
    )
  }

  return (
    <PosterRow title="Continuer le visionnage" itemCount={media.length}>
      {media.map((item) => {
        const remaining = formatRemaining(item.position, item.saved_duration)
        return (
          <div key={item.id} className={styles.card}>
            <div className={styles.poster}>
              {/* Poster button: resumes playback. Sibling of the two round
                  buttons below, never their parent (no nested buttons). */}
              <button
                type="button"
                className={styles.playBtn}
                onClick={() => handlePlay(item)}
                aria-label={`Reprendre la lecture de ${itemLabel(item)}`}
              />

              <ProgressPoster item={item} />

              <div className={styles.actions}>
                {(item.content_type !== 'episode' || onEpisodeInfo) && (
                  <button
                    type="button"
                    className={styles.roundBtn}
                    onClick={() => handleInfo(item)}
                    title="Ouvrir la fiche"
                    aria-label={`Ouvrir la fiche de ${item.title}`}
                  >
                    <span aria-hidden="true">i</span>
                  </button>
                )}
                <button
                  type="button"
                  className={styles.roundBtn}
                  onClick={() => handleRemove(item.id, item.content_type)}
                  title="Retirer de la liste"
                  aria-label={`Retirer ${itemLabel(item)} de la liste`}
                >
                  <X size={18} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className={styles.caption}>
              <span className={styles.captionTitle}>{captionTitle(item)}</span>
              {remaining && <span className={styles.captionRemaining}>{remaining}</span>}
            </div>
          </div>
        )
      })}
    </PosterRow>
  )
}

export default memo(ContinueWatchingRowComponent)
