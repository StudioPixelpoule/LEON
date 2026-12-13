/**
 * One shared load of YouTube's IFrame API, for every trailer on the page.
 *
 * YouTube announces it is ready through a single global function,
 * window.onYouTubeIframeAPIReady. When each player set it for itself, the
 * last one to arrive (a sheet opened while the API was still loading)
 * replaced the one before (the hero's trailer), which then never started.
 * Here the function is set once, keeps whatever was already there, and
 * settles one promise that every player waits on.
 */

export const YOUTUBE_IFRAME_API_SRC = 'https://www.youtube.com/iframe_api'

/** The load in progress; cleared once it settles, so a failed load can be tried again */
let pending: Promise<void> | null = null

/** True once YT.Player can be constructed */
export function isYouTubeIframeApiReady(): boolean {
  return typeof window !== 'undefined' && typeof window.YT?.Player === 'function'
}

/**
 * Resolves once YT.Player is usable: at once when the API is already there,
 * otherwise when YouTube calls window.onYouTubeIframeAPIReady. The script is
 * added only if the page does not have it yet. Rejects if the script fails to
 * load (network, blocker); a later call then tries again.
 */
export function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('[TRAILER] API YouTube indisponible côté serveur'))
  }
  if (isYouTubeIframeApiReady()) return Promise.resolve()
  if (pending) return pending

  const load = new Promise<void>((resolve, reject) => {
    // Kept and called first: another script on the page may rely on it
    const previous: (() => void) | undefined = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === 'function') {
        try {
          previous()
        } catch (error) {
          console.error('[TRAILER] Rappel YouTube précédent en erreur', error)
        }
      }
      resolve()
    }

    let script = document.querySelector<HTMLScriptElement>(`script[src="${YOUTUBE_IFRAME_API_SRC}"]`)
    // window.YT without Player: the API is on its way, loaded by something else
    if (!script && !window.YT) {
      script = document.createElement('script')
      script.src = YOUTUBE_IFRAME_API_SRC
      script.async = true
      document.head.appendChild(script)
    }
    if (script) {
      const failed = script
      failed.addEventListener('error', () => {
        // Taken away so that the next attempt adds a fresh one
        failed.remove()
        reject(new Error('[TRAILER] Le script de l\'API YouTube n\'a pas pu être chargé'))
      }, { once: true })
    }
  })

  pending = load
  const settle = () => {
    if (pending === load) pending = null
  }
  load.then(settle, settle)
  return load
}
