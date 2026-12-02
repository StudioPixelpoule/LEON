/**
 * Hook pour gérer la progression de visionnage des épisodes
 * Charge les positions et les épisodes terminés en batch (avec support > 50 épisodes)
 * Gestion d'erreur robuste (ne crash pas silencieusement)
 *
 * No cache: every call to loadProgress asks the server again. A position
 * changes each time the player is used, and a finished episode loses its
 * position, so anything kept from an earlier call is stale once the player
 * closes. The episode to offer is chosen by chooseNextEpisode (pure, tested).
 */

import { useState, useCallback, useRef } from 'react'
import type { Episode } from './useSeriesDetails'
import { sessionFetch } from '@/lib/session-client'
import {
  chooseNextEpisode,
  classifyStoredPosition,
  type NextEpisodeAction,
} from '@/lib/series-next-episode'

/** An episode left in the middle */
export interface EpisodeProgress {
  episodeId: string
  position: number
  duration: number
  /** ISO date of the last save of this position */
  updatedAt: string
}

interface UseEpisodeProgressResult {
  /** Episodes with a position in progress */
  episodeProgress: Map<string, EpisodeProgress>
  nextToWatch: Episode | null
  /** 'resume' when nextToWatch has a position in progress, 'start' otherwise */
  nextAction: NextEpisodeAction
  loadProgress: (episodes: Episode[]) => Promise<void>
  getEpisodeProgressPercent: (episodeId: string) => number
  /** True for a finished episode that has not been started again since */
  isEpisodeCompleted: (episodeId: string) => boolean
  formatTimeRemaining: (episodeId: string, runtime?: number) => string
  /** Indique si le chargement a rencontré une erreur */
  hasError: boolean
}

interface BatchPosition {
  currentTime: number
  duration: number | null
  updatedAt: string
}

interface BatchResponse {
  success?: boolean
  positions?: Record<string, BatchPosition>
  completed?: Record<string, { watchedAt: string }>
}

const BATCH_SIZE = 50 // Limite de l'API batch
const DEFAULT_EPISODE_SECONDS = 45 * 60

/**
 * Découpe un tableau en chunks de taille donnée
 */
function chunkArray<T>(array: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size))
  }
  return chunks
}

/** One batch call. Null when it failed: the caller must not take silence for "nothing watched". */
async function fetchChunk(episodeIds: string[]): Promise<BatchResponse | null> {
  try {
    const response = await sessionFetch(`/api/playback-position/batch?mediaIds=${episodeIds.join(',')}`)
    if (!response.ok) {
      throw new Error(`Erreur API batch: ${response.status}`)
    }
    const body = (await response.json()) as BatchResponse
    if (!body.success) {
      throw new Error('Réponse batch invalide')
    }
    return body
  } catch (error) {
    console.error('[EPISODE_PROGRESS] Erreur batch chunk:', error)
    return null
  }
}

function isLater(date: string, than: string | undefined): boolean {
  if (than === undefined) return true
  return (Date.parse(date) || 0) > (Date.parse(than) || 0)
}

/**
 * Gère la progression de visionnage des épisodes d'une série.
 * Charge les positions en batch, avec support pour > 50 épisodes.
 */
