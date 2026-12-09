/**
 * PlayerControls - Barre de contrôles du lecteur vidéo
 * Extrait de SimpleVideoPlayer.tsx (Phase 9)
 * 
 * Responsabilités :
 * - Timeline (barre de progression + timestamps)
 * - Play/Pause, Skip
 * - Volume
 * - Boutons épisodes (séries)
 * - Menu audio/sous-titres
 * - Fullscreen
 *
 * Look (FRONT-5): lucide icons with a 1.5 stroke, as in the site header, in
 * round 44px buttons; every button has an accessible name.
 */

/** Icons of the bar: the header's stroke, a size that reads over a video */
const ICON = { size: 22, strokeWidth: 1.5, 'aria-hidden': true } as const

import React, { useEffect, useRef, type MutableRefObject } from 'react'
import {
  FastForward, ListVideo, Maximize, Minimize, Pause, Play, Rewind,
  SkipForward, Subtitles, Volume2, VolumeX,
} from 'lucide-react'
import styles from './SimpleVideoPlayer.module.css'
import PlayerSettingsMenu from './PlayerSettingsMenu'
import { formatRemaining, formatTime } from './utils/timeUtils'
import type { AudioTrack, SubtitleTrack, PlayerPreferences, SeasonInfo } from './types'

interface PlayerControlsProps {
  // Visibilité
  showControls: boolean

  // Timeline
  currentTime: number
  duration: number
  buffered: number
  isPreTranscoded: boolean
  maxSeekableTime: number
  isDragging: boolean
  src: string
  videoRef: React.RefObject<HTMLVideoElement | null>
  realDurationRef: MutableRefObject<number>
  setIsDragging: (v: boolean) => void
  setSeekWarning: (v: string | null) => void

  // Lecture
  isPlaying: boolean
  onPlayPause: () => void
  onSkip: (seconds: number) => void

  // Volume
  volume: number
  isMuted: boolean
  onVolumeToggle: () => void
  onVolumeChange: (e: React.ChangeEvent<HTMLInputElement>) => void

  // Épisodes (séries)
  mediaType: string
  nextEpisode?: { seasonNumber: number; episodeNumber: number; title?: string } | null
  onNextEpisode?: (prefs: PlayerPreferences) => void
  audioTracks: AudioTrack[]
  selectedAudio: number
  selectedSubtitle: number | null
  isFullscreen: boolean
  allSeasons?: SeasonInfo[]
  onShowEpisodes: () => void

  // Settings menu
  subtitleTracks: SubtitleTrack[]
  subtitleOffset: number
  onAudioChange: (track: AudioTrack, idx: number) => void
  onSubtitleChange: (idx: number | null) => void
  onSubtitleOffsetChange: (delta: number) => void
  onSubtitleOffsetReset: () => void
  isDownloadingSubtitles: boolean
  onDownloadSubtitles: () => Promise<void>
  showSettingsMenu: boolean
  onToggleSettings: () => void
  settingsMenuRef: React.RefObject<HTMLDivElement>

  // Fullscreen
  onFullscreen: () => void
}

