/**
 * Modal Série - Orchestrateur principal
 * Compose les hooks et sous-composants pour afficher détails, saisons et épisodes,
 * dans la même fenêtre que la fiche d'un film (components/Sheet, FRONT-4)
 */

'use client'

import { useState, useCallback, useEffect, useId, useRef } from 'react'
import styles from './SeriesModal.module.css'
import { SheetFrame } from '@/components/Sheet/Sheet'
import { useSheetDialog } from '@/components/Sheet/useSheetDialog'
import SimpleVideoPlayer, { PlayerPreferences, SeasonInfo } from '@/components/SimpleVideoPlayer/SimpleVideoPlayer'
import { useAuth } from '@/contexts/AuthContext'
import { useSeriesDetails } from './hooks/useSeriesDetails'
import { useEpisodeProgress } from './hooks/useEpisodeProgress'
import { useSeriesTrailer } from './hooks/useSeriesTrailer'
import { SeriesHero } from './SeriesHero'
import { SeriesMetadata } from './SeriesMetadata'
import { SeriesEpisodesList } from './SeriesEpisodesList'
import type { Episode } from './hooks/useSeriesDetails'
import { sessionFetch } from '@/lib/session-client'
import { tmdbImageUrlAtCap } from '@/lib/images/tmdb-image'
import { useShownFailureReport } from '@/lib/hooks/useShownFailureReport'

/** Shown in place of the sheet when the series does not load */
export const SERIES_LOAD_ERROR_MESSAGE = 'Cette série ne peut pas être chargée pour l\'instant.'

interface SeriesInput {
  id: string
  title: string
  tmdb_id?: number | null
  trailer_url?: string | null
}

/** What the caller already knows about the episode to resume (an item of /api/media/in-progress) */
export interface KnownEpisode {
  id: string
  filepath?: string
  /** "S1E3 · Episode title" */
  subtitle?: string
  season_number?: number
  episode_number?: number
  still_url?: string | null
  backdrop_url?: string | null
}

interface SeriesModalProps {
  series: SeriesInput
  onClose: () => void
  /**
   * Direct resume: open the player on this episode without showing the
   * details sheet. Closing the player then closes the modal (back to the page).
   */
  autoPlayEpisodeId?: string
  /**
   * Direct resume, with what the caller already knows about the episode:
   * when it holds the file to play, the player opens at once and the series
   * loads behind it (next episode, episodes list).
   */
  autoPlayEpisode?: KnownEpisode
}

/** Enough of an episode to start the player before the series is loaded, or null */
function episodeFromKnown(known: KnownEpisode | undefined): Episode | null {
  if (!known || !known.filepath || known.season_number === undefined || known.episode_number === undefined) {
    return null
  }
  const prefix = `S${known.season_number}E${known.episode_number} · `
  const subtitle = known.subtitle ?? ''
  return {
    id: known.id,
    season_number: known.season_number,
    episode_number: known.episode_number,
    title: subtitle.indexOf(prefix) === 0 ? subtitle.slice(prefix.length) : '',
    overview: '',
    still_url: known.still_url ?? null,
    filepath: known.filepath,
    air_date: '',
    rating: 0,
  }
}

const DEFAULT_CREDITS_DURATION = 45

/**
 * Leaving the player sends the last position without waiting for the answer
 * (sendBeacon). The sheet reads the progress at once, then once more after
 * this delay, so that it also shows what that last message changed.
 */
const PROGRESS_SETTLE_DELAY_MS = 1500

