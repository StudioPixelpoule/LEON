'use client'

import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { AlertCircle, RefreshCw, Send } from 'lucide-react'
import type { InvitationResult } from '@/components/admin/hooks/useUsers'
import styles from '@/app/admin/admin.module.css'

const FIRST_NAME_MAX_LENGTH = 50

interface InviteUserFormProps {
  onSubmit: (email: string, firstName: string) => Promise<InvitationResult>
  onCancel: () => void
}

/**
 * Small form of the users view: invite a person by email.
 * The parent closes it on success; a refusal is shown here.
 */
export function InviteUserForm({ onSubmit, onCancel }: InviteUserFormProps) {
  const [email, setEmail] = useState('')
  const [firstName, setFirstName] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending) return

    setError(null)
    setSending(true)
    const result = await onSubmit(email.trim(), firstName.trim())
    // On success the parent unmounts this form
    if (!result.ok) {
      setError(result.message)
      setSending(false)
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === 'Escape' && !sending) {
      event.stopPropagation()
      onCancel()
    }
  }

  return (
    <form
      id="invite-user-form"
      className={styles.inviteForm}
      onSubmit={handleSubmit}
      onKeyDown={handleKeyDown}
      aria-labelledby="invite-user-title"
    >
      <h3 id="invite-user-title" className={styles.inviteFormTitle}>Inviter une personne</h3>
      <p className={styles.inviteFormHint}>
        Elle reçoit un courriel avec un lien pour choisir son mot de passe.
      </p>

      <div className={styles.inviteFields}>
        <div className={styles.inviteField}>
          <label htmlFor="invite-email" className={styles.inviteLabel}>Adresse courriel</label>
          <input
            id="invite-email"
            type="email"
            className={styles.input}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            maxLength={254}
            autoComplete="off"
            autoFocus
            disabled={sending}
            aria-describedby={error ? 'invite-user-error' : undefined}
          />
        </div>
        <div className={styles.inviteField}>
          <label htmlFor="invite-first-name" className={styles.inviteLabel}>
            Prénom <span className={styles.inviteOptional}>(facultatif)</span>
          </label>
          <input
            id="invite-first-name"
            type="text"
            className={styles.input}
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            maxLength={FIRST_NAME_MAX_LENGTH}
            autoComplete="off"
            disabled={sending}
          />
        </div>
      </div>

      {error && (
        <div id="invite-user-error" className={styles.inviteError} role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className={styles.inviteActions}>
        <button type="submit" className={`${styles.btnPrimary} ${styles.btnSmall}`} disabled={sending}>
          {sending ? (
            <RefreshCw size={14} className={styles.spin} aria-hidden="true" />
          ) : (
            <Send size={14} aria-hidden="true" />
          )}
          {sending ? 'Envoi en cours' : 'Envoyer l\'invitation'}
        </button>
        <button type="button" className={`${styles.btnSecondary} ${styles.btnSmall}`} onClick={onCancel} disabled={sending}>
          Annuler
        </button>
      </div>
    </form>
  )
}
