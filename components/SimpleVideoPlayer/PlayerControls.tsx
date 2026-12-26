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

import React, { useEffect, useRef, useState, type MutableRefObject } from 'react'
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
  isPreTranscoded, maxSeekableTime, src,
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

  /*
   * Scrubbing (BARRE-TACTILE): one code path for mouse, finger and pen, on
   * pointer events with pointer capture. While the pointer is down the bar and
   * the times follow it; the video seeks once, on release, so HLS loads one
   * position instead of one per move. `active: false` keeps the released
   * position on screen until the video reports its new time.
   */
  const [scrub, setScrub] = useState<{ time: number; active: boolean } | null>(null)
  const scrubRef = useRef<{ pointerId: number; time: number; limited: boolean } | null>(null)
  const warningTimeoutRef = useRef<ReturnType<typeof setTimeout>>()

  useEffect(() => {
    setScrub(current => (current && !current.active ? null : current))
  }, [currentTime])

  useEffect(() => () => {
    if (warningTimeoutRef.current) clearTimeout(warningTimeoutRef.current)
  }, [])

  const shownTime = scrub ? scrub.time : currentTime
  const isScrubbing = scrub?.active === true

  // Calcul du pourcentage de progression
  const progressPercent = (() => {
    if (!duration || duration === 0) return 0
    if (shownTime > duration) return 100
    const percent = (shownTime / duration) * 100
    return Math.min(100, Math.max(0, percent))
  })()

  /**
   * Position under the pointer, held back to what is already converted while a
   * conversion is running (never for a pre-transcoded file).
   */
  const resolveSeek = (clientX: number): { time: number; limited: boolean } | null => {
    const video = videoRef.current
    const bar = progressRef.current
    if (!video || !bar) return null

    const rect = bar.getBoundingClientRect()
    if (rect.width <= 0) return null
    const actualDuration = realDurationRef.current || duration || video.duration
    if (!isFinite(actualDuration) || actualDuration <= 0) return null

    const percent = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    const targetTime = percent * actualDuration
    if (isPreTranscoded) return { time: targetTime, limited: false }

    const isHLS = src.includes('/api/hls')
    if (isHLS && targetTime > maxSeekableTime && maxSeekableTime < actualDuration * 0.95) {
      if (!isFinite(maxSeekableTime) || maxSeekableTime <= 0) return null
      return { time: Math.max(0, Math.min(targetTime, maxSeekableTime - 5)), limited: true }
    }
    return { time: targetTime, limited: false }
  }

  const endScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    scrubRef.current = null
    setIsDragging(false)
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // One pointer at a time; mouse: main button only
    if (scrubRef.current) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const target = resolveSeek(e.clientX)
    if (!target) return

    // Every later event of this pointer comes to the bar, wherever it goes
    e.currentTarget.setPointerCapture?.(e.pointerId)
    scrubRef.current = { pointerId: e.pointerId, ...target }
    setScrub({ time: target.time, active: true })
    setIsDragging(true)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const current = scrubRef.current
    if (!current || current.pointerId !== e.pointerId) return
    const target = resolveSeek(e.clientX)
    if (!target) return
    current.time = target.time
    current.limited = target.limited
    setScrub({ time: target.time, active: true })
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const current = scrubRef.current
    if (!current || current.pointerId !== e.pointerId) return
    const target = resolveSeek(e.clientX) ?? current
    endScrub(e)

    if (warningTimeoutRef.current) clearTimeout(warningTimeoutRef.current)
    if (target.limited) {
      const availableMinutes = Math.floor(maxSeekableTime / 60)
      const availableSeconds = Math.floor(maxSeekableTime % 60)
      setSeekWarning(`Transcodage en cours... Disponible jusqu'à ${availableMinutes}:${availableSeconds.toString().padStart(2, '0')}`)
      warningTimeoutRef.current = setTimeout(() => setSeekWarning(null), 3000)
    } else {
      setSeekWarning(null)
    }

    // The only seek of the gesture
    if (videoRef.current) videoRef.current.currentTime = target.time
    setScrub({ time: target.time, active: false })
  }

  // Incoming call, system gesture, capture lost: the video stays where it was
  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const current = scrubRef.current
    if (!current || current.pointerId !== e.pointerId) return
    endScrub(e)
    setScrub(null)
  }

  return (
    <div className={`${styles.controls} ${showControls ? styles.visible : ''}`}>
      {/* Timeline */}
      <div className={styles.timeline}>
        <span className={styles.currentTime}>{formatTime(shownTime)}</span>
        {/* The arrow keys already move the video by 10 s (useKeyboardShortcuts):
            the bar is a slider that the keyboard and the remote can select.
            No onClick: a press and release without moving is the same gesture
            as a drag, so a click never seeks a second time. */}
        <div
          ref={progressRef}
          className={`${styles.progressBar} ${isScrubbing ? styles.dragging : ''}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handlePointerCancel}
          role="slider"
          tabIndex={0}
          aria-label="Position de lecture"
          aria-valuemin={0}
          aria-valuemax={Math.max(0, Math.round(duration))}
          aria-valuenow={Math.round(Math.min(shownTime, duration || shownTime))}
          aria-valuetext={`${formatTime(shownTime)} sur ${formatTime(duration)}`}
        >
          <div className={styles.progressBuffered} style={{ width: `${buffered}%` }} />
          <div className={styles.progressFilled} style={{ width: `${progressPercent}%` }} />
          <div
            className={styles.progressThumb}
            style={{ left: `${Math.min(Math.max(0, progressPercent), 100)}%` }}
          />
        </div>
        <span className={styles.duration}>{formatRemaining(shownTime, duration)}</span>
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