export default function SeriesModal({ series, onClose, autoPlayEpisodeId, autoPlayEpisode }: SeriesModalProps) {
  const { user } = useAuth()
  const resumeEpisodeId = autoPlayEpisode?.id ?? autoPlayEpisodeId
  // Episode the player can start on right away, without waiting for the series
  const [immediateEpisode] = useState<Episode | null>(() => episodeFromKnown(autoPlayEpisode))
  const [currentEpisode, setCurrentEpisode] = useState<Episode | null>(immediateEpisode)
  const [showPlayer, setShowPlayer] = useState(immediateEpisode !== null)
  const [playerPreferences, setPlayerPreferences] = useState<PlayerPreferences | undefined>(undefined)
  const [creditsDuration, setCreditsDuration] = useState<number>(DEFAULT_CREDITS_DURATION)
  // True while the modal only serves as a host for the player (direct resume)
  const [directResume, setDirectResume] = useState(Boolean(resumeEpisodeId))
  const autoPlayStartedRef = useRef(immediateEpisode !== null)
  const retryButtonRef = useRef<HTMLButtonElement>(null)
  const progressRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Hooks extraits
  const {
    nextToWatch,
    nextAction,
    loadProgress,
    getEpisodeProgressPercent,
    isEpisodeCompleted,
    formatTimeRemaining,
  } = useEpisodeProgress(user?.id)

  const onEpisodesLoaded = useCallback((episodes: Episode[]) => {
    loadProgress(episodes)
  }, [loadProgress])

  const {
    seriesDetails,
    loading,
    loadFailed,
    loadFailure,
    reload,
    selectedSeason,
    setSelectedSeason,
    currentSeasonData,
    allEpisodes,
  } = useSeriesDetails(series.id, onEpisodesLoaded)

  const {
    trailerKey,
    trailerEnded,
    trailerMuted,
    trailerRef,
    setTrailerEnded,
    setTrailerMuted,
  } = useSeriesTrailer(series)

  // Back from the player to the sheet: show what was just watched
  const refreshProgressAfterPlayback = useCallback((episodes: Episode[]) => {
    void loadProgress(episodes)
    if (progressRefreshTimerRef.current) clearTimeout(progressRefreshTimerRef.current)
    progressRefreshTimerRef.current = setTimeout(() => {
      progressRefreshTimerRef.current = null
      void loadProgress(episodes)
    }, PROGRESS_SETTLE_DELAY_MS)
  }, [loadProgress])

  useEffect(() => {
    return () => {
      if (progressRefreshTimerRef.current) clearTimeout(progressRefreshTimerRef.current)
    }
  }, [])

  // Charger la durée du générique pour cette série/saison
  const loadCreditsDuration = useCallback(async (seasonNumber: number) => {
    try {
      const params = new URLSearchParams({ show_name: series.title })
      if (seasonNumber) params.append('season', seasonNumber.toString())
      const response = await sessionFetch(`/api/credits-duration?${params.toString()}`)
      const data = await response.json()
      if (data.success && data.credits_duration) {
        setCreditsDuration(data.credits_duration)
        console.log(`[SERIES_MODAL] 🎬 Durée générique pour ${series.title} S${seasonNumber}: ${data.credits_duration}s (${data.level})`)
      }
    } catch {
      console.log('[SERIES_MODAL] ⚠️ Impossible de charger la durée du générique, utilisation du défaut (45s)')
      setCreditsDuration(DEFAULT_CREDITS_DURATION)
    }
  }, [series.title])

  // Lancer la lecture d'un épisode
  const handlePlayEpisode = useCallback(async (episode: Episode, preferences?: PlayerPreferences) => {
    if (preferences) {
      setPlayerPreferences(preferences)
    }

    await loadCreditsDuration(episode.season_number)

    setCurrentEpisode(episode)
    setShowPlayer(true)
  }, [loadCreditsDuration])

  // Direct resume with a known episode: the player is already open, the
  // credits duration (only needed near the end) follows behind it.
  useEffect(() => {
    if (immediateEpisode) {
      void loadCreditsDuration(immediateEpisode.season_number)
    }
  }, [immediateEpisode, loadCreditsDuration])

  // Direct resume without a known episode: start the requested episode once
  // the series is loaded. Unknown episode: fall back to the details sheet.
  // A failed load is left alone, so that "Réessayer" can still start it.
  useEffect(() => {
    if (!resumeEpisodeId || autoPlayStartedRef.current || loading || !seriesDetails) return
    autoPlayStartedRef.current = true

    const episode = seriesDetails.seasons
      .flatMap(season => season.episodes)
      .find(ep => String(ep.id) === String(resumeEpisodeId))

    if (episode?.filepath) {
      void handlePlayEpisode(episode)
    } else {
      setDirectResume(false)
    }
  }, [resumeEpisodeId, loading, seriesDetails, handlePlayEpisode])

  // The window: Escape and Back close it, the selection stays inside and goes
  // back to the poster on close; idle while the player covers it
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const playerOnScreen = showPlayer && currentEpisode !== null
  const sheetState = loading || (directResume && seriesDetails) ? 'loading' : seriesDetails ? 'sheet' : 'error'
  useSheetDialog({ dialogRef, onClose, active: !playerOnScreen, contentKey: sheetState })

  // Failed load with nothing on screen: put the focus on "Réessayer", so that
  // a keyboard or a TV remote reaches the two buttons at once
  const showLoadError = !loading && !seriesDetails && !(showPlayer && currentEpisode)
  useEffect(() => {
    if (showLoadError) retryButtonRef.current?.focus()
  }, [showLoadError])

  // The message is reported as a sheet incident (ALERTES-2); a series is no
  // title the report can name, so the detail names it
  useShownFailureReport({
    shown: showLoadError,
    message: SERIES_LOAD_ERROR_MESSAGE,
    failure: loadFailure,
    kind: 'sheet',
    context: `Série « ${series.title} » (${series.id})`,
  })

  // Trouver l'épisode suivant dans l'ordre global
  function getNextEpisode(current: Episode): Episode | null {
    if (!seriesDetails) return null
    const sorted = seriesDetails.seasons
      .flatMap(s => s.episodes)
      .sort((a, b) => {
        if (a.season_number !== b.season_number) return a.season_number - b.season_number
        return a.episode_number - b.episode_number
      })

    const currentIndex = sorted.findIndex(ep => ep.id === current.id)
    if (currentIndex >= 0 && currentIndex < sorted.length - 1) {
      return sorted[currentIndex + 1]
    }
    return null
  }

  // --- Rendu : lecteur vidéo ---
  // Before the loading states: on a direct resume the player does not wait
  // for the series, which only brings the next episode and the episodes list.

  if (showPlayer && currentEpisode) {
    const ext = currentEpisode.filepath.toLowerCase().split('.').pop()
    const needsTranscode = ext === 'mkv' || ext === 'avi'

    const audioParam = (needsTranscode && playerPreferences?.audioStreamIndex !== undefined)
      ? `&audio=${playerPreferences.audioStreamIndex}`
      : ''

    const videoUrl = needsTranscode
      ? `/api/hls?path=${encodeURIComponent(currentEpisode.filepath)}&playlist=true${audioParam}`
      : `/api/stream?path=${encodeURIComponent(currentEpisode.filepath)}`

    const nextEp = getNextEpisode(currentEpisode)
    const posterSource = currentEpisode.still_url || seriesDetails?.backdrop_url || autoPlayEpisode?.backdrop_url

    const allSeasonsForPlayer: SeasonInfo[] | undefined = seriesDetails?.seasons.map(season => ({
      seasonNumber: season.season,
      episodes: season.episodes.map(ep => ({
        id: ep.id,
        title: ep.title,
        seasonNumber: ep.season_number,
        episodeNumber: ep.episode_number,
        thumbnail: ep.still_url || undefined,
        overview: ep.overview,
        runtime: ep.runtime,
      })),
    }))

    const handleEpisodeSelectFromPlayer = (episodeId: string, preferences: PlayerPreferences) => {
      for (const season of seriesDetails?.seasons ?? []) {
        const episode = season.episodes.find(ep => ep.id === episodeId)
        if (episode) {
          console.log('[SERIES_MODAL] 📺 Épisode sélectionné depuis player:', episode.title)
          handlePlayEpisode(episode, preferences)
          break
        }
      }
    }

    return (
      <SimpleVideoPlayer
        src={videoUrl}
        title={seriesDetails?.title ?? series.title}
        subtitle={
          currentEpisode.title
            ? `S${currentEpisode.season_number}E${currentEpisode.episode_number} · ${currentEpisode.title}`
            : `S${currentEpisode.season_number}E${currentEpisode.episode_number}`
        }
        poster={posterSource
          ? tmdbImageUrlAtCap(posterSource, currentEpisode.still_url ? 'still' : 'backdrop')
          : undefined}
        mediaId={currentEpisode.id}
        mediaType="episode"
        nextEpisode={nextEp ? {
          id: nextEp.id,
          title: nextEp.title,
          seasonNumber: nextEp.season_number,
          episodeNumber: nextEp.episode_number,
          thumbnail: nextEp.still_url || undefined,
        } : undefined}
        onNextEpisode={nextEp ? (preferences: PlayerPreferences) => {
          console.log('[SERIES_MODAL] ➡️ Passage à l\'épisode suivant:', nextEp.title)
          handlePlayEpisode(nextEp, preferences)
        } : undefined}
        initialPreferences={playerPreferences}
        creditsDuration={creditsDuration}
        allSeasons={allSeasonsForPlayer}
        currentEpisodeId={currentEpisode.id}
        onEpisodeSelect={handleEpisodeSelectFromPlayer}
        onClose={() => {
          setShowPlayer(false)
          setCurrentEpisode(null)
          if (directResume) {
            // Opened from "Continuer le visionnage": back to the page, not the sheet
            onClose()
            return
          }
          if (seriesDetails) {
            refreshProgressAfterPlayback(allEpisodes)
          }
        }}
      />
    )
  }

  // --- Rendu : états de chargement ---

  if (sheetState === 'loading') {
    return (
      <SheetFrame ref={dialogRef} label={series.title} onClose={onClose}>
        <div className={styles.loading}>Chargement...</div>
      </SheetFrame>
    )
  }

  if (!seriesDetails) {
    return (
      <SheetFrame ref={dialogRef} label={series.title} onClose={onClose}>
        <div className={styles.loadError} role="alert">
          <p className={styles.loadErrorMessage}>
            {SERIES_LOAD_ERROR_MESSAGE}
          </p>
          <div className={styles.loadErrorActions}>
            <button
              type="button"
              ref={retryButtonRef}
              className={styles.loadErrorPrimary}
              onClick={() => reload()}
            >
              Réessayer
            </button>
            <button type="button" className={styles.loadErrorButton} onClick={onClose}>
              Fermer
            </button>
          </div>
        </div>
      </SheetFrame>
    )
  }

  // --- Rendu : fiche de la série ---

  return (
    <SheetFrame ref={dialogRef} titleId={titleId} onClose={onClose}>
      <SeriesHero
        seriesDetails={seriesDetails}
        titleId={titleId}
        onClose={onClose}
        trailerKey={trailerKey}
        trailerEnded={trailerEnded}
        trailerMuted={trailerMuted}
        trailerRef={trailerRef}
        onTrailerEnded={() => setTrailerEnded(true)}
        onMuteChange={setTrailerMuted}
        nextToWatch={nextToWatch}
        nextAction={nextAction}
        onPlayEpisode={handlePlayEpisode}
      />

      <SeriesMetadata seriesDetails={seriesDetails} />

      <SeriesEpisodesList
        seasons={seriesDetails.seasons}
        selectedSeason={selectedSeason}
        onSeasonChange={setSelectedSeason}
        currentSeasonData={currentSeasonData}
        onPlayEpisode={handlePlayEpisode}
        getEpisodeProgressPercent={getEpisodeProgressPercent}
        isEpisodeCompleted={isEpisodeCompleted}
        formatTimeRemaining={formatTimeRemaining}
      />
    </SheetFrame>
  )
}
