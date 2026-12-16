/**
 * useVideoCore - Coeur du lecteur vidéo
 * Extrait de SimpleVideoPlayer.tsx (Phase 8)
 * 
 * Responsabilités :
 * - Initialisation HLS.js / vidéo native
 * - Event listeners vidéo (timeupdate, play, pause, seeking, error, etc.)
 * - Chargement des infos média (pistes audio/sous-titres)
 * - Durée : lue sur la playlist HLS ou sur l'élément vidéo (usePlaybackDuration),
 *   jamais demandée au serveur
 * - Gestion du buffer adaptatif et autoplay
 * - Erreurs de chargement : la décision (réessayer ou non, après quel délai)
 *   vient de lib/playback-retry.ts, ce hook l'applique
 * - Each message it shows comes with the incident to report and its real
 *   cause (lib/incidents/player.ts, ALERTES-2); the parent reports it
 * - État de lecture (isPlaying, currentTime, duration, buffered, etc.)
 * - Gestion MP4 direct (pistes natives Safari, sous-titres)
 * - Preloader de segments HLS
 */

import { useState, useRef, useEffect, useCallback, type MutableRefObject, type Dispatch, type SetStateAction } from 'react'
import Hls from 'hls.js'
import type { ErrorData } from 'hls.js'
import { mediaElementDuration, playlistDuration } from '@/lib/playback-duration'
import { usePlaybackDuration } from './usePlaybackDuration'
import { HLS_PLAYBACK_CONFIG, getRecoveryConfig } from '@/lib/hls-config'
import {
  PLAYBACK_ERROR_MESSAGES,
  decideRetry,
  describeHlsLoadFailure,
  isTransientFailure,
  mediaElementErrorReason,
  type GiveUpReason,
} from '@/lib/playback-retry'
import {
  decodeFailureIncident,
  loadFailureIncident,
  mediaElementIncident,
  unsupportedFormatIncident,
  type PlayerIncident,
} from '@/lib/incidents/player'
import type { AudioTrack, SubtitleTrack, PlayerPreferences, VideoElementWithAudioTracks } from '../types'
import { leaveToLogin, renewSession, sessionFetch } from '@/lib/session-client'

/** The list of audio and subtitle tracks could not be loaded. */
export interface TrackListFailure {
  /** HTTP status of /api/media-info, null when no usable answer came */
  status: number | null
  detail: string
}

// Callbacks regroupés (utilisés via ref pour toujours être à jour)
interface VideoCoreCallbacks {
  // Audio manager
  onAudioTracksDiscovered: (tracks: AudioTrack[]) => void
  onInitialAudioSet: (index: number) => void
  // Subtitle manager
  onSubtitleTracksDiscovered: (tracks: SubtitleTrack[]) => void
  onInitialSubtitleSet: (index: number | null) => void
  // Next episode
  checkNextEpisode: (currentTime: number, duration: number) => void
  // Parent state
  setIsLoading: (v: boolean) => void
  /** The message shown, and the incident to report with it (null: none) */
  setError: (message: string | null, incident?: PlayerIncident | null) => void
  /** /api/media-info failed: no language or subtitle can be chosen */
  onTrackListFailed: (failure: TrackListFailure) => void
  // Volume (pour init MP4)
  setVolume: (v: number) => void
  setIsMuted: (m: boolean) => void
}

interface UseVideoCoreOptions {
  src: string
  initialPreferences?: PlayerPreferences

  // Refs partagés (créés dans le parent)
  videoRef: React.RefObject<HTMLVideoElement | null>
  hlsRef: MutableRefObject<Hls | null>
  // Set by this hook: gives its load-failure handling to an HLS.js instance created elsewhere
  hlsRecoveryRef: MutableRefObject<((hls: Hls) => void) | null>

  // Ref et callback partagés (créés dans le parent)
  currentVideoUrl: MutableRefObject<string>
  getFilepath: () => string | null

  // Refs des managers audio/sous-titres (pour accès dans les effets)
  audioTracksRef: MutableRefObject<AudioTrack[]>
  selectedAudioRef: MutableRefObject<number>
  isChangingTrack: MutableRefObject<boolean>
  // True while the audio manager shows and reports the video's errors itself
  remuxErrorWatchRef: MutableRefObject<boolean>
  subtitleAbortControllerRef: MutableRefObject<AbortController | null>
  pendingSubtitleApplyRef: MutableRefObject<number | null>

  // Préférences
  getInitialPreferences: () => PlayerPreferences | null

  // Callbacks (toujours à jour via ref interne)
  callbacks: VideoCoreCallbacks
}

interface UseVideoCoreReturn {
  // États de lecture
  isPlaying: boolean
  currentTime: number
  duration: number
  buffered: number
  isSeeking: boolean
  isDragging: boolean
  bufferReady: boolean
  maxSeekableTime: number
  seekWarning: string | null
  isPreTranscoded: boolean

