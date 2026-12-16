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

/**
 * Longest wait for YouTube to say its API is ready. When the API loads only
 * half (its first script arrives, the second is blocked or never ends),
 * YouTube never calls back and never fails: without a bound, every trailer of
 * the page would wait forever and none would try again. Normally the API is
 * ready in well under 2 s (the trailer shows 1.6 s after a sheet opens,
 * BANDES-ANNONCES-2); 15 s leaves a wide margin for a TV or a phone on a slow
 * network. Past it the picture simply stays, and the next trailer tries again.
 */
export const YOUTUBE_IFRAME_API_TIMEOUT_MS = 15_000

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
 * load (network, blocker), or if the API is still not ready after
 * YOUTUBE_IFRAME_API_TIMEOUT_MS; a later call then tries again.
 */
export function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('[TRAILER] API YouTube indisponible côté serveur'))
  }
  if (isYouTubeIframeApiReady()) return Promise.resolve()
  if (pending) return pending

  const load = new Promise<void>((resolve, reject) => {
    // Half-loaded API: give up, the waiting players keep their picture
    const timeout = setTimeout(() => {
      reject(new Error(`[TRAILER] L'API YouTube n'est pas prête après ${YOUTUBE_IFRAME_API_TIMEOUT_MS / 1000} s`))
    }, YOUTUBE_IFRAME_API_TIMEOUT_MS)

    // Kept and called first: another script on the page may rely on it.
    // Left in place after a timeout: a late arrival still reaches it, and
    // the next call finds the API ready.
    const previous: (() => void) | undefined = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeout)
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
        clearTimeout(timeout)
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