export function useEpisodeProgress(userId?: string): UseEpisodeProgressResult {
  const [episodeProgress, setEpisodeProgress] = useState<Map<string, EpisodeProgress>>(new Map())
  const [completedAt, setCompletedAt] = useState<Map<string, string>>(new Map())
  const [nextToWatch, setNextToWatch] = useState<Episode | null>(null)
  const [nextAction, setNextAction] = useState<NextEpisodeAction>('start')
  const [hasError, setHasError] = useState(false)

  // Only the answer to the latest call is applied
  const requestRef = useRef(0)
  // True once a complete answer has been applied
  const hasLoadedRef = useRef(false)

  const loadProgress = useCallback(async (episodes: Episode[]) => {
    const requestId = ++requestRef.current
    setHasError(false)

    try {
      if (episodes.length === 0) {
        setEpisodeProgress(new Map())
        setCompletedAt(new Map())
        setNextToWatch(null)
        setNextAction('start')
        return
      }

      const chunks = chunkArray(episodes.map(ep => ep.id), BATCH_SIZE)
      const results = await Promise.all(chunks.map(fetchChunk))

      // A newer call started meanwhile: its answer is the one to show
      if (requestId !== requestRef.current) return

      const anyError = results.some(result => result === null)
      if (anyError) {
        setHasError(true)
        // A refresh that failed must not erase what the sheet already shows
        if (hasLoadedRef.current) return
      }

      const episodesById = new Map<string, Episode>()
      for (const episode of episodes) episodesById.set(episode.id, episode)

      const progressMap = new Map<string, EpisodeProgress>()
      const completedMap = new Map<string, string>()

      for (const result of results) {
        if (!result) continue

        for (const [episodeId, line] of Object.entries(result.completed ?? {})) {
          if (episodesById.has(episodeId) && isLater(line.watchedAt, completedMap.get(episodeId))) {
            completedMap.set(episodeId, line.watchedAt)
          }
        }

        for (const [episodeId, position] of Object.entries(result.positions ?? {})) {
          const episode = episodesById.get(episodeId)
          if (!episode) continue

          const state = classifyStoredPosition(position.currentTime, position.duration)
          if (state === 'completed') {
            // A position kept past the end (saved before finished episodes
            // were cleared): a finished viewing, dated by its last save
            if (isLater(position.updatedAt, completedMap.get(episodeId))) {
              completedMap.set(episodeId, position.updatedAt)
            }
          } else if (state === 'in-progress') {
            progressMap.set(episodeId, {
              episodeId,
              position: position.currentTime,
              // Only for display when the real duration is unknown
              duration: position.duration || (episode.runtime ? episode.runtime * 60 : DEFAULT_EPISODE_SECONDS),
              updatedAt: position.updatedAt,
            })
          }
        }
      }

      const inProgressAt = new Map<string, string>()
      progressMap.forEach((progress, episodeId) => inProgressAt.set(episodeId, progress.updatedAt))
      const choice = chooseNextEpisode(episodes, inProgressAt, completedMap)

      setEpisodeProgress(progressMap)
      setCompletedAt(completedMap)
      setNextToWatch(choice ? choice.episode : null)
      setNextAction(choice ? choice.action : 'start')
      if (!anyError) hasLoadedRef.current = true
    } catch (error) {
      console.error('[EPISODE_PROGRESS] Erreur chargement progression:', error)
      if (requestId === requestRef.current) setHasError(true)
    }
    // userId is not sent any more (the server reads the session), but a new
    // session must still reload the progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  const isEpisodeCompleted = useCallback((episodeId: string): boolean => {
    // Watched, then started again: the progress in progress is what shows
    return completedAt.has(episodeId) && !episodeProgress.has(episodeId)
  }, [episodeProgress, completedAt])

  const getEpisodeProgressPercent = useCallback((episodeId: string): number => {
    const progress = episodeProgress.get(episodeId)
    if (progress) {
      if (progress.duration === 0) return 0
      return Math.min(100, (progress.position / progress.duration) * 100)
    }
    return completedAt.has(episodeId) ? 100 : 0
  }, [episodeProgress, completedAt])

  const formatTimeRemaining = useCallback((episodeId: string, runtime?: number): string => {
    const progress = episodeProgress.get(episodeId)
    if (!progress) return runtime ? `${runtime} min` : ''

    const remaining = Math.max(0, progress.duration - progress.position)
    const minutes = Math.ceil(remaining / 60)
    return `${minutes} min restantes`
  }, [episodeProgress])

  return {
    episodeProgress,
    nextToWatch,
    nextAction,
    loadProgress,
    getEpisodeProgressPercent,
    isEpisodeCompleted,
    formatTimeRemaining,
    hasError,
  }
}
