/**
 * Hook: useKeyboardShortcuts
 * Gère les raccourcis clavier du lecteur vidéo
 * 
 * - Espace / K : Play/Pause
 * - Flèche gauche : Reculer de 10s
 * - Flèche droite : Avancer de 10s
 * - F : Plein écran
 * - M : Mute/Unmute
 * - Escape : Fermer le menu settings ou quitter le plein écran
 */

import { useEffect, useLayoutEffect, useRef, RefObject } from 'react'
import { isVideoFullscreen, exitFullscreen } from '../utils/fullscreenUtils'

interface UseKeyboardShortcutsOptions {
  videoRef: RefObject<HTMLVideoElement>
  onPlayPause: () => void
  onSkip: (seconds: number) => void
  onFullscreen: () => void
  onToggleMute: () => void
  onCloseSettings: () => void
  showSettingsMenu: boolean
}

/**
 * Hook pour les raccourcis clavier du lecteur vidéo
 *
 * One listener, added once: the actions are read from a ref kept up to date.
 * A listener replaced on each render loses keys: a key that renders the
 * player while it is being handled (one that shows the controls again)
 * removes this listener before it runs, and the browser never calls a
 * listener removed or added during the event.
 */
export function useKeyboardShortcuts(options: UseKeyboardShortcutsOptions): void {
  const optionsRef = useRef(options)
  useLayoutEffect(() => {
    optionsRef.current = options
  })

  useEffect(() => {
    const handleKeyPress = (e: KeyboardEvent) => {
      const {
        videoRef, onPlayPause, onSkip, onFullscreen, onToggleMute, onCloseSettings, showSettingsMenu,
      } = optionsRef.current
      if (!videoRef.current) return
      // A key an element of the player already used (the next-episode card's
      // arrows) is not a shortcut. Its stopPropagation() cannot keep the key
      // from this listener: Next.js roots React at the document, where this
      // listener sits too, and React's own listener, added first, runs first.
      if (e.defaultPrevented) return

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault()
          onPlayPause()
          break
        case 'arrowleft':
          e.preventDefault()
          onSkip(-10)
          break
        case 'arrowright':
          e.preventDefault()
          onSkip(10)
          break
        case 'f':
          e.preventDefault()
          onFullscreen()
          break
        case 'm':
          e.preventDefault()
          onToggleMute()
          break
        case 'escape':
          if (showSettingsMenu) {
            onCloseSettings()
          } else if (isVideoFullscreen(videoRef.current || undefined)) {
            exitFullscreen(videoRef.current || undefined)
          }
          break
      }
    }

    document.addEventListener('keydown', handleKeyPress)
    return () => document.removeEventListener('keydown', handleKeyPress)
  }, [])
}
