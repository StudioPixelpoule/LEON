/**
 * Hook: useControlsVisibility
 * Gère l'affichage/masquage automatique des contrôles du lecteur vidéo
 * 
 * - Affiche les contrôles au mouvement de souris
 * - Les masque automatiquement après 3 secondes si la vidéo joue
 * - Bloque le masquage si le menu settings est ouvert
 * - Keeps them shown while the progress bar is being dragged
 */

import { useState, useRef, useEffect, useCallback, RefObject } from 'react'

const HIDE_DELAY_MS = 3000

interface UseControlsVisibilityOptions {
  videoRef: RefObject<HTMLVideoElement>
  isPlaying: boolean
  showSettingsMenu: boolean
  /** The progress bar is being dragged: the controls stay */
  isDragging?: boolean
}

interface UseControlsVisibilityReturn {
  showControls: boolean
  setShowControls: (show: boolean) => void
  handleMouseMove: () => void
}

/**
 * Hook pour gérer la visibilité des contrôles du lecteur
 */
export function useControlsVisibility({
  videoRef,
  isPlaying,
  showSettingsMenu,
  isDragging = false
}: UseControlsVisibilityOptions): UseControlsVisibilityReturn {
  const [showControls, setShowControls] = useState(true)
  const hideControlsTimeout = useRef<NodeJS.Timeout>()

  // Masquer automatiquement les contrôles quand la vidéo joue
  useEffect(() => {
    // A finger on the bar sends no mouse move: without this the controls
    // would go away under it. The timer starts again when the drag ends.
    if (isDragging) {
      if (hideControlsTimeout.current) {
        clearTimeout(hideControlsTimeout.current)
      }
      setShowControls(true)
      return
    }

    if (isPlaying && !showSettingsMenu) {
      if (hideControlsTimeout.current) {
        clearTimeout(hideControlsTimeout.current)
      }
      hideControlsTimeout.current = setTimeout(() => {
        setShowControls(false)
      }, HIDE_DELAY_MS)
    }

    return () => {
      if (hideControlsTimeout.current) {
        clearTimeout(hideControlsTimeout.current)
      }
    }
  }, [isPlaying, showSettingsMenu, isDragging])

  // Afficher les contrôles au mouvement de souris, relancer le timer
  const handleMouseMove = useCallback(() => {
    setShowControls(true)

    if (hideControlsTimeout.current) {
      clearTimeout(hideControlsTimeout.current)
    }

    // Vérifier l'état réel de la vidéo, pas juste le state
    const videoElement = videoRef.current
    const actuallyPlaying = videoElement && !videoElement.paused && !videoElement.ended

    if ((actuallyPlaying || isPlaying) && !showSettingsMenu && !isDragging) {
      hideControlsTimeout.current = setTimeout(() => {
        setShowControls(false)
      }, HIDE_DELAY_MS)
    }
  }, [isPlaying, showSettingsMenu, isDragging, videoRef])

  return {
    showControls,
    setShowControls,
    handleMouseMove
  }
}
