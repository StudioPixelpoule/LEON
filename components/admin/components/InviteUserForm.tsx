'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { RefreshCw } from 'lucide-react'
import type { ActionResult } from '@/components/admin/hooks/usePeople'
import styles from './InviteUserForm.module.css'

const FIRST_NAME_MAX_LENGTH = 50

interface InviteUserFormProps {
  onSubmit: (email: string, firstName: string) => Promise<ActionResult>
  onCancel: () => void
  /** Told when sending starts and ends (the panel does not close on Escape meanwhile) */
  onBusyChange?: (busy: boolean) => void
}

/**
 * Invitation form of the Personnes screen: invite a person by email.
 * The parent closes it on success; a refusal is shown here. Escape is
 * handled by the panel around it (useAdminDialog).
 */
export function InviteUserForm({ onSubmit, onCancel, onBusyChange }: InviteUserFormProps) {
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

  useEffect(() => {
    onBusyChange?.(sending)
  }, [sending, onBusyChange])

  return (
    <form
      id="invite-user-form"
      className={styles.form}
      onSubmit={handleSubmit}
      aria-labelledby="invite-user-title"
    >
      <h3 id="invite-user-title" className={styles.title}>Inviter une personne</h3>
      <p className={styles.hint}>
        Elle reçoit un courriel avec un lien pour choisir son mot de passe.
      </p>

      <div className={styles.fields}>
        <div className={styles.field}>
          <label htmlFor="invite-email" className={styles.label}>Adresse courriel</label>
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
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'invite-user-error' : undefined}
          />
        </div>
        <div className={styles.field}>
          <label htmlFor="invite-first-name" className={styles.label}>
            Prénom <span className={styles.optional}>(facultatif)</span>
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
        <div id="invite-user-error" className={styles.error} role="alert">
          <span className={styles.pixel} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className={styles.actions}>
        <button type="submit" className={`${styles.button} ${styles.buttonFilled}`} disabled={sending}>
          {sending && <RefreshCw size={14} className={styles.spin} aria-hidden="true" />}
          {sending ? 'Envoi en cours' : 'Envoyer l\'invitation'}
        </button>
        <button type="button" className={styles.button} onClick={onCancel} disabled={sending}>
          Annuler
        </button>
      </div>
    </form>
  )
}
