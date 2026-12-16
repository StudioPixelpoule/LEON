/**
 * PlayerOverlays - Overlays du lecteur vidéo
 * Extrait de SimpleVideoPlayer.tsx (Phase 9)
 * 
 * Responsabilités :
 * - Loader / spinner
 * - Warning de seek
 * - A short notice that leaves the video playing (track list not loaded)
 * - Bouton play central
 * - Message d'erreur + retry
 * - Overlay épisode suivant
 *
 * Look (FRONT-5): sober Geist text, the shared pills for the buttons, a thin
 * white loading ring, the rust triangle of « Lire » on the central button.
 */

import styles from './SimpleVideoPlayer.module.css'
import NextEpisodeOverlay from './NextEpisodeOverlay'
import { NEXT_EPISODE_COUNTDOWN_SECONDS } from './utils/nextEpisodeCard'
import type { EpisodeInfo, PlayerPreferences } from './types'

interface PlayerOverlaysProps {
  isLoading: boolean
  isSeeking: boolean
  isRemuxing: boolean
  isPlaying: boolean
  error: string | null
  seekWarning: string | null
  /** A short message over the video, which keeps playing */
  notice?: string | null
  // Épisode suivant
  showNextEpisodeUI: boolean
  nextEpisode?: EpisodeInfo
  /** Series name and next episode's length, shown on the next-episode card */
  seriesTitle?: string
  nextEpisodeRuntime?: number
  nextEpisodeCountdown: number
  /** The controls are on screen: the next-episode card moves up above them */
  controlsVisible: boolean
  onNextEpisode?: (prefs: PlayerPreferences) => void
  onPlayNextNow: () => void
  onCancelNextEpisode: () => void
  // Actions
  onPlayPause: () => void
  onRetry: () => void
  onClose: () => void
}

export default function PlayerOverlays({
  isLoading, isSeeking, isRemuxing, isPlaying, error,
  seekWarning, notice,
  showNextEpisodeUI, nextEpisode, seriesTitle, nextEpisodeRuntime,
  nextEpisodeCountdown, controlsVisible,
  onNextEpisode, onPlayNextNow, onCancelNextEpisode,
  onPlayPause, onRetry, onClose
}: PlayerOverlaysProps) {
  return (
    <>
      {/* Loader */}
      {(isLoading || isSeeking) && !error && (
        <div className={styles.loader} role="status" aria-label="Chargement">
          <div className={styles.spinner} aria-hidden="true"></div>
          {isRemuxing && (
            <p className={styles.loaderMessage}>
              Changement de langue en cours... Cela peut prendre quelques minutes.
            </p>
          )}
        </div>
      )}
      
      {/* Warning de seek */}
      {seekWarning && (
        <div className={styles.seekWarning} role="status">
          {seekWarning}
        </div>
      )}
      
      {notice && !error && (
        <div className={styles.notice} role="status">
          {notice}
        </div>
      )}

      {/* Bouton Play central */}
      {!isPlaying && !isLoading && !error && (
        <button 
          type="button"
          className={styles.centerPlayButton}
          onClick={onPlayPause}
          aria-label="Lancer la lecture"
        >
          {/* Same triangle as « Lire » (Sheet.tsx), larger */}
          <svg className={styles.centerPlayIcon} width="24" height="28" viewBox="0 0 10 12" aria-hidden="true">
            <path d="M0 0l10 6-10 6z" className={styles.playIcon} />
          </svg>
        </button>
      )}

      {/* Erreur */}
      {error && (
        <div className={styles.error} role="alert">
          <p>{error}</p>
          <div className={styles.errorButtons}>
            <button type="button" className={styles.errorRetry} onClick={onRetry}>Réessayer</button>
            <button type="button" className={styles.errorClose} onClick={onClose}>Fermer</button>
          </div>
        </div>
      )}

      {/* Épisode suivant */}
      {showNextEpisodeUI && nextEpisode && onNextEpisode && (
        <NextEpisodeOverlay
          nextEpisode={nextEpisode}
          seriesTitle={seriesTitle}
          runtimeMinutes={nextEpisodeRuntime}
          countdown={nextEpisodeCountdown}
          countdownTotal={NEXT_EPISODE_COUNTDOWN_SECONDS}
          controlsVisible={controlsVisible}
          onPlayNow={onPlayNextNow}
          onCancel={onCancelNextEpisode}
        />
      )}
    </>
  )
}