  // State setters nécessaires au parent
  setIsDragging: Dispatch<SetStateAction<boolean>>
  setSeekWarning: Dispatch<SetStateAction<string | null>>
  setMaxSeekableTime: Dispatch<SetStateAction<number>>

  // Refs nécessaires au parent
  realDurationRef: MutableRefObject<number>

  // Callbacks
  getAudioTrack: () => string
  handlePlayPause: () => void
  handleSkip: (seconds: number) => void
  /** Start again where playback stopped. False when HLS.js is not in charge of this video. */
  retryPlayback: () => boolean
}

export function useVideoCore({
  src,
  initialPreferences,
  videoRef,
  hlsRef,
  hlsRecoveryRef,
  currentVideoUrl,
  getFilepath,
  audioTracksRef,
  selectedAudioRef,
  isChangingTrack,
  remuxErrorWatchRef,
  subtitleAbortControllerRef,
  pendingSubtitleApplyRef,
  getInitialPreferences,
  callbacks
}: UseVideoCoreOptions): UseVideoCoreReturn {

  // === ÉTATS ===
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [buffered, setBuffered] = useState(0)
  const [isSeeking, setIsSeeking] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [bufferReady, setBufferReady] = useState(false)
  const [maxSeekableTime, setMaxSeekableTime] = useState<number>(Infinity)
  const [seekWarning, setSeekWarning] = useState<string | null>(null)
  const [isPreTranscoded, setIsPreTranscoded] = useState<boolean>(false)

  // === REFS INTERNES ===
  // Duration of the current source, back to zero as soon as `src` changes
  const { duration, realDurationRef, reportDuration } = usePlaybackDuration(src)
  const lastKnownPositionRef = useRef<number>(0)
  const isRecoveringRef = useRef<boolean>(false)
  const hasStartedPlaying = useRef(false)
  // True once the current source has shown a frame: a failure before that is
  // a playback that never started, after it a playback that stopped
  const playedRef = useRef(false)
  const bufferCheckIntervalRef = useRef<NodeJS.Timeout | null>(null)
  const lastTimeRef = useRef(0)
  
  // Counters for buffer incidents that HLS.js reports without stopping
  const stallCountRef = useRef(0)
  const lastBufferIncidentTimeRef = useRef(0)
  const bufferAppendErrorCountRef = useRef(0)

  // Set by the main effect while HLS.js plays the video
  const retryPlaybackRef = useRef<(() => boolean) | null>(null)

  // Ref pour callbacks (toujours à jour, pas de closure stale)
  const cbRef = useRef(callbacks)
  cbRef.current = callbacks

  // === CALLBACKS ===
  const getAudioTrack = useCallback(() => {
    const urlParams = new URLSearchParams(src.split('?')[1] || '')
    return urlParams.get('audio') || '0'
  }, [src])

  const handlePlayPause = useCallback(() => {
    if (!videoRef.current) return
    if (isPlaying) {
      videoRef.current.pause()
    } else {
      videoRef.current.play().catch(() => {})
    }
  }, [videoRef, isPlaying])

  const retryPlayback = useCallback(() => {
    return retryPlaybackRef.current ? retryPlaybackRef.current() : false
  }, [])

  const handleSkip = useCallback((seconds: number) => {
    if (!videoRef.current) return
    const actualDuration = realDurationRef.current || duration || videoRef.current.duration
    const newTime = Math.max(0, Math.min(actualDuration, videoRef.current.currentTime + seconds))
    videoRef.current.currentTime = newTime
  }, [videoRef, duration, realDurationRef])

  // === EFFETS ===

  // Reset des positions au changement de source
  useEffect(() => {
    currentVideoUrl.current = src
    playedRef.current = false
    setCurrentTime(0)
    lastTimeRef.current = 0
    lastKnownPositionRef.current = 0
  }, [src])

  // Charger les infos des pistes
  useEffect(() => {
    const filepath = getFilepath()
    if (!filepath) return

    // A failure that arrives after the source changed concerns the old one
    let active = true
    let answerStatus: number | null = null

    // Récupérer les pistes
    sessionFetch(`/api/media-info?path=${encodeURIComponent(filepath)}`)
      .then(res => {
        answerStatus = res.status
        if (!res.ok) throw new Error(`réponse ${res.status}`)
        return res.json()
      })
      .then(data => {
        const tracks = (data.audioTracks || []) as AudioTrack[]
        cbRef.current.onAudioTracksDiscovered(tracks)
        cbRef.current.onSubtitleTracksDiscovered(data.subtitleTracks || [])
        
        // Résolution de la piste audio préférée
        const savedPrefs = getInitialPreferences()
        const effectivePrefs = initialPreferences || savedPrefs
        
        let resolvedAudioIdx = 0
        let audioResolved = false
        
        // 1) Résolution par code langue
        if (effectivePrefs?.audioLanguage && tracks.length > 0) {
          const langMatchIdx = tracks.findIndex(t => 
            t.language.toLowerCase() === effectivePrefs.audioLanguage!.toLowerCase()
          )
          if (langMatchIdx !== -1) {
            resolvedAudioIdx = langMatchIdx
            audioResolved = true
            console.log(`[PLAYER] Piste audio résolue par langue: "${effectivePrefs.audioLanguage}" → index ${langMatchIdx} (${tracks[langMatchIdx].language})`, initialPreferences ? '(épisode)' : '(localStorage)')
          }
        }
        
        // 2) Fallback par index numérique
        if (!audioResolved && effectivePrefs?.audioTrackIndex !== undefined && tracks.length > effectivePrefs.audioTrackIndex) {
          resolvedAudioIdx = effectivePrefs.audioTrackIndex
          audioResolved = true
          console.log('[PLAYER] Préférence audio restaurée par index:', effectivePrefs.audioTrackIndex, initialPreferences ? '(épisode)' : '(localStorage)')
        }
        
        // 3) Fallback : français par défaut
        if (!audioResolved && tracks.length > 0) {
          const frenchAudioIdx = tracks.findIndex(t => 
            /^(fr|fre|fra|français)$/i.test(t.language) || /français/i.test(t.language)
          )
          if (frenchAudioIdx !== -1) {
            resolvedAudioIdx = frenchAudioIdx
            console.log(`[PLAYER] Piste audio française détectée: index ${frenchAudioIdx} (${tracks[frenchAudioIdx].language})`)
          }
        }
        
        cbRef.current.onInitialAudioSet(resolvedAudioIdx)
        
        // Corriger HLS.js si nécessaire
        if (hlsRef.current && hlsRef.current.audioTracks && hlsRef.current.audioTracks.length > 1) {
          if (hlsRef.current.audioTrack !== resolvedAudioIdx) {
            console.log(`[PLAYER] Correction audio post-fetch: HLS.js piste ${hlsRef.current.audioTrack} → ${resolvedAudioIdx}`)
            hlsRef.current.audioTrack = resolvedAudioIdx
          }
        }
        
        // Sous-titres : préférence explicite ou sélection intelligente
        if (effectivePrefs?.subtitleTrackIndex !== undefined && effectivePrefs.subtitleTrackIndex !== null) {
          cbRef.current.onInitialSubtitleSet(effectivePrefs.subtitleTrackIndex)
          console.log('[PLAYER] Préférence sous-titres restaurée:', effectivePrefs.subtitleTrackIndex, initialPreferences ? '(épisode)' : '(localStorage)')
        } else if (tracks.length > 0 && data.subtitleTracks?.length > 0) {
          const subtitles = data.subtitleTracks as SubtitleTrack[]
          const selectedTrack = tracks[resolvedAudioIdx]
          const isFrenchAudio = selectedTrack && (/^(fr|fre|fra|français)$/i.test(selectedTrack.language) || /français/i.test(selectedTrack.language))
          
          if (isFrenchAudio) {
            const forcedFrIdx = subtitles.findIndex(t => 
              t.forced === true && (/^(fr|fre|fra|français)$/i.test(t.language) || /français/i.test(t.language))
            )
            if (forcedFrIdx !== -1) {
              cbRef.current.onInitialSubtitleSet(forcedFrIdx)
              console.log(`[PLAYER] Audio FR → sous-titres forced FR activés: index ${forcedFrIdx}`)
            } else {
              console.log('[PLAYER] Audio FR → pas de sous-titres (aucun forced FR trouvé)')
            }
          } else {
            const frSubIdx = subtitles.findIndex(t => 
              !t.forced && (/^(fr|fre|fra|français)$/i.test(t.language) || /français/i.test(t.language))
            )
            if (frSubIdx !== -1) {
              cbRef.current.onInitialSubtitleSet(frSubIdx)
              console.log(`[PLAYER] Audio non-FR → sous-titres FR activés: index ${frSubIdx} (${subtitles[frSubIdx].language})`)
            } else {
              console.log('[PLAYER] Audio non-FR → aucun sous-titre FR disponible')
            }
          }
        }
      }, (error: unknown) => {
        // The request or its answer failed: no track can be chosen
        const reason = error instanceof Error ? error.message : String(error)
        console.error('[PLAYER] Liste des pistes non chargée:', reason)
        if (!active) return
        const ok = answerStatus !== null && answerStatus >= 200 && answerStatus < 300
        cbRef.current.onTrackListFailed({
          status: ok ? null : answerStatus,
          detail: `/api/media-info : ${ok ? `réponse illisible (${reason})` : reason}`,
        })
      })
      .catch((error: unknown) => {
        console.error('[PLAYER] Pistes reçues mais non appliquées:', error)
      })
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getFilepath, src])

  // MP4 direct : pistes audio natives et sous-titres natifs
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    
    const isDirectMP4 = !src.includes('/api/hls')
    if (!isDirectMP4) return
    
    const handleLoadedMetadata = () => {
      if (video.volume === 0) {
        video.volume = 1
        cbRef.current.setVolume(1)
      }
      if (video.muted) {
        video.muted = false
        cbRef.current.setIsMuted(false)
      }
      
      const videoWithAudioTracks = video as VideoElementWithAudioTracks
      if ('audioTracks' in videoWithAudioTracks && videoWithAudioTracks.audioTracks && videoWithAudioTracks.audioTracks.length > 0) {
        const preferredIdx = selectedAudioRef.current
        const nativeTracks = videoWithAudioTracks.audioTracks
        
        for (let i = 0; i < nativeTracks.length; i++) {
          const t = nativeTracks[i]
          if (t) t.enabled = false
        }
        
        const targetIdx = preferredIdx < nativeTracks.length ? preferredIdx : 0
        const targetTrack = nativeTracks[targetIdx]
        if (targetTrack) {
          targetTrack.enabled = true
          console.log(`[PLAYER] Piste audio native activée: ${targetIdx} (${targetTrack.language || targetTrack.label || 'inconnue'})`)
        }
      }
      
      // Détecter les sous-titres natifs
      const checkTextTracks = () => {
        const textTracks = Array.from(video.textTracks)
        if (textTracks.length > 0) {
          const showingTracks = textTracks.filter(t => t.mode === 'showing')
          if (showingTracks.length > 1) {
            console.warn(`[PLAYER] ${showingTracks.length} pistes en mode 'showing' simultanément, désactivation des doublons`)
            for (let i = 1; i < showingTracks.length; i++) {
              showingTracks[i].mode = 'disabled'
            }
          }
          
          if (audioTracksRef.current.length === 0 && textTracks.length > 0) {
            const defaultTrack = textTracks.find(t => t.mode === 'showing' || t.mode === 'hidden')
            if (defaultTrack && defaultTrack.mode !== 'showing') {
              textTracks.forEach(t => {
                if (t !== defaultTrack) t.mode = 'disabled'
              })
              defaultTrack.mode = 'showing'
            }
          }
        }
      }
      
      checkTextTracks()
      
      const subtitleCheckInterval = setInterval(() => {
        const textTracks = Array.from(video.textTracks)
        const showingTracks = textTracks.filter(t => t.mode === 'showing')
        if (showingTracks.length > 1) {
          for (let i = 1; i < showingTracks.length; i++) {
            showingTracks[i].mode = 'disabled'
          }
        }
      }, 1000)
      
      return () => {
        clearInterval(subtitleCheckInterval)
      }
    }
    
    if (video.readyState >= 1) {
      handleLoadedMetadata()
    } else {
      video.addEventListener('loadedmetadata', handleLoadedMetadata, { once: true })
      return () => {
        video.removeEventListener('loadedmetadata', handleLoadedMetadata)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  // Synchroniser isPlaying avec l'état réel du video
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    
    const syncPlayState = () => {
      const actuallyPlaying = !video.paused && !video.ended && video.readyState > 2
      if (actuallyPlaying !== isPlaying) {
        setIsPlaying(actuallyPlaying)
      }
    }
    
    const syncInterval = setInterval(syncPlayState, 1000)
    
    video.addEventListener('playing', syncPlayState)
    video.addEventListener('pause', syncPlayState)
    video.addEventListener('ended', syncPlayState)
    video.addEventListener('waiting', syncPlayState)
    
    return () => {
      clearInterval(syncInterval)
      video.removeEventListener('playing', syncPlayState)
      video.removeEventListener('pause', syncPlayState)
      video.removeEventListener('ended', syncPlayState)
      video.removeEventListener('waiting', syncPlayState)
    }
  }, [videoRef, isPlaying])

  // === EFFET PRINCIPAL : Initialisation HLS / vidéo ===
  useEffect(() => {
    if (!videoRef.current) return

    const video = videoRef.current
    // Replaced below when HLS.js plays the video
    let cancelPendingRetry: () => void = () => {}
    
    // Ne pas recharger si on est en train de changer de piste
    if (isChangingTrack.current) {
      isChangingTrack.current = false
      return
    }
    
    // Nettoyer l'instance HLS précédente
    if (hlsRef.current) {
      hlsRef.current.destroy()
      hlsRef.current = null
    }
    
    const isHLS = currentVideoUrl.current.includes('playlist=true') || currentVideoUrl.current.includes('.m3u8')
    
    if (isHLS) {
      if (Hls.isSupported()) {
        // --- Load failures -------------------------------------------------
        // HLS.js retries nothing by itself (see lib/hls-config.ts): a failed
        // request ends as a fatal error, and lib/playback-retry.ts decides.

        // The current run of consecutive failures. It ends when a load of the
        // same kind as the last failure succeeds: a missing video segment must
        // not look solved because the audio next to it keeps loading.
        // Permanent and transient failures are counted apart: a refusal that
        // comes after a network cut still gets its own two tries.
        const failureRun = { permanent: 0, transient: 0, startedAt: 0, channel: '' }
        const resetFailureRun = () => {
          failureRun.permanent = 0
          failureRun.transient = 0
        }
        // Recoveries after a decoding or internal error, within a short window
        const playbackRecovery = { count: 0, lastAt: 0 }
        // A refusal for an expired session gets one renewal, then one more
        // load. Armed again once a load has succeeded with the new session.
        let sessionRenewalTried = false
        let retryTimer: ReturnType<typeof setTimeout> | null = null

        const clearRetryTimer = () => {
          if (retryTimer) {
            clearTimeout(retryTimer)
            retryTimer = null
          }
        }
        cancelPendingRetry = clearRetryTimer

        const stopWithMessage = (reason: GiveUpReason, incident: PlayerIncident | null) => {
          clearRetryTimer()
          video.pause()
          cbRef.current.setError(PLAYBACK_ERROR_MESSAGES[reason], incident)
          cbRef.current.setIsLoading(false)
        }

        const channelOf = (data: ErrorData): string =>
          data.frag ? `frag:${data.frag.type}` : `playlist:${data.context ? data.context.type : 'manifest'}`

        const noteLoaded = (channel: string) => {
          if (failureRun.channel === channel) {
            resetFailureRun()
            sessionRenewalTried = false
          }
        }

        const applyPreferredAudio = (hls: Hls, context: string) => {
          if (hls.audioTracks && hls.audioTracks.length > 1) {
            const preferredIdx = selectedAudioRef.current
            if (preferredIdx >= 0 && preferredIdx < hls.audioTracks.length && hls.audioTrack !== preferredIdx) {
              console.log(`[PLAYER] ${context}: application piste audio préférée: ${preferredIdx} (${hls.audioTracks[preferredIdx]?.name || hls.audioTracks[preferredIdx]?.lang})`)
              hls.audioTrack = preferredIdx
            }
          }
        }

        const handleLoadFailure = (hls: Hls, data: ErrorData) => {
          const now = Date.now()
          if (failureRun.permanent + failureRun.transient === 0) failureRun.startedAt = now
          failureRun.channel = channelOf(data)

          const failure = describeHlsLoadFailure(data.details, data.response?.code)
          const attempt = isTransientFailure(failure) ? ++failureRun.transient : ++failureRun.permanent
          const decision = decideRetry({ failure, attempt, elapsedMs: now - failureRun.startedAt })
          const status = data.response?.code || 'sans réponse'

          const reloadManifest = failureRun.channel === 'playlist:manifest'

          if (!decision.retry && decision.reason === 'session-expired') {
            // The session can usually be renewed without the viewer noticing:
            // renew it, then load again from the current position
            if (sessionRenewalTried) {
              console.error('[PLAYER] Session toujours refusée après renouvellement')
              // An expired session is no incident: the member signs in again
              stopWithMessage(decision.reason, null)
              leaveToLogin()
              return
            }
            sessionRenewalTried = true
            console.warn('[PLAYER] Session expirée, renouvellement...')
            clearRetryTimer()
            renewSession().then(outcome => {
              if (hlsRef.current !== hls) return
              if (outcome === 'renewed') {
                resetFailureRun()
                if (reloadManifest) {
                  hls.loadSource(currentVideoUrl.current)
                } else {
                  hls.startLoad()
                }
                return
              }
              stopWithMessage(decision.reason, null)
              if (outcome === 'signed-out') leaveToLogin()
            })
            return
          }

          if (!decision.retry) {
            console.error(`[PLAYER] Abandon après ${attempt} essai(s): ${data.details} (${status})`)
            stopWithMessage(decision.reason, loadFailureIncident({
              reason: decision.reason,
              played: playedRef.current,
              details: data.details,
              status: data.response?.code || null,
              channel: failureRun.channel,
              attempts: attempt,
            }))
            return
          }

          console.warn(`[PLAYER] ${data.details} (${status}), essai ${attempt}, nouvel essai dans ${decision.delayMs}ms`)
          clearRetryTimer()
          retryTimer = setTimeout(() => {
            retryTimer = null
            if (hlsRef.current !== hls) return
            if (reloadManifest) {
              hls.loadSource(currentVideoUrl.current)
            } else {
              // Resumes from the current position, what is already buffered is kept
              hls.startLoad()
            }
          }, decision.delayMs)
        }

        // Start again with a new HLS.js instance, at a given position
        const rebuild = (position: number, resume: boolean) => {
          clearRetryTimer()
          if (bufferCheckIntervalRef.current) {
            clearInterval(bufferCheckIntervalRef.current)
            bufferCheckIntervalRef.current = null
          }
          if (hlsRef.current) {
            hlsRef.current.destroy()
          }
          resetFailureRun()
          isRecoveringRef.current = true
          console.log(`[PLAYER] Reprise de la lecture à ${position.toFixed(1)}s`)

          const newHls = new Hls(getRecoveryConfig(position))
          hlsRef.current = newHls

          if (position <= 5) {
            video.currentTime = 0
            video.load()
          }

          watchLoading(newHls)
          newHls.on(Hls.Events.MANIFEST_PARSED, () => {
            applyPreferredAudio(newHls, 'Reprise')
            if (position > 5) {
              video.currentTime = position
            }
            if (resume) {
              video.play().catch(() => {
                cbRef.current.setIsLoading(false)
              })
            }
            setTimeout(() => {
              isRecoveringRef.current = false
            }, 2000)
          })

          newHls.loadSource(currentVideoUrl.current)
          newHls.attachMedia(video)
        }

        // Fatal error that is not a load failure (decoding, internal error)
        const recoverPlayback = (hls: Hls, data: ErrorData) => {
          const now = Date.now()
          if (now - playbackRecovery.lastAt > 30000) playbackRecovery.count = 0
          playbackRecovery.lastAt = now
          playbackRecovery.count++

          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && playbackRecovery.count <= 2) {
            console.log('[PLAYER] Tentative de récupération média...')
            hls.recoverMediaError()
          } else if (playbackRecovery.count <= 3) {
            rebuild(lastKnownPositionRef.current || video.currentTime || 0, !video.paused)
          } else {
            stopWithMessage('unavailable', decodeFailureIncident({
              played: playedRef.current,
              type: data.type,
              details: data.details,
              recoveries: playbackRecovery.count - 1,
            }))
          }
        }

        // Buffer incidents that HLS.js reports without stopping
        const handleBufferIncident = (hls: Hls, data: ErrorData) => {
          const now = Date.now()

          // Start counting again when the last incident is more than 30s old
          if (now - lastBufferIncidentTimeRef.current > 30000) {
            stallCountRef.current = 0
            bufferAppendErrorCountRef.current = 0
          }
          lastBufferIncidentTimeRef.current = now

          if (data.details === 'bufferStalledError') {
            stallCountRef.current++
            console.log(`[PLAYER] Buffer stall (${stallCountRef.current}/10)`)

            // Après plusieurs stalls, tenter un nudge de position
            if (stallCountRef.current >= 5) {
              const bufferedEnd = video.buffered.length > 0
                ? video.buffered.end(video.buffered.length - 1)
                : 0
              if (bufferedEnd > video.currentTime + 1) {
                // Il y a du buffer devant nous, forcer un petit saut
                console.log(`[PLAYER] Nudge +0.5s pour débloquer (buffer: ${bufferedEnd.toFixed(1)}s)`)
                video.currentTime = Math.min(video.currentTime + 0.5, bufferedEnd - 0.5)
                stallCountRef.current = 0
              }
            }

            // Si trop de stalls consécutifs, essayer recoverMediaError
            if (stallCountRef.current >= 10) {
              console.warn('[PLAYER] Trop de stalls, tentative de récupération média...')
              hls.recoverMediaError()
              stallCountRef.current = 0
            }
          } else if (data.details === 'bufferAppendError') {
            bufferAppendErrorCountRef.current++
            console.log(`[PLAYER] Buffer append error (${bufferAppendErrorCountRef.current}/3)`)

            // Les bufferAppendError surviennent souvent après un seek
            // Après plusieurs erreurs, flush et relance
            if (bufferAppendErrorCountRef.current >= 3) {
              console.warn('[PLAYER] Flush buffer et récupération après bufferAppendErrors...')
              hls.recoverMediaError()
              bufferAppendErrorCountRef.current = 0
            }
          }
        }

        // Follow the loads and the errors of an HLS.js instance
        const watchLoading = (hls: Hls) => {
          hls.on(Hls.Events.MANIFEST_LOADED, () => noteLoaded('playlist:manifest'))
          hls.on(Hls.Events.LEVEL_LOADED, () => noteLoaded('playlist:level'))
          hls.on(Hls.Events.AUDIO_TRACK_LOADED, () => noteLoaded('playlist:audioTrack'))
          hls.on(Hls.Events.FRAG_LOADED, (_event, data) => noteLoaded(`frag:${data.frag.type}`))

          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal) {
              handleBufferIncident(hls, data)
              return
            }
            console.error('[PLAYER] Erreur HLS:', data.type, data.details)
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              handleLoadFailure(hls, data)
            } else {
              recoverPlayback(hls, data)
            }
          })
        }

        hlsRecoveryRef.current = watchLoading
        retryPlaybackRef.current = () => {
          rebuild(lastKnownPositionRef.current || video.currentTime || 0, true)
          return true
        }

        const hls = new Hls(HLS_PLAYBACK_CONFIG)
        hlsRef.current = hls
        
        if (lastKnownPositionRef.current === 0) {
          video.currentTime = 0
          video.load()
        }
        
        watchLoading(hls)
        // A finished playlist carries the total duration: no need to ask the
        // server to probe the original file.
        hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
          reportDuration({ from: 'playlist', seconds: playlistDuration(data.details) })
        })
        hls.loadSource(currentVideoUrl.current)
        hls.attachMedia(video)
        
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (lastKnownPositionRef.current > 5 && video.currentTime < 5) {
            video.currentTime = lastKnownPositionRef.current
          }
          
          // Appliquer la piste audio préférée
          applyPreferredAudio(hls, 'MANIFEST_PARSED')
          
          if (bufferCheckIntervalRef.current) {
            clearInterval(bufferCheckIntervalRef.current)
            bufferCheckIntervalRef.current = null
          }
          
          setIsPreTranscoded(true)
          setMaxSeekableTime(Infinity)
          
          let hasStarted = false
          
          bufferCheckIntervalRef.current = setInterval(() => {
            if (hasStarted) {
              if (bufferCheckIntervalRef.current) {
                clearInterval(bufferCheckIntervalRef.current)
                bufferCheckIntervalRef.current = null
              }
              return
            }
            
            let bufferedSeconds = 0
            if (video.buffered.length > 0) {
              bufferedSeconds = video.buffered.end(0) - video.buffered.start(0)
            }
            
            // Contenu pré-transcodé : démarrage rapide dès 2s de buffer
            if (bufferedSeconds >= 2) {
              hasStarted = true
              if (bufferCheckIntervalRef.current) {
                clearInterval(bufferCheckIntervalRef.current)
                bufferCheckIntervalRef.current = null
              }
              setBufferReady(true)
              
              const wasMuted = video.muted
              video.muted = true
              
              video.play().then(() => {
                setIsPlaying(true)
                cbRef.current.setIsLoading(false)
                setTimeout(() => { video.muted = wasMuted }, 100)
              }).catch((err) => {
                console.warn('[PLAYER] Autoplay bloqué:', err.message)
                video.muted = wasMuted
                cbRef.current.setIsLoading(false)
              })
            }
          }, 250)
        })
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        // Safari support natif HLS
        video.src = currentVideoUrl.current
        video.load()
        setBufferReady(true)
      } else {
        console.error('[PLAYER] HLS non supporté sur ce navigateur')
        cbRef.current.setError(
          'Format vidéo non supporté sur ce navigateur',
          unsupportedFormatIncident(typeof navigator === 'undefined' ? null : navigator.userAgent),
        )
        return
      }
    } else {
      // Vidéo normale (MP4)
      setBufferReady(true)
      video.src = currentVideoUrl.current
      video.load()
    }
    
    // Autoplay
    const tryAutoplay = async () => {
      const isHLSUrl = src.includes('/api/hls')
      if (isHLSUrl && !bufferReady) return
      
      try {
        if (video.readyState < 2) {
          await new Promise(resolve => setTimeout(resolve, 500))
        }
        
        const playPromise = video.play()
        hasStartedPlaying.current = true
        
        if (playPromise !== undefined) {
          await playPromise
        }
        
        setIsPlaying(true)
        cbRef.current.setIsLoading(false)
      } catch (err: unknown) {
        console.log('[PLAYER] Autoplay bloqué:', err instanceof Error ? err.message : err)
        cbRef.current.setIsLoading(false)
      }
    }
    
    const handleCanPlay = () => {
      const isHLSUrl = src.includes('/api/hls')
      if (!isHLSUrl) {
        cbRef.current.setIsLoading(false)
        tryAutoplay()
      }
    }
    
    const handleCanPlayThrough = () => {
      const isHLSUrl = src.includes('/api/hls')
      if (!isHLSUrl && !isPlaying) {
        tryAutoplay()
      }
    }
    
    const handlePlay = () => {
      hasStartedPlaying.current = true
      setIsPlaying(true)
      cbRef.current.setIsLoading(false)
    }
    
    const handlePause = () => {
      setIsPlaying(false)
    }
    
    const handleTimeUpdate = () => {
      const currentPos = video.currentTime
      const lastTime = lastTimeRef.current
      
      if (currentPos > 1 && !isRecoveringRef.current) {
        lastKnownPositionRef.current = currentPos
      }
      
      if (Math.abs(currentPos - lastTime) > 10 && lastTime > 0.1 && !isSeeking && !isRecoveringRef.current) {
        console.warn(`[PLAYER] SAUT DÉTECTÉ: ${lastTime.toFixed(1)}s → ${currentPos.toFixed(1)}s (delta: ${(currentPos - lastTime).toFixed(1)}s)`)
        
        if (currentPos < 5 && lastKnownPositionRef.current > 30) {
          console.log(`[PLAYER] RÉCUPÉRATION: Restauration vers ${lastKnownPositionRef.current.toFixed(1)}s`)
          isRecoveringRef.current = true
          video.currentTime = lastKnownPositionRef.current
          setTimeout(() => {
            isRecoveringRef.current = false
          }, 2000)
          return
        }
      }
      
      lastTimeRef.current = currentPos
      setCurrentTime(currentPos)
      
      if (!realDurationRef.current) {
        reportDuration({ from: 'element', seconds: mediaElementDuration(video.duration) })
      }
      
      const actualDuration = realDurationRef.current || video.duration
      if (video.buffered.length > 0 && actualDuration > 0) {
        const bufferedEnd = video.buffered.end(video.buffered.length - 1)
        setBuffered((bufferedEnd / actualDuration) * 100)
        
        const newMaxSeekable = bufferedEnd + 10
        if (Math.abs(newMaxSeekable - maxSeekableTime) > 5) {
          setMaxSeekableTime(newMaxSeekable)
        }
      }
      
      // Next episode check
      const videoDuration = isFinite(video.duration) && video.duration > 0 ? video.duration : 0
      const totalDuration = realDurationRef.current || videoDuration || duration
      cbRef.current.checkNextEpisode(currentPos, totalDuration)
    }
    
    const handleLoadedMetadata = () => {
      if (!realDurationRef.current) {
        reportDuration({ from: 'element', seconds: mediaElementDuration(video.duration) })
      }
    }
    
    const handleLoadedData = () => {
      const isHLSUrl = src.includes('/api/hls')
      if (!isHLSUrl && !isPlaying && video.readyState >= 3) {
        tryAutoplay()
      }
    }
    
    const handleWaiting = () => cbRef.current.setIsLoading(true)
    const handlePlaying = () => {
      playedRef.current = true
      cbRef.current.setIsLoading(false)
    }
    const handleSeeking = () => setIsSeeking(true)
    const handleSeeked = () => {
      setIsSeeking(false)
      
      // Resynchroniser les sous-titres après un seek
      const textTracks = Array.from(video.textTracks)
      const activeTrack = textTracks.find(t => t.mode === 'showing')
      if (activeTrack) {
        activeTrack.mode = 'disabled'
        requestAnimationFrame(() => {
          activeTrack.mode = 'showing'
          console.log(`[PLAYER] Sous-titres resynchronisés après seek à ${video.currentTime.toFixed(1)}s`)
        })
      }
    }
    
    const handleError = () => {
      if (video.error) {
        console.error('[PLAYER] Erreur vidéo:', video.error)
        // While a language changes by remuxing, the audio manager shows and
        // reports its own message for the same error
        cbRef.current.setError(
          PLAYBACK_ERROR_MESSAGES[mediaElementErrorReason(video.error.code)],
          remuxErrorWatchRef.current
            ? null
            : mediaElementIncident({ played: playedRef.current, code: video.error.code, message: video.error.message }),
        )
      }
      cbRef.current.setIsLoading(false)
    }

    // Ajouter les événements
    video.addEventListener('loadeddata', handleLoadedData)
    video.addEventListener('loadedmetadata', handleLoadedMetadata)
    video.addEventListener('canplay', handleCanPlay)
    video.addEventListener('canplaythrough', handleCanPlayThrough)
    video.addEventListener('play', handlePlay)
    video.addEventListener('pause', handlePause)
    video.addEventListener('timeupdate', handleTimeUpdate)
    video.addEventListener('waiting', handleWaiting)
    video.addEventListener('playing', handlePlaying)
    video.addEventListener('seeking', handleSeeking)
    video.addEventListener('seeked', handleSeeked)
    video.addEventListener('error', handleError)

    return () => {
      cancelPendingRetry()
      retryPlaybackRef.current = null
      hlsRecoveryRef.current = null
      if (bufferCheckIntervalRef.current) {
        clearInterval(bufferCheckIntervalRef.current)
        bufferCheckIntervalRef.current = null
      }
      if (subtitleAbortControllerRef.current) {
        subtitleAbortControllerRef.current.abort()
        subtitleAbortControllerRef.current = null
      }
      if (hlsRef.current) {
        hlsRef.current.destroy()
        hlsRef.current = null
      }
      video.removeEventListener('loadeddata', handleLoadedData)
      video.removeEventListener('loadedmetadata', handleLoadedMetadata)
      video.removeEventListener('canplay', handleCanPlay)
      video.removeEventListener('canplaythrough', handleCanPlayThrough)
      video.removeEventListener('play', handlePlay)
      video.removeEventListener('pause', handlePause)
      video.removeEventListener('timeupdate', handleTimeUpdate)
      video.removeEventListener('waiting', handleWaiting)
      video.removeEventListener('playing', handlePlaying)
      video.removeEventListener('seeking', handleSeeking)
      video.removeEventListener('seeked', handleSeeked)
      video.removeEventListener('error', handleError)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  return {
    isPlaying,
    currentTime,
    duration,
    buffered,
    isSeeking,
    isDragging,
    bufferReady,
    maxSeekableTime,
    seekWarning,
    isPreTranscoded,
    setIsDragging,
    setSeekWarning,
    setMaxSeekableTime,
    realDurationRef,
    getAudioTrack,
    handlePlayPause,
    handleSkip,
    retryPlayback
  }
}
