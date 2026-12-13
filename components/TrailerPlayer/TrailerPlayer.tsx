/**
 * TrailerPlayer - Lecteur YouTube intégré style Netflix
 * Auto-play muet, sans contrôles, transition fluide avec l'image
 * 🔊 Bouton mute/unmute discret
 *
 * Nothing of YouTube's own may show (DECISIONS.md, 2026-12-12): the frame is
 * larger than the visible area and cropped (title, logo and bar fall outside),
 * a transparent layer takes the pointer (no pause button, no suggestions on
 * hover), and the picture stays on top until the video really plays, then
 * comes back before the end (end screen, suggestions). One exception,
 * accepted on 2026-12-13: YouTube's pause button in the middle, for a few
 * seconds after the start (see TRAILER_REVEAL_DELAY_MS).
 */

'use client'

import { useState, useEffect, useRef, useCallback, forwardRef, useImperativeHandle } from 'react'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import type { TmdbImageKind } from '@/lib/images/tmdb-image'
import { trailerFrameSize, type TrailerFrameSize } from '@/lib/youtube'
import styles from './TrailerPlayer.module.css'

// Types YouTube IFrame API (remplacement de @types/youtube)
declare namespace YT {
  class Player {
    constructor(elementId: string | HTMLElement, options: PlayerOptions)
    playVideo(): void
    pauseVideo(): void
    stopVideo(): void
    mute(): void
    unMute(): void
    isMuted(): boolean
    setVolume(volume: number): void
    getVolume(): number
    destroy(): void
    getPlayerState(): number
    getCurrentTime(): number
    getDuration(): number
    // Not in the documented API: may be missing, always check before calling
    unloadModule?(module: string): void
  }
  interface PlayerOptions {
    height?: string | number
    width?: string | number
    videoId?: string
    playerVars?: Record<string, unknown>
    events?: Record<string, (event: OnStateChangeEvent) => void>
  }
  interface OnStateChangeEvent {
    target: Player
    data: number
  }
  interface PlayerEvent {
    target: Player
    data?: number
  }
  enum PlayerState {
    UNSTARTED = -1,
    ENDED = 0,
    PLAYING = 1,
    PAUSED = 2,
    BUFFERING = 3,
    CUED = 5,
  }
}

// 🔊 Icônes SVG minimalistes et élégantes
const IconVolumeOff = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11 5L6 9H2v6h4l5 4V5z"/>
    <line x1="23" y1="9" x2="17" y2="15"/>
    <line x1="17" y1="9" x2="23" y2="15"/>
  </svg>
)

const IconVolumeOn = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11 5L6 9H2v6h4l5 4V5z"/>
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>
  </svg>
)

interface TrailerPlayerProps {
  youtubeKey: string | null // ID de la vidéo YouTube
  backdropUrl: string // Image de fallback
  backdropKind?: TmdbImageKind // 'poster' when the fallback is a poster
  backdropSizes?: string // `sizes` of the cover image (full width by default)
  onReady?: () => void
  onEnded?: () => void
  className?: string
  muteButtonPosition?: 'top-left' | 'bottom-left' // Position du bouton son
  showMuteButton?: boolean // Afficher le bouton interne (false = géré ailleurs)
  onMuteChange?: (isMuted: boolean) => void // Callback pour sync externe
}

// Exposer les méthodes pour contrôle externe
export interface TrailerPlayerRef {
  toggleMute: () => void
  mute: () => void
  isMuted: () => boolean
}

/** Takes the YouTube frame out of the Tab order and away from screen readers */
function keepOutOfSelection(container: HTMLElement | null): void {
  const frame = container?.querySelector('iframe')
  if (!frame) return
  frame.setAttribute('tabindex', '-1')
  frame.setAttribute('aria-hidden', 'true')
}

/** YouTube player states (YT.PlayerState) */
const STATE_ENDED = 0
const STATE_PLAYING = 1
const STATE_BUFFERING = 3

/**
 * Wait after the video starts playing before showing it: YouTube's spinner
 * is gone by then. The same on every device. YouTube also shows a pause
 * button in the middle for about 4 s after the start, on phones and on
 * computers alike (measured at 390 and 1440 px, no player setting removes
 * it); waiting it out made the trailer far too slow to replace the picture,
 * so it is accepted (Lionel's choice, 2026-12-13).
 */
