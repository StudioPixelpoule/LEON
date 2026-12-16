/**
 * Hook pour charger les détails d'une série depuis l'API
 * Gère le fetch, le loading state et la sélection de saison
 */

import { useState, useEffect, useCallback } from 'react'
import { sessionFetch } from '@/lib/session-client'
import { describeLoadFailure, type LoadFailure } from '@/lib/incidents/page'

export interface Episode {
  id: string
  season_number: number
  episode_number: number
  title: string
  overview: string
  still_url: string | null
  filepath: string
  air_date: string
  rating: number
  runtime?: number
}

export interface Season {
  season: number
  episodes: Episode[]
}

export interface SeriesDetails {
  id: string
  title: string
  overview: string
  poster_url: string | null
  backdrop_url: string | null
  trailer_url: string | null
  rating: number
  first_air_date: string
  seasons: Season[]
  genres: string[]
  /** Creators (TMDB `created_by`), shown as « Création » */
  created_by?: string[] | null
}

interface UseSeriesDetailsResult {
  seriesDetails: SeriesDetails | null
  loading: boolean
  /** True when the last load failed (network, refusal, series not ready) */
  loadFailed: boolean
  /** Why the last load failed, null when it did not */
  loadFailure: LoadFailure | null
  /** Loads the series again, after a failure */
  reload: () => void
  selectedSeason: number
  setSelectedSeason: (season: number) => void
  currentSeasonData: Season | undefined
  totalEpisodes: number
  year: number | null
  allEpisodes: Episode[]
}

/**
 * Charge les détails d'une série et gère la sélection de saison.
 * 
 * @param seriesId - ID de la série à charger
 * @param onEpisodesLoaded - Callback appelé quand les épisodes sont chargés
 */
export function useSeriesDetails(
  seriesId: string,
  onEpisodesLoaded?: (episodes: Episode[]) => void
): UseSeriesDetailsResult {
  const [seriesDetails, setSeriesDetails] = useState<SeriesDetails | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null)
  const [selectedSeason, setSelectedSeason] = useState(1)

  const loadSeriesDetails = useCallback(async () => {
    const route = `/api/series/${seriesId}`
    let status: number | null = null
    try {
      setLoading(true)
      setLoadFailed(false)
      setLoadFailure(null)
      const response = await sessionFetch(route)
      status = response.status
      const data = await response.json()

      if (data.success) {
        setSeriesDetails(data.serie)
        // Sélectionner la première saison par défaut
        if (data.serie.seasons.length > 0) {
          setSelectedSeason(data.serie.seasons[0].season)

          // Notifier le parent avec tous les épisodes
          const allEps = data.serie.seasons.flatMap((s: Season) => s.episodes)
          onEpisodesLoaded?.(allEps)
        }
      } else {
        console.error(`[SERIES_MODAL] Série non chargée (statut ${response.status})`)
        setLoadFailed(true)
        setLoadFailure(describeLoadFailure(route, response.status, new Error('réponse sans série')))
      }
    } catch (error) {
      console.error('[SERIES_MODAL] Erreur chargement détails série:', error)
      setLoadFailed(true)
      setLoadFailure(describeLoadFailure(route, status, error))
    } finally {
      setLoading(false)
    }
  }, [seriesId, onEpisodesLoaded])

  useEffect(() => {
    loadSeriesDetails()
  }, [loadSeriesDetails])

  const currentSeasonData = seriesDetails?.seasons.find(s => s.season === selectedSeason)
  const totalEpisodes = seriesDetails?.seasons.reduce((acc, s) => acc + s.episodes.length, 0) ?? 0
  const year = seriesDetails?.first_air_date
    ? new Date(seriesDetails.first_air_date).getFullYear()
    : null
  const allEpisodes = seriesDetails?.seasons.flatMap(s => s.episodes) ?? []

  return {
    seriesDetails,
    loading,
    loadFailed,
    loadFailure,
    reload: loadSeriesDetails,
    selectedSeason,
    setSelectedSeason,
    currentSeasonData,
    totalEpisodes,
    year,
    allEpisodes,
  }
}
