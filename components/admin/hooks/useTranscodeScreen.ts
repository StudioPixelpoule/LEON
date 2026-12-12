'use client'

/**
 * Reads GET /api/transcode?quick=true for the Transcodage screen (ADMIN-3B)
 * and sends its actions to the existing routes.
 *
 * Refresh: every 5 seconds while a conversion exists, every 30 seconds
 * otherwise; nothing while the tab is hidden; at once when the tab comes back
 * and after each action. The last state received stays on screen when a
 * refresh fails.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { refreshDelay, toTranscodeScreen, type TranscodeReading, type TranscodeScreenState } from '@/lib/admin-transcode'
import { NasOnlyError, nasOnlyMessage } from '@/lib/nas-only'
import { sessionFetch } from '@/lib/session-client'

export const TRANSCODE_STATE_URL = '/api/transcode?quick=true'
export const TRANSCODE_URL = '/api/transcode'
export const TRANSCODE_QUEUE_URL = '/api/admin/transcode-queue'

/** Answer of the action routes: `success` false is a refusal (job not found…) */
export interface ActionAnswer {
  success?: boolean
  message?: string
  cleaned?: string[]
  error?: string
}

/** POST a JSON body; throws on an HTTP error or a refusal */
export async function postAction(url: string, body: Record<string, unknown>): Promise<ActionAnswer> {
  const response = await sessionFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'include',
    cache: 'no-store',
  })
  const answer = (await response.json().catch(() => ({}))) as ActionAnswer
  const offNas = nasOnlyMessage(answer)
  if (offNas) throw new NasOnlyError(offNas)
  if (!response.ok || answer.success === false) {
    throw new Error(answer.error || answer.message || `HTTP ${response.status}`)
  }
  return answer
}

export interface TranscodeScreenData {
  screen: TranscodeScreenState | null
  /** The last request failed (the previous state, if any, is kept) */
  failed: boolean
  /** Moment the state was read (ms), for the estimated end */
  readAt: number
  /** Reads the state again at once */
  refresh: () => Promise<void>
}

export function useTranscodeScreen(): TranscodeScreenData {
  const [data, setData] = useState<Omit<TranscodeScreenData, 'refresh'>>({ screen: null, failed: false, readAt: 0 })
  const refreshRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let controller: AbortController | null = null
    let visible = false
    let latest: TranscodeScreenState | null = null

    function schedule() {
      if (timer !== null) clearTimeout(timer)
      timer = visible ? setTimeout(() => void load(), refreshDelay(latest)) : null
    }

    async function load() {
      controller?.abort()
      const current = new AbortController()
      controller = current
      try {
        const response = await sessionFetch(TRANSCODE_STATE_URL, { cache: 'no-store', credentials: 'include', signal: current.signal })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const reading = (await response.json()) as TranscodeReading
        const now = Date.now()
        latest = toTranscodeScreen(reading, now)
        setData({ screen: latest, failed: false, readAt: now })
      } catch (error) {
        if ((error as Error).name === 'AbortError') return
        console.warn('[ADMIN] Transcode state unavailable:', error)
        setData((previous) => ({ ...previous, failed: true }))
      }
      if (controller === current) schedule()
    }

    function onVisibilityChange() {
      visible = document.visibilityState !== 'hidden'
      if (visible) {
        void load()
      } else {
        if (timer !== null) clearTimeout(timer)
        timer = null
        controller?.abort()
      }
    }

    refreshRef.current = load
    onVisibilityChange()
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      visible = false
      if (timer !== null) clearTimeout(timer)
      controller?.abort()
      refreshRef.current = async () => {}
    }
  }, [])

  const refresh = useCallback(() => refreshRef.current(), [])

  return { ...data, refresh }
}
