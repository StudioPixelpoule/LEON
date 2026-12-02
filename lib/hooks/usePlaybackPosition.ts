/**
 * Hook: usePlaybackPosition
 * Charge la position sauvegardée au montage (avec retry)
 * Sauvegarde automatiquement la position de lecture toutes les 10s (avec retry)
 * Sauvegarde fiable au démontage via navigator.sendBeacon
 * Permet de reprendre un film là où on l'a arrêté
 *
 * The server takes the user from the session: userId is never sent, it only
 * tells the hook that the session changed.
 *
 * End of playback: as soon as playback crosses the completion threshold, the
 * hook tells the server once, which records the watch history line and clears
 * the position. Leaving the player past the threshold does the same if it was
 * not done yet. One history line per viewing: threshold, unmount, the ended
 * event and the next-episode switch (markAsFinished) all go through the same
 * state. Going back under the threshold resumes normal saving.
 */

import { useEffect, useRef, useState, useCallback } from 'react'
import { resolvePositionAction } from '@/lib/playback-positions'
import { sessionFetch } from '@/lib/session-client'

interface UsePlaybackPositionOptions {
  mediaId: string | null
  currentTime: number
  duration: number
  enabled?: boolean
  mediaType?: 'movie' | 'episode'
  userId?: string | null
}

const SAVE_INTERVAL = 10_000 // Sauvegarder toutes les 10 secondes
const MIN_TIME_TO_SAVE = 30 // Ne sauvegarder qu'après 30s de visionnage
const MAX_LOAD_RETRIES = 2 // Nombre max de tentatives pour charger la position
const LOAD_RETRY_DELAY = 2_000 // Délai entre tentatives de chargement (ms)
const MAX_SAVE_RETRIES = 2 // Nombre max de tentatives pour sauvegarder

/**
 * True when the server would treat this position as a finished media. Uses the
 * server's own rule on the values as they are sent (floored), so the player
 * and the routes can never disagree. Unknown duration: never finished.
 */
function isCompletedPosition(time: number, duration: number): boolean {
  const sentDuration = duration > 0 ? Math.floor(duration) : null
  return resolvePositionAction(Math.floor(time), sentDuration) === 'completed'
}

/** How the server is told that a viewing is over. */
type FinishRequest =
  /** Position past the threshold: the server records the history line and clears the position. */
  | 'announce'
  /** History line already recorded for this viewing: only clear the position (position 0). */
  | 'clear'
  /** Finished under the threshold (next episode during the credits): DELETE with history. */
  | 'close'

/**
 * Sauvegarder la position via sendBeacon (fiable au démontage/fermeture)
 * sendBeacon envoie un POST avec Content-Type: text/plain par défaut.
 * On utilise un Blob JSON pour garantir le bon format.
 */
function savePositionBeacon(
  mediaId: string,
  position: number,
  duration: number | null,
  mediaType: string
): boolean {
  try {
    const payload = JSON.stringify({
      mediaId,
      position: Math.floor(position),
      duration: duration && duration > 0 ? Math.floor(duration) : null,
      media_type: mediaType
    })
    const blob = new Blob([payload], { type: 'application/json' })
    return navigator.sendBeacon('/api/playback-position/beacon', blob)
  } catch {
    return false
  }
}

/**
 * Sauvegarder la position via fetch avec retry automatique
 */
async function savePositionWithRetry(
  mediaId: string,
  position: number,
  duration: number | null,
  mediaType: string,
  retries = MAX_SAVE_RETRIES
): Promise<boolean> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await sessionFetch('/api/playback-position', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaId,
          position: Math.floor(position),
          duration: duration && duration > 0 ? Math.floor(duration) : null,
          media_type: mediaType
        })
      })

      if (response.ok) return true

      // Si erreur serveur (5xx), retry
      if (response.status >= 500 && attempt < retries) {
        await new Promise(r => setTimeout(r, 1_000 * (attempt + 1)))
        continue
      }

      return false
    } catch {
      // Erreur réseau, retry si tentatives restantes
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, 1_000 * (attempt + 1)))
        continue
      }
      return false
    }
  }
  return false
}

/** Removes the position and lets the server record the history line from the stored position. */
async function deletePositionWithHistory(
  mediaId: string,
  mediaType: string,
  keepalive = false
): Promise<boolean> {
  try {
    const params = new URLSearchParams({ mediaId })
    params.append('recordHistory', 'true')
    params.append('mediaType', mediaType)
    const response = await sessionFetch(`/api/playback-position?${params.toString()}`, {
      method: 'DELETE',
      keepalive
    })
    return response.ok
  } catch {
    return false
  }
}

