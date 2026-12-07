'use client'

/**
 * Film requests of the Médiathèque list (ADMIN-4B), on the existing routes:
 * GET /api/media-requests (admin answer: every request, with the display name
 * of the person and whether the account is a test account), then
 * PATCH /api/media-requests/[id] with { status } for each action.
 *
 * One reading when the screen opens; after an action accepted by the route,
 * the request changes status here without reading everything again (the
 * route looks up every account one by one).
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { toRequestRows, withStatus, type MediaRequestAnswer, type RequestRow, type RequestStatus } from '@/lib/admin-requests'
import { sessionFetch } from '@/lib/session-client'

export const MEDIA_REQUESTS_URL = '/api/media-requests'

export function mediaRequestUrl(id: string): string {
  return `${MEDIA_REQUESTS_URL}/${encodeURIComponent(id)}`
}

export type RequestsStatus = 'loading' | 'ready' | 'failed'

export interface LibraryRequests {
  rows: RequestRow[]
  status: RequestsStatus
  /** Ids whose change of status is on its way */
  busyIds: ReadonlySet<string>
  reload: () => Promise<void>
  /** Sends the new status; true when the route accepted it */
  setStatus: (id: string, status: RequestStatus) => Promise<boolean>
}

export function useLibraryRequests(): LibraryRequests {
  const [rows, setRows] = useState<RequestRow[]>([])
  const [status, setLoadStatus] = useState<RequestsStatus>('loading')
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const reload = useCallback(async () => {
    try {
      const response = await sessionFetch(MEDIA_REQUESTS_URL, { credentials: 'include' })
      const data = (await response.json()) as { success?: boolean; requests?: MediaRequestAnswer[]; error?: string }
      if (!response.ok || !data.success || !Array.isArray(data.requests)) {
        throw new Error(data.error || `HTTP ${response.status}`)
      }
      if (!mounted.current) return
      setRows(toRequestRows(data.requests))
      setLoadStatus('ready')
    } catch (error) {
      console.warn('[ADMIN] Film requests unavailable:', error)
      if (mounted.current) setLoadStatus('failed')
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const setStatus = useCallback(async (id: string, next: RequestStatus) => {
    setBusyIds((previous) => new Set(previous).add(id))
    try {
      const response = await sessionFetch(mediaRequestUrl(id), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next }),
        credentials: 'include',
      })
      const data = (await response.json().catch(() => ({}))) as { success?: boolean; data?: { updated_at?: string }; error?: string }
      if (!response.ok || !data.success) throw new Error(data.error || `HTTP ${response.status}`)
      if (mounted.current) {
        setRows((previous) => withStatus(previous, id, next, data.data?.updated_at ?? new Date().toISOString()))
      }
      return true
    } catch (error) {
      console.error('[ADMIN] Film request update failed:', error)
      return false
    } finally {
      if (mounted.current) {
        setBusyIds((previous) => {
          const remaining = new Set(previous)
          remaining.delete(id)
          return remaining
        })
      }
    }
  }, [])

  return { rows, status, busyIds, reload, setStatus }
}