export default function PlayerControls({
  showControls, currentTime, duration, buffered,
  isPreTranscoded, maxSeekableTime, isDragging, src,
  videoRef, realDurationRef, setIsDragging, setSeekWarning,
  isPlaying, onPlayPause, onSkip,
  volume, isMuted, onVolumeToggle, onVolumeChange,
  mediaType, nextEpisode, onNextEpisode,
  audioTracks, selectedAudio, selectedSubtitle, isFullscreen,
  allSeasons, onShowEpisodes,
  subtitleTracks, subtitleOffset,
  onAudioChange, onSubtitleChange, onSubtitleOffsetChange, onSubtitleOffsetReset,
  isDownloadingSubtitles, onDownloadSubtitles,
  showSettingsMenu, onToggleSettings, settingsMenuRef,
  onFullscreen
}: PlayerControlsProps) {
  const progressRef = useRef<HTMLDivElement>(null)
  const settingsButtonRef = useRef<HTMLButtonElement>(null)
  const settingsWasOpenRef = useRef(false)

  // The menu closed (Escape, a choice, a click elsewhere) while the selection
  // was inside it: the selection goes back to its button instead of being
  // lost, so the keyboard and the TV remote keep their place
  useEffect(() => {
    if (settingsWasOpenRef.current && !showSettingsMenu && document.activeElement === document.body) {
      settingsButtonRef.current?.focus({ preventScroll: true })
    }
    settingsWasOpenRef.current = showSettingsMenu
  }, [showSettingsMenu])

  // Calcul du pourcentage de progression
  const progressPercent = (() => {
    if (!duration || duration === 0) return 0
    if (currentTime > duration) return 100
    const percent = (currentTime / duration) * 100
    return Math.min(100, Math.max(0, percent))
  })()

  // Clic sur la barre de progression
  const handleProgressClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!videoRef.current || !progressRef.current || isDragging) return
    
    const rect = progressRef.current.getBoundingClientRect()
    const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const actualDuration = realDurationRef.current || duration || videoRef.current.duration
    const targetTime = percent * actualDuration
    
    if (isPreTranscoded) {
      setSeekWarning(null)
      if (isFinite(actualDuration) && actualDuration > 0) {
        videoRef.current.currentTime = targetTime
      }
      return
    }
    
    const isHLS = src.includes('/api/hls')
    if (isHLS && targetTime > maxSeekableTime && maxSeekableTime < actualDuration * 0.95) {
      const availableMinutes = Math.floor(maxSeekableTime / 60)
      const availableSeconds = Math.floor(maxSeekableTime % 60)
      
      setSeekWarning(`Transcodage en cours... Disponible jusqu'à ${availableMinutes}:${availableSeconds.toString().padStart(2, '0')}`)
      setTimeout(() => setSeekWarning(null), 3000)
      
      if (isFinite(maxSeekableTime) && maxSeekableTime > 0) {
        videoRef.current.currentTime = Math.min(targetTime, maxSeekableTime - 5)
      }
      return
    }
    
    setSeekWarning(null)
    if (isFinite(actualDuration) && actualDuration > 0) {
      videoRef.current.currentTime = targetTime
    }
  }

  // Drag sur la barre de progression
  const handleProgressDrag = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!videoRef.current || !progressRef.current) return
    
    setIsDragging(true)
    const rect = progressRef.current.getBoundingClientRect()
    const isHLS = src.includes('/api/hls')
    
    const updatePosition = (clientX: number) => {
      if (!videoRef.current || !progressRef.current) return
      const currentRect = progressRef.current.getBoundingClientRect()
      const percent = Math.max(0, Math.min(1, (clientX - currentRect.left) / currentRect.width))
      const actualDuration = realDurationRef.current || duration || videoRef.current.duration
      
      if (isFinite(actualDuration) && actualDuration > 0) {
        const targetTime = percent * actualDuration
        
        if (isPreTranscoded) {
          videoRef.current.currentTime = targetTime
          return
        }
        
        if (isHLS && targetTime > maxSeekableTime && maxSeekableTime < actualDuration * 0.95) {
          const safeTime = Math.max(0, maxSeekableTime - 2)
          videoRef.current.currentTime = safeTime
        } else {
          videoRef.current.currentTime = targetTime
        }
      }
    }
    
    updatePosition(e.clientX)
    
    const handleMouseMove = (e: MouseEvent) => {
      if (isDragging) updatePosition(e.clientX)
    }
    
    const handleMouseUp = () => {
      setIsDragging(false)
      setSeekWarning(null)
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
    
    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
  }

  return (
    <div className={`${styles.controls} ${showControls ? styles.visible : ''}`}>
      {/* Timeline */}
      <div className={styles.timeline}>
        <span className={styles.currentTime}>{formatTime(currentTime)}</span>
        {/* The arrow keys already move the video by 10 s (useKeyboardShortcuts):
            the bar is a slider that the keyboard and the remote can select */}
        <div
          ref={progressRef}
          className={`${styles.progressBar} ${isDragging ? styles.dragging : ''}`}
          onClick={handleProgressClick}
          onMouseDown={handleProgressDrag}
          role="slider"
          tabIndex={0}
          aria-label="Position de lecture"
          aria-valuemin={0}
          aria-valuemax={Math.max(0, Math.round(duration))}
          aria-valuenow={Math.round(Math.min(currentTime, duration || currentTime))}
          aria-valuetext={`${formatTime(currentTime)} sur ${formatTime(duration)}`}
        >
          <div className={styles.progressBuffered} style={{ width: `${buffered}%` }} />
          <div className={styles.progressFilled} style={{ width: `${progressPercent}%` }} />
          <div
            className={styles.progressThumb}
            style={{ left: `${Math.min(Math.max(0, progressPercent), 100)}%` }}
          />
        </div>
        <span className={styles.duration}>{formatRemaining(currentTime, duration)}</span>
      </div>

      {/* Contrôles du bas */}
      <div className={styles.controlsBottom}>
        <div className={styles.leftControls}>
          {/* Play/Pause */}
          <button
            type="button"
            onClick={onPlayPause}
            className={styles.playBtn}
            aria-label={isPlaying ? 'Pause' : 'Lecture'}
          >
            {isPlaying ? <Pause {...ICON} /> : <Play {...ICON} />}
          </button>

          {/* Skip */}
          <button type="button" onClick={() => onSkip(-10)} className={styles.controlBtn} aria-label="Reculer de 10 secondes">
            <Rewind {...ICON} />
          </button>
          <button type="button" onClick={() => onSkip(10)} className={styles.controlBtn} aria-label="Avancer de 10 secondes">
            <FastForward {...ICON} />
          </button>

          {/* Volume */}
          <div className={styles.volumeGroup}>
            <button
              type="button"
              onClick={onVolumeToggle}
              className={styles.controlBtn}
              aria-label={isMuted || volume === 0 ? 'Activer le son' : 'Couper le son'}
            >
              {isMuted || volume === 0 ? <VolumeX {...ICON} /> : <Volume2 {...ICON} />}
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={isMuted ? 0 : volume}
              onChange={onVolumeChange}
              className={styles.volumeSlider}
              aria-label="Volume"
              style={{ '--volume-percent': `${(isMuted ? 0 : volume) * 100}%` } as React.CSSProperties}
            />
          </div>
        </div>

        <div className={styles.rightControls}>
          {/* Épisode suivant (séries) */}
          {mediaType === 'episode' && onNextEpisode && nextEpisode && (
            <button
              type="button"
              className={styles.episodeBtn}
              onClick={() => {
                const preferences: PlayerPreferences = {
                  audioTrackIndex: selectedAudio,
                  audioStreamIndex: audioTracks[selectedAudio]?.index,
                  audioLanguage: audioTracks[selectedAudio]?.language,
                  subtitleTrackIndex: selectedSubtitle,
                  wasFullscreen: isFullscreen
                }
                onNextEpisode(preferences)
              }}
              aria-label="Épisode suivant"
              title={`Épisode suivant : S${nextEpisode.seasonNumber} É${nextEpisode.episodeNumber}`}
            >
              <SkipForward {...ICON} />
            </button>
          )}

          {/* Liste des épisodes */}
          {mediaType === 'episode' && allSeasons && allSeasons.length > 0 && (
            <button
              type="button"
              className={styles.episodeBtn}
              onClick={onShowEpisodes}
              aria-label="Liste des épisodes"
              title="Liste des épisodes"
            >
              <ListVideo {...ICON} />
            </button>
          )}

          {/* Settings */}
          {(audioTracks.length > 0 || subtitleTracks.length > 0) && (
            <div className={styles.settingsWrap}>
              {/* settingsButton (global class): the click-outside handler of
                  SimpleVideoPlayer ignores clicks on it */}
              <button
                ref={settingsButtonRef}
                type="button"
                onClick={onToggleSettings}
                className={`${styles.textBtn} settingsButton`}
                aria-label="Audio et sous-titres"
                aria-expanded={showSettingsMenu}
                aria-controls={showSettingsMenu ? 'player-settings-menu' : undefined}
              >
                <Subtitles {...ICON} />
                <span className={styles.settingsLabel}>Audio et sous-titres</span>
              </button>

              {showSettingsMenu && (
                <PlayerSettingsMenu
                  audioTracks={audioTracks}
                  selectedAudio={selectedAudio}
                  onAudioChange={onAudioChange}
                  subtitleTracks={subtitleTracks}
                  selectedSubtitle={selectedSubtitle}
                  onSubtitleChange={onSubtitleChange}
                  subtitleOffset={subtitleOffset}
                  onSubtitleOffsetChange={onSubtitleOffsetChange}
                  onSubtitleOffsetReset={onSubtitleOffsetReset}
                  isDownloadingSubtitles={isDownloadingSubtitles}
                  onDownloadSubtitles={onDownloadSubtitles}
                  menuRef={settingsMenuRef}
                />
              )}
            </div>
          )}

          {/* Fullscreen */}
          <button
            type="button"
            onClick={onFullscreen}
            className={styles.controlBtn}
            aria-label={isFullscreen ? 'Quitter le plein écran' : 'Plein écran'}
          >
            {isFullscreen ? <Minimize {...ICON} /> : <Maximize {...ICON} />}
          </button>
        </div>
      </div>
    </div>
  )
}
