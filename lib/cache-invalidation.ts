/**
 * Système centralisé d'invalidation de cache.
 * Permet aux routes admin, au watcher et au transcodage de forcer le
 * rafraîchissement des caches en mémoire des routes publiques
 * (/api/media/grouped, /api/series/list, /api/stats/dashboard).
 *
 * The timestamp lives on globalThis rather than in a module variable: Next.js
 * may load this module more than once in the same process (one copy per route
 * bundle, and again after a hot reload in development), and a module variable
 * would then let a route keep serving a cache another copy has invalidated.
 */

const INVALIDATION_KEY = Symbol.for('leon.mediaCacheLastInvalidation')

type InvalidationHolder = typeof globalThis & { [INVALIDATION_KEY]?: number }

const holder = globalThis as InvalidationHolder

export function invalidateMediaCaches(): void {
  holder[INVALIDATION_KEY] = Date.now()
  console.log('[CACHE] Caches médias invalidés')
}

export function getLastInvalidation(): number {
  return holder[INVALIDATION_KEY] ?? 0
}
