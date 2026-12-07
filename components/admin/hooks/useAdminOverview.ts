'use client'

/**
 * Reads GET /api/admin/overview for the admin dashboard and the shell (queue
 * counter, version). Loads when the tab is visible, then every 30 seconds
 * while it stays visible; nothing is requested while the tab is hidden, and
 * coming back to the tab refreshes at once.
 *
 * The last figures received stay on screen when a refresh fails.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { AdminOverview } from '@/lib/admin-overview'
import { sessionFetch } from '@/lib/session-client'

export const OVERVIEW_URL = '/api/admin/overview'
export const OVERVIEW_REFRESH_MS = 30_000

export interface AdminOverviewState {
  overview: AdminOverview | null
  /** The last request failed (the previous figures, if any, are kept) */
  failed: boolean
}

export interface AdminOverviewData extends AdminOverviewState {
  /** Reads the figures again at once (after a screen changed the catalogue) */
  refresh: () => Promise<void>
}

export function useAdminOverview(): AdminOverviewData {
  const [state, setState] = useState<AdminOverviewState>({ overview: null, failed: false })
  const refreshRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null
    let controller: AbortController | null = null

    async function load() {
      controller?.abort()
      const current = new AbortController()
      controller = current
      try {
        const response = await sessionFetch(OVERVIEW_URL, { cache: 'no-store', signal: current.signal })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const overview = (await response.json()) as AdminOverview
        setState({ overview, failed: false })
      } catch (error) {
        if ((error as Error).name === 'AbortError') return
        console.warn('[ADMIN] Overview unavailable:', error)
        setState((previous) => ({ overview: previous.overview, failed: true }))
      }
    }

    function start() {
      if (timer !== null) return
      void load()
      timer = setInterval(() => void load(), OVERVIEW_REFRESH_MS)
    }

    function stop() {
      if (timer !== null) clearInterval(timer)
      timer = null
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') stop()
      else start()
    }

    refreshRef.current = load
    onVisibilityChange()
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      stop()
      controller?.abort()
      refreshRef.current = async () => {}
    }
  }, [])

  const refresh = useCallback(() => refreshRef.current(), [])

  return { ...state, refresh }
}
