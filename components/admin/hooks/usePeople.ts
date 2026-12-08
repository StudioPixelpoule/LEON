/**
 * Data of the Personnes screen (ADMIN-5).
 *
 * Reads GET /api/users?includeInProgress=true (the route of the former
 * Utilisateurs sub-tab), again every 30 seconds while the tab is visible, so
 * "who watches now" follows the dashboard. Actions, on the existing routes:
 * - invite and send again: POST /api/admin/invitations (unchanged);
 * - remove a playback position: DELETE /api/users?userId&mediaId (unchanged);
 * - preview, then delete an account or cancel an invitation:
 *   GET and DELETE /api/admin/users/[id] (new).
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { AdminUser } from '@/types/admin'
import type { DeletionMode, DeletionPreview } from '@/lib/admin-people'
import { sessionFetch } from '@/lib/session-client'

export const USERS_URL = '/api/users?includeInProgress=true'
export const INVITATIONS_URL = '/api/admin/invitations'
export const ACCOUNT_URL = '/api/admin/users'

const POLL_INTERVAL_MS = 30_000
const FAILED_MESSAGE = 'Réessayez dans un instant.'
const INVITATION_FAILED_MESSAGE = 'L\'invitation n\'a pas pu être envoyée. Réessayez dans un instant.'

export interface ActionResult {
  ok: boolean
  /** Message in French, ready to show to the admin */
  message: string
}

export type PeopleStatus = 'loading' | 'ready' | 'failed'

interface Answer {
  success?: boolean
  message?: string
  error?: string
}

async function readAnswer(response: Response): Promise<Answer | null> {
  return (await response.json().catch(() => null)) as Answer | null
}

export function usePeople() {
  const [users, setUsers] = useState<AdminUser[]>([])
  const [status, setStatus] = useState<PeopleStatus>('loading')
  const [readAt, setReadAt] = useState(() => Date.now())
  const fetching = useRef(false)
  const mounted = useRef(true)

  const load = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    try {
      const response = await sessionFetch(USERS_URL, { cache: 'no-store' })
      const data = (await response.json().catch(() => null)) as { success?: boolean; users?: AdminUser[] } | null
      if (!response.ok || !data?.success || !Array.isArray(data.users)) throw new Error(`HTTP ${response.status}`)
      if (!mounted.current) return
      setUsers(data.users)
      setReadAt(Date.now())
      setStatus('ready')
    } catch (error) {
      console.warn('[ADMIN] People list unavailable:', error instanceof Error ? error.message : 'unknown')
      if (mounted.current) setStatus((previous) => previous === 'ready' ? 'ready' : 'failed')
    } finally {
      fetching.current = false
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    void load()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, POLL_INTERVAL_MS)
    return () => {
      mounted.current = false
      clearInterval(timer)
    }
  }, [load])

  /** POST to the invitation route (address never logged) */
  const postInvitation = useCallback(async (payload: { email: string; firstName: string } | { userId: string }): Promise<ActionResult> => {
    try {
      const response = await sessionFetch(INVITATIONS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await readAnswer(response)
      if (!response.ok || !data?.success) return { ok: false, message: data?.error || INVITATION_FAILED_MESSAGE }
      void load()
      return { ok: true, message: data.message || 'Invitation envoyée.' }
    } catch (error) {
      console.error('[ADMIN] Invitation failed:', error instanceof Error ? error.name : 'unknown')
      return { ok: false, message: INVITATION_FAILED_MESSAGE }
    }
  }, [load])

  const invite = useCallback(
    (email: string, firstName: string) => postInvitation({ email, firstName }),
    [postInvitation]
  )

  const resend = useCallback((userId: string) => postInvitation({ userId }), [postInvitation])

  /** Preview of a deletion; null when it cannot be read (then nothing may be deleted) */
  const preview = useCallback(async (userId: string): Promise<DeletionPreview | null> => {
    try {
      const response = await sessionFetch(`${ACCOUNT_URL}/${encodeURIComponent(userId)}`, { cache: 'no-store' })
      const data = (await response.json().catch(() => null)) as { success?: boolean; preview?: DeletionPreview } | null
      return response.ok && data?.success && data.preview ? data.preview : null
    } catch (error) {
      console.warn('[ADMIN] Account preview unavailable:', error instanceof Error ? error.name : 'unknown')
      return null
    }
  }, [])

  const removeAccount = useCallback(async (userId: string, mode: DeletionMode): Promise<ActionResult> => {
    try {
      const query = mode === 'invitation' ? '?mode=invitation' : ''
      const response = await sessionFetch(`${ACCOUNT_URL}/${encodeURIComponent(userId)}${query}`, { method: 'DELETE' })
      const data = await readAnswer(response)
      if (!response.ok || !data?.success) return { ok: false, message: data?.error || FAILED_MESSAGE }
      setUsers((previous) => previous.filter((user) => user.id !== userId))
      void load()
      return { ok: true, message: data.message || 'C\'est fait.' }
    } catch (error) {
      console.error('[ADMIN] Account deletion failed:', error instanceof Error ? error.name : 'unknown')
      return { ok: false, message: FAILED_MESSAGE }
    }
  }, [load])

  const removePosition = useCallback(async (userId: string, mediaId: string): Promise<ActionResult> => {
    try {
      const params = new URLSearchParams({ userId, mediaId })
      const response = await sessionFetch(`/api/users?${params.toString()}`, { method: 'DELETE' })
      const data = await readAnswer(response)
      if (!response.ok || !data?.success) return { ok: false, message: data?.error || FAILED_MESSAGE }
      setUsers((previous) => previous.map((user) => user.id === userId
        ? {
            ...user,
            in_progress_items: user.in_progress_items.filter((item) => item.media_id !== mediaId),
            in_progress_count: Math.max(0, user.in_progress_count - 1),
          }
        : user))
      return { ok: true, message: 'Lecture retirée.' }
    } catch (error) {
      console.error('[ADMIN] Position removal failed:', error instanceof Error ? error.name : 'unknown')
      return { ok: false, message: FAILED_MESSAGE }
    }
  }, [])

  return { users, status, readAt, reload: load, invite, resend, preview, removeAccount, removePosition }
}
