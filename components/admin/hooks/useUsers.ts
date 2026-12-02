import { useState, useEffect, useCallback, useRef } from 'react'
import type { AdminUser } from '@/types/admin'

// ============================================
// TYPES
// ============================================

export interface InvitationResult {
  ok: boolean
  /** Message in French, ready to show to the admin. */
  message: string
}

interface UseUsersReturn {
  users: AdminUser[]
  loading: boolean
  error: string | null
  expandedUser: string | null
  setExpandedUser: (id: string | null) => void
  deletingItem: string | null
  refresh: () => Promise<void>
  deletePosition: (userId: string, mediaId: string, title: string) => Promise<boolean>
  /** Id of the person whose invitation is being sent again, null otherwise. */
  resendingInvitation: string | null
  inviteUser: (email: string, firstName: string) => Promise<InvitationResult>
  resendInvitation: (userId: string) => Promise<InvitationResult>
}

const INVITATION_FAILED_MESSAGE = 'L\'invitation n\'a pas pu être envoyée. Réessayez dans un instant.'

/** POST to the admin invitation route and normalise its answer. */
async function postInvitation(payload: { email: string; firstName: string } | { userId: string }): Promise<InvitationResult> {
  try {
    const response = await fetch('/api/admin/invitations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const data: { success?: boolean; message?: string; error?: string } | null =
      await response.json().catch(() => null)

    if (!response.ok || !data?.success) {
      return { ok: false, message: data?.error || INVITATION_FAILED_MESSAGE }
    }
    return { ok: true, message: data.message || 'Invitation envoyée.' }
  } catch (err) {
    // Never log the payload: it holds an email address
    console.error('[USERS] Erreur envoi invitation:', err instanceof Error ? err.name : 'unknown')
    return { ok: false, message: INVITATION_FAILED_MESSAGE }
  }
}

// ============================================
// HOOK
// ============================================

/**
 * Hook pour la gestion des utilisateurs admin.
 * - Chargement avec vérification response.ok
 * - Suppression de position avec rollback en cas d'échec
 * - État error exposé
 */
export function useUsers(): UseUsersReturn {
  const [users, setUsers] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [expandedUser, setExpandedUser] = useState<string | null>(null)
  const [deletingItem, setDeletingItem] = useState<string | null>(null)
  const [resendingInvitation, setResendingInvitation] = useState<string | null>(null)
  const fetchingRef = useRef(false)

  // `silent` reloads the list without swapping the whole view for the loader
  const loadUsers = useCallback(async (silent: boolean = false) => {
    if (fetchingRef.current) return
    fetchingRef.current = true

    try {
      if (!silent) setLoading(true)
      const response = await fetch('/api/users?includeInProgress=true')

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }

      const data = await response.json()

      if (!data.success) {
        throw new Error(data.error || 'Erreur inconnue')
      }

      setUsers(data.users)
      setError(null)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur inconnue'
      console.error('[USERS] Erreur chargement utilisateurs:', message)
      setError(message)
    } finally {
      setLoading(false)
      fetchingRef.current = false
    }
  }, [])

  useEffect(() => {
    loadUsers()
  }, [loadUsers])

  /**
   * Supprime une position de lecture avec optimistic update + rollback.
   * Retourne true si la suppression a réussi, false sinon.
   */
  const deletePosition = useCallback(async (
    userId: string,
    mediaId: string,
    _title: string
  ): Promise<boolean> => {
    // Sauvegarder l'état actuel pour rollback
    const previousUsers = [...users]

    // Optimistic update
    setDeletingItem(mediaId)
    setUsers(prev => prev.map(user => {
      if (user.id === userId) {
        return {
          ...user,
          in_progress_items: user.in_progress_items.filter(item => item.media_id !== mediaId),
          in_progress_count: Math.max(0, user.in_progress_count - 1)
        }
      }
      return user
    }))

    try {
      const response = await fetch(`/api/users?userId=${userId}&mediaId=${mediaId}`, {
        method: 'DELETE'
      })

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }

      const data = await response.json()
      if (!data.success) {
        throw new Error(data.error || 'Suppression échouée')
      }

      return true
    } catch (err) {
      // Rollback en cas d'échec
      console.error('[USERS] Erreur suppression, rollback:', err)
      setUsers(previousUsers)
      return false
    } finally {
      setDeletingItem(null)
    }
  }, [users])

  const inviteUser = useCallback(async (email: string, firstName: string): Promise<InvitationResult> => {
    const result = await postInvitation({ email, firstName })
    if (result.ok) await loadUsers(true)
    return result
  }, [loadUsers])

  const resendInvitation = useCallback(async (userId: string): Promise<InvitationResult> => {
    setResendingInvitation(userId)
    try {
      const result = await postInvitation({ userId })
      if (result.ok) await loadUsers(true)
      return result
    } finally {
      setResendingInvitation(null)
    }
  }, [loadUsers])

  return {
    users,
    loading,
    error,
    expandedUser,
    setExpandedUser,
    deletingItem,
    refresh: () => loadUsers(),
    deletePosition,
    resendingInvitation,
    inviteUser,
    resendInvitation
  }
}