export const TRAILER_REVEAL_DELAY_MS = 1000
/** A short stall keeps the video; a longer one brings the picture back before YouTube's spinner shows */
export const TRAILER_STALL_GRACE_MS = 800
/** The picture comes back this long before the end, ahead of YouTube's end screen and suggestions */
export const TRAILER_END_LEAD_S = 5
const END_WATCH_INTERVAL_MS = 500

const TrailerPlayer = forwardRef<TrailerPlayerRef, TrailerPlayerProps>(({ 
  youtubeKey, 
  backdropUrl,
  backdropKind = 'backdrop',
  backdropSizes = IMAGE_SIZES.fullBleed,
  onReady,
  onEnded,
  className = '',
  muteButtonPosition = 'top-left',
  showMuteButton = true,
  onMuteChange
}, ref) => {
  // The video shows over the picture only while it really plays
  const [videoShown, setVideoShown] = useState(false)
  // Hidden on a stop (pause, stall): at once, YouTube's buttons appear at once.
  // Hidden ahead of the end: the usual slow fade.
  const [hideAtOnce, setHideAtOnce] = useState(false)
  const [frameSize, setFrameSize] = useState<TrailerFrameSize | null>(null)
  const [isMuted, setIsMuted] = useState(true) // 🔊 État du son
  const playerRef = useRef<YT.Player | null>(null)
  // The YouTube player object exists as soon as it is created, but its methods
  // (mute, unMute, setVolume...) only appear once its iframe has loaded and
  // onReady has fired. Calling one before that throws, and takes the page down.
  const playerUsableRef = useRef(false)
  const frameRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const endWatchRef = useRef<ReturnType<typeof setInterval> | null>(null)
  // Set once the picture came back ahead of the end: the video stays under it
  const endingRef = useRef(false)
  const onEndedRef = useRef(onEnded)
  onEndedRef.current = onEnded

  // Size the YouTube frame on the visible area: 16/9, centred, cropped
  useEffect(() => {
    const frame = frameRef.current
    if (!youtubeKey || !frame) return
    const measure = () => {
      const { clientWidth, clientHeight } = frame
      if (clientWidth > 0 && clientHeight > 0) setFrameSize(trailerFrameSize(clientWidth, clientHeight))
    }
    measure()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure)
      observer.observe(frame)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [youtubeKey])

  // The trailer has no control of its own (the sound goes through LEON's
  // button): it must never take the keyboard or TV remote selection
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    container.setAttribute('inert', '')

    // Browsers without `inert` (older TVs): if YouTube takes the focus anyway,
    // give it back to what had it, or at least to the page
    let lastFocused: HTMLElement | null = null
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && !container.contains(event.target)) lastFocused = event.target
    }
    const onWindowBlur = () => {
      setTimeout(() => {
        const active = document.activeElement
        if (!(active instanceof HTMLIFrameElement) || !container.contains(active)) return
        if (lastFocused?.isConnected) {
          lastFocused.focus({ preventScroll: true })
        } else {
          active.blur()
        }
      }, 0)
    }
    document.addEventListener('focusin', onFocusIn)
    window.addEventListener('blur', onWindowBlur)
    return () => {
      document.removeEventListener('focusin', onFocusIn)
      window.removeEventListener('blur', onWindowBlur)
    }
  }, [youtubeKey])

  const clearRevealTimer = useCallback(() => {
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current)
    revealTimerRef.current = null
  }, [])

  const clearStallTimer = useCallback(() => {
    if (stallTimerRef.current) clearTimeout(stallTimerRef.current)
    stallTimerRef.current = null
  }, [])

  const stopEndWatch = useCallback(() => {
    if (endWatchRef.current) clearInterval(endWatchRef.current)
    endWatchRef.current = null
  }, [])

  /** Brings the picture back over the video */
  const hideVideo = useCallback((atOnce: boolean) => {
    clearRevealTimer()
    clearStallTimer()
    setHideAtOnce(atOnce)
    setVideoShown(false)
  }, [clearRevealTimer, clearStallTimer])

  // While it plays, watch for the end: the picture comes back first
  const startEndWatch = useCallback(() => {
    if (endWatchRef.current) return
    endWatchRef.current = setInterval(() => {
      const player = playerRef.current
      if (!player || !playerUsableRef.current) return
      if (typeof player.getDuration !== 'function' || typeof player.getCurrentTime !== 'function') return
      const duration = player.getDuration()
      if (!(duration > 0)) return
      if (duration - player.getCurrentTime() <= TRAILER_END_LEAD_S) {
        endingRef.current = true
        stopEndWatch()
        hideVideo(false)
      }
    }, END_WATCH_INTERVAL_MS)
  }, [hideVideo, stopEndWatch])

  // Charger l'API YouTube
  useEffect(() => {
    if (!youtubeKey) return
    endingRef.current = false

    // Charger le script YouTube API s'il n'existe pas
    if (!window.YT) {
      const tag = document.createElement('script')
      tag.src = 'https://www.youtube.com/iframe_api'
      const firstScriptTag = document.getElementsByTagName('script')[0]
      firstScriptTag.parentNode?.insertBefore(tag, firstScriptTag)
    }

    // Callback quand l'API est prête
    const onYouTubeReady = () => {
      if (containerRef.current && youtubeKey) {
        // Créer un div pour le player
        const playerDiv = document.createElement('div')
        playerDiv.id = `youtube-player-${youtubeKey}`
        containerRef.current.appendChild(playerDiv)

        playerRef.current = new window.YT.Player(playerDiv.id, {
          videoId: youtubeKey,
          playerVars: {
            autoplay: 1,
            mute: 1, // Muet pour permettre l'autoplay
            controls: 0, // Pas de contrôles
            showinfo: 0,
            rel: 0, // Pas de vidéos suggérées
            modestbranding: 1,
            iv_load_policy: 3, // Pas d'annotations
            disablekb: 1, // Désactiver le clavier
            fs: 0, // Pas de fullscreen
            playsinline: 1,
            loop: 0,
            origin: window.location.origin
          },
          events: {
            onReady: handlePlayerReady,
            onStateChange: handleStateChange,
            onError: handleError
          }
        })
        keepOutOfSelection(containerRef.current)
      }
    }

    if (window.YT && window.YT.Player) {
      onYouTubeReady()
    } else {
      window.onYouTubeIframeAPIReady = onYouTubeReady
    }

    return () => {
      playerUsableRef.current = false
      if (playerRef.current) {
        playerRef.current.destroy()
        playerRef.current = null
      }
      clearRevealTimer()
      clearStallTimer()
      stopEndWatch()
    }
  }, [youtubeKey])

  // The trailer is a muted backdrop: YouTube's captions (often automatic ones)
  // would print a dark band of text under the page's own text and buttons.
  // The captions module loads with playback, hence a call on each start.
  // unloadModule is undocumented: if it goes away, the captions simply stay.
  const hideCaptions = useCallback(() => {
    const player = playerRef.current
    if (!player || !playerUsableRef.current || typeof player.unloadModule !== 'function') return
    try {
      player.unloadModule('captions')
      player.unloadModule('cc')
    } catch (error) {
      console.warn('[TRAILER] Sous-titres YouTube non retirés', error)
    }
  }, [])

  // Ready is not playing: YouTube still shows its title and play button.
  // The picture stays until the first real start (onStateChange).
  const handlePlayerReady = useCallback(() => {
    playerUsableRef.current = true
    keepOutOfSelection(containerRef.current)
    onReady?.()
  }, [onReady])

  const handleStateChange = useCallback((event: YT.OnStateChangeEvent) => {
    if (event.data === STATE_PLAYING) {
      hideCaptions()
      clearStallTimer()
      if (endingRef.current) return
      startEndWatch()
      if (!revealTimerRef.current) {
        revealTimerRef.current = setTimeout(() => {
          revealTimerRef.current = null
          setVideoShown(true)
        }, TRAILER_REVEAL_DELAY_MS)
      }
      return
    }
    if (event.data === STATE_BUFFERING) {
      // Not yet shown: nothing to cover. Shown: a short stall is let through
      clearRevealTimer()
      if (!stallTimerRef.current) {
        stallTimerRef.current = setTimeout(() => {
          stallTimerRef.current = null
          hideVideo(true)
        }, TRAILER_STALL_GRACE_MS)
      }
      return
    }
    if (event.data === STATE_ENDED) {
      // Vidéo terminée - revenir à l'image
      stopEndWatch()
      hideVideo(!endingRef.current)
      onEndedRef.current?.()
      return
    }
    // Paused, unstarted, cued: YouTube shows its buttons at once
    stopEndWatch()
    hideVideo(true)
  }, [hideCaptions, clearStallTimer, clearRevealTimer, startEndWatch, stopEndWatch, hideVideo])

  const handleError = useCallback(() => {
    // En cas d'erreur, afficher l'image
    stopEndWatch()
    hideVideo(true)
  }, [hideVideo, stopEndWatch])

  // 🔊 Toggle mute/unmute
  const toggleMute = useCallback(() => {
    // Not ready yet: the trailer starts muted, there is nothing to toggle
    if (!playerRef.current || !playerUsableRef.current) return
    
    const newMutedState = !isMuted
    if (newMutedState) {
      playerRef.current.mute()
    } else {
      playerRef.current.unMute()
      playerRef.current.setVolume(50)
    }
    setIsMuted(newMutedState)
    onMuteChange?.(newMutedState)
  }, [isMuted, onMuteChange])

  // 🔇 Forcer le mute (pour quand une modal s'ouvre)
  const forceMute = useCallback(() => {
    // Not ready yet: the trailer starts muted, it already is what is asked
    if (!playerRef.current || !playerUsableRef.current) return
    playerRef.current.mute()
    setIsMuted(true)
    onMuteChange?.(true)
  }, [onMuteChange])

  // Exposer les méthodes pour contrôle externe via ref
  useImperativeHandle(ref, () => ({
    toggleMute,
    mute: forceMute,
    isMuted: () => isMuted
  }), [toggleMute, forceMute, isMuted])

  // Si pas de trailer, afficher juste l'image
  if (!youtubeKey) {
    return (
      <div className={`${styles.container} ${className}`}>
        <div className={styles.backdrop}>
          <TmdbImage
            src={backdropUrl}
            kind={backdropKind}
            sizes={backdropSizes}
            alt=""
            fill
            style={{ objectFit: 'cover' }}
            priority
          />
        </div>
      </div>
    )
  }

  const hiddenAtOnce = !videoShown && hideAtOnce ? styles.atOnce : ''
  const playerStyle = frameSize ? { width: frameSize.width, height: frameSize.height } : undefined

  return (
    <div ref={frameRef} className={`${styles.container} ${className}`}>
      {/* Image de fond : tant que la vidéo ne joue pas vraiment, et de nouveau avant la fin */}
      <div
        className={`${styles.backdrop} ${videoShown ? styles.hidden : ''} ${hiddenAtOnce}`}
        data-testid="trailer-backdrop"
        data-shown={videoShown ? 'false' : 'true'}
      >
        <TmdbImage
          src={backdropUrl}
          kind={backdropKind}
          sizes={backdropSizes}
          alt=""
          fill
          style={{ objectFit: 'cover' }}
          priority
        />
      </div>

      {/* Player YouTube : plus grand que le cadre, rogné en haut et en bas */}
      <div
        ref={containerRef}
        className={`${styles.player} ${frameSize ? styles.sized : ''} ${videoShown ? styles.visible : ''} ${hiddenAtOnce}`}
        style={playerStyle}
        data-testid="trailer-player"
      />

      {/* Calque transparent : le survol et les clics n'atteignent jamais YouTube */}
      <div
        className={`${styles.shield} ${videoShown ? styles.visible : ''}`}
        data-testid="trailer-shield"
        aria-hidden="true"
      />

      {/* Overlay gradient pour le texte */}
      <div className={styles.gradient} />

      {/* 🔊 Bouton mute/unmute - visible seulement quand la vidéo joue ET showMuteButton=true */}
      {videoShown && showMuteButton && (
        <button 
          className={`${styles.muteButton} ${muteButtonPosition === 'bottom-left' ? styles.muteButtonBottom : ''}`}
          onClick={toggleMute}
          aria-label={isMuted ? 'Activer le son' : 'Couper le son'}
        >
          {isMuted ? <IconVolumeOff /> : <IconVolumeOn />}
        </button>
      )}
    </div>
  )
})

// Nom pour React DevTools
TrailerPlayer.displayName = 'TrailerPlayer'

export default TrailerPlayer

// Exporter aussi les icônes pour utilisation externe
export { IconVolumeOff, IconVolumeOn }

// Déclaration de type pour l'API YouTube
declare global {
  interface Window {
    YT: typeof YT
    onYouTubeIframeAPIReady: () => void
  }
}