/** sendBeacon first (survives the page closing), keepalive fetch if the browser refuses it. */
function sendPositionOnExit(
  mediaId: string,
  position: number,
  duration: number | null,
  mediaType: string
): void {
  if (savePositionBeacon(mediaId, position, duration, mediaType)) return

  console.warn('[PLAYBACK] sendBeacon échoué, fallback fetch')
  sessionFetch('/api/playback-position', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({
      mediaId,
      position: Math.floor(position),
      duration: duration && duration > 0 ? Math.floor(duration) : null,
      media_type: mediaType
    })
  }).catch(() => {})
}

export function usePlaybackPosition({
  mediaId,
  currentTime,
  duration,
  enabled = true,
  mediaType = 'movie',
  userId
}: UsePlaybackPositionOptions) {
  const lastSavedTimeRef = useRef<number>(0)
  const saveIntervalRef = useRef<NodeJS.Timeout | null>(null)
  const [initialPosition, setInitialPosition] = useState<number>(0)
  const hasLoadedPosition = useRef(false)
  const loadRetryCountRef = useRef(0)
  const loadRetryTimerRef = useRef<NodeJS.Timeout | null>(null)
  const currentTimeRef = useRef<number>(currentTime)
  const durationRef = useRef<number>(duration)
  const lastMediaIdRef = useRef<string | null>(null)
  const mediaIdRef = useRef<string | null>(mediaId)
  const enabledRef = useRef(enabled)
  const mediaTypeRef = useRef(mediaType)
  const userIdRef = useRef(userId)

  // End-of-playback state, per media (reset when mediaId changes)
  /** A position under the finish line was seen for this media: guards against stale values right after a media switch. */
  const armedRef = useRef(false)
  /** A watch history line was already recorded for this viewing. */
  const historyRecordedRef = useRef(false)
  /** The server was told the viewing is over and playback is still past the finish line. */
  const finishedRef = useRef(false)
  /** Set when markAsFinished is called under the threshold: from this time on, nothing is saved. */
  const finishLineRef = useRef<number | null>(null)
  const finishInFlightRef = useRef(false)
  /** After a failed attempt, wait for the next interval tick before trying again. */
  const finishRetryBlockedRef = useRef(false)

  // Synchroniser toutes les refs à chaque render
  currentTimeRef.current = currentTime
  durationRef.current = duration
  mediaIdRef.current = mediaId
  enabledRef.current = enabled
  mediaTypeRef.current = mediaType
  userIdRef.current = userId

  // Réinitialiser quand le mediaId change (passage à l'épisode suivant)
  useEffect(() => {
    if (mediaId !== lastMediaIdRef.current) {
      console.log(`[PLAYBACK] 🔄 MediaId changé: ${lastMediaIdRef.current} → ${mediaId}`)
      hasLoadedPosition.current = false
      loadRetryCountRef.current = 0
      lastSavedTimeRef.current = 0
      armedRef.current = false
      historyRecordedRef.current = false
      finishedRef.current = false
      finishLineRef.current = null
      finishInFlightRef.current = false
      finishRetryBlockedRef.current = false
      setInitialPosition(0)
      lastMediaIdRef.current = mediaId

      // Nettoyer un éventuel retry en cours
      if (loadRetryTimerRef.current) {
        clearTimeout(loadRetryTimerRef.current)
        loadRetryTimerRef.current = null
      }
    }
  }, [mediaId])

  // Charger la position sauvegardée au montage (avec retry)
  useEffect(() => {
    if (!enabled || !mediaId || hasLoadedPosition.current) return

    const loadPosition = async () => {
      try {
        const params = new URLSearchParams({ mediaId })
        const response = await sessionFetch(`/api/playback-position?${params.toString()}`)

        if (!response.ok) {
          // Erreur serveur : tenter un retry
          if (response.status >= 500 && loadRetryCountRef.current < MAX_LOAD_RETRIES) {
            loadRetryCountRef.current++
            console.warn(`[PLAYBACK] Erreur serveur ${response.status}, retry ${loadRetryCountRef.current}/${MAX_LOAD_RETRIES}...`)
            loadRetryTimerRef.current = setTimeout(loadPosition, LOAD_RETRY_DELAY * loadRetryCountRef.current)
            return
          }
          hasLoadedPosition.current = true
          return
        }

        const data = await response.json()
        if (data.currentTime && data.currentTime > 0) {
          // Ne pas restaurer si position >= 95% de la durée (film terminé)
          const savedDuration = data.duration || 0
          if (isCompletedPosition(data.currentTime, savedDuration)) {
            console.log(`[PLAYBACK] Position ignorée (fin de lecture): ${Math.floor(data.currentTime)}s / ${Math.floor(savedDuration)}s`)
            // Nettoyer cette position terminée
            const deleteParams = new URLSearchParams({ mediaId })
            deleteParams.append('recordHistory', 'true')
            deleteParams.append('mediaType', mediaType)
            sessionFetch(`/api/playback-position?${deleteParams.toString()}`, {
              method: 'DELETE'
            }).catch(() => {})
            hasLoadedPosition.current = true
            return
          }

          setInitialPosition(data.currentTime)
          lastSavedTimeRef.current = data.currentTime
          console.log(`[PLAYBACK] Position chargée: ${Math.floor(data.currentTime)}s`)
        }
        hasLoadedPosition.current = true
      } catch (error) {
        console.error('[PLAYBACK] Erreur chargement position:', error)
        // Retry automatique en cas d'erreur réseau
        if (loadRetryCountRef.current < MAX_LOAD_RETRIES) {
          loadRetryCountRef.current++
          console.warn(`[PLAYBACK] Retry chargement ${loadRetryCountRef.current}/${MAX_LOAD_RETRIES}...`)
          loadRetryTimerRef.current = setTimeout(loadPosition, LOAD_RETRY_DELAY * loadRetryCountRef.current)
        } else {
          // Abandonner après toutes les tentatives
          hasLoadedPosition.current = true
          console.error('[PLAYBACK] Abandon chargement après retries')
        }
      }
    }

    loadPosition()

    return () => {
      if (loadRetryTimerRef.current) {
        clearTimeout(loadRetryTimerRef.current)
        loadRetryTimerRef.current = null
      }
    }
  }, [mediaId, enabled, userId, mediaType])

  const isPastFinishLine = useCallback((time: number, dur: number): boolean => {
    if (isCompletedPosition(time, dur)) return true
    return finishLineRef.current !== null && time >= finishLineRef.current
  }, [])

  /**
   * Tells the server the current viewing is over, once. A failure leaves the
   * state untouched so the next interval tick tries again.
   */
  const ensureFinished = useCallback(async (): Promise<void> => {
    const id = mediaIdRef.current
    if (!id || finishedRef.current || finishInFlightRef.current) return

    const time = currentTimeRef.current
    const dur = durationRef.current
    const type = mediaTypeRef.current
    const request: FinishRequest = historyRecordedRef.current
      ? 'clear'
      : isCompletedPosition(time, dur) ? 'announce' : 'close'

    finishInFlightRef.current = true
    let success = false
    try {
      if (request === 'announce') {
        success = await savePositionWithRetry(id, time, dur > 0 ? dur : null, type)
      } else if (request === 'clear') {
        success = await savePositionWithRetry(id, 0, null, type)
      } else {
        success = await deletePositionWithHistory(id, type)
      }
    } finally {
      // Media changed meanwhile: the state now belongs to the new media
      if (mediaIdRef.current === id) finishInFlightRef.current = false
    }
    if (mediaIdRef.current !== id) return

    if (success) {
      historyRecordedRef.current = true
      finishedRef.current = true
      console.log(`[PLAYBACK] 🏁 Fin de lecture annoncée (${request}): ${Math.floor(time)}s / ${Math.floor(dur)}s`)
    } else {
      finishRetryBlockedRef.current = true
      console.error(`[PLAYBACK] ❌ Échec annonce fin de lecture (${request}): ${Math.floor(time)}s`)
    }
  }, [])

  /**
   * Reads the current position against the finish line. Under it: normal
   * saving applies (returns false). Past it: announces the end if needed and
   * returns true, so the caller saves nothing.
   */
  const checkFinishLine = useCallback((): boolean => {
    const time = currentTimeRef.current
    const dur = durationRef.current

    if (!isPastFinishLine(time, dur)) {
      // A known duration is required to arm: right after a media switch the
      // time can still be the one of the previous media.
      if (dur > 0) armedRef.current = true
      finishedRef.current = false
      return false
    }

    if (armedRef.current && time >= MIN_TIME_TO_SAVE && !finishRetryBlockedRef.current) {
      void ensureFinished()
    }
    return true
  }, [isPastFinishLine, ensureFinished])

  // Announce the end as soon as playback crosses the threshold
  useEffect(() => {
    if (!enabled || !mediaId) return
    checkFinishLine()
  }, [currentTime, duration, mediaId, enabled, checkFinishLine])

  // Sauvegarder la position périodiquement (avec retry)
  useEffect(() => {
    if (!enabled || !mediaId) return

    const savePosition = async () => {
      const time = currentTimeRef.current
      const dur = durationRef.current

      // Ne rien faire si le film n'a pas encore commencé
      if (time < MIN_TIME_TO_SAVE) return

      // Past the finish line: no position to save; retry the announcement if it failed
      finishRetryBlockedRef.current = false
      if (checkFinishLine()) return

      // Ne sauvegarder que si la position a changé significativement (> 5s)
      if (Math.abs(time - lastSavedTimeRef.current) < 5) return

      const success = await savePositionWithRetry(
        mediaId,
        time,
        dur > 0 ? dur : null,
        mediaType
      )

      if (success) {
        lastSavedTimeRef.current = time
        console.log(`[PLAYBACK] ✅ Position sauvegardée: ${Math.floor(time)}s / ${Math.floor(dur)}s (user: ${userId})`)
      } else {
        console.error(`[PLAYBACK] ❌ Échec sauvegarde après retries: ${Math.floor(time)}s`)
      }
    }

    saveIntervalRef.current = setInterval(savePosition, SAVE_INTERVAL)
    console.log('[PLAYBACK] 🔄 Intervalle de sauvegarde démarré (toutes les 10s)')

    return () => {
      if (saveIntervalRef.current) {
        clearInterval(saveIntervalRef.current)
        console.log('[PLAYBACK] 🛑 Intervalle de sauvegarde arrêté')
      }
    }
  }, [mediaId, enabled, mediaType, userId, checkFinishLine])

  // Sauvegarde fiable au démontage via sendBeacon
  useEffect(() => {
    return () => {
      const time = currentTimeRef.current
      const dur = durationRef.current
      const id = mediaIdRef.current
      const isEnabled = enabledRef.current
      const type = mediaTypeRef.current
      const uid = userIdRef.current

      if (!isEnabled || !id || time <= MIN_TIME_TO_SAVE) return

      // Leaving past the finish line: announce the end unless it is already
      // done or on its way. Never save a position there.
      const pastFinishLine =
        isCompletedPosition(time, dur) ||
        (finishLineRef.current !== null && time >= finishLineRef.current)
      if (pastFinishLine) {
        if (finishedRef.current || finishInFlightRef.current || !armedRef.current) return

        console.log(`[PLAYBACK] 🏁 Fin de lecture annoncée à la sortie (${Math.floor(time)}s / ${Math.floor(dur)}s)`)
        if (historyRecordedRef.current) {
          // History already recorded for this viewing: only clear the position
          sendPositionOnExit(id, 0, null, type)
        } else if (isCompletedPosition(time, dur)) {
          sendPositionOnExit(id, time, dur, type)
        } else {
          void deletePositionWithHistory(id, type, true)
        }
        return
      }

      // Utiliser sendBeacon (garanti même si la page se ferme)
      console.log(`[PLAYBACK] 💾 Sauvegarde finale via sendBeacon: ${Math.floor(time)}s (user: ${uid})`)
      sendPositionOnExit(id, time, dur, type)
    }
  }, []) // Aucune dépendance : on utilise les refs pour lire les valeurs courantes

  /**
   * Explicit end of the viewing (ended event, switch to the next episode).
   * Does nothing if the end was already announced. Called under the
   * threshold (credits), it draws the finish line at the current time so the
   * position is not saved again behind its back.
   */
  const markAsFinished = useCallback(async () => {
    if (!enabled || !mediaId) return

    const time = currentTimeRef.current
    if (!isPastFinishLine(time, durationRef.current)) {
      finishLineRef.current = time
    }
    armedRef.current = true
    await ensureFinished()
  }, [mediaId, enabled, isPastFinishLine, ensureFinished])

  return { initialPosition, markAsFinished }
}
