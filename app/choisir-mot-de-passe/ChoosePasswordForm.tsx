'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  isPasswordLinkType,
  validateNewPassword,
} from '@/lib/password-rules'
import AuthCard from '../login/AuthCard'
import styles from '../login/login.module.css'

interface ChoosePasswordFormProps {
  tokenHash: string
  type: string
}

/** The field an error message is shown under */
type ErrorField = 'password' | 'confirmation'

interface FieldError {
  field: ErrorField
  message: string
}

const INVALID_LINK_MESSAGE =
  'Ce lien a expiré, a déjà été utilisé ou n\'est pas valide. Demandez un nouveau lien.'

// Answers of the route after which the link can no longer be used. Every other
// refusal ("compromised_password" included) leaves the link intact: the message
// is shown under the password field, and the form stays usable.
const DEAD_LINK_CODES = ['invalid_link', 'password_refused']

const ERROR_ID = 'choose-password-error'

export default function ChoosePasswordForm({ tokenHash, type }: ChoosePasswordFormProps) {
  // Kept in state: the address bar is cleaned right after the first render
  const [link] = useState({ tokenHash, type })
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState<FieldError | null>(null)
  const [linkError, setLinkError] = useState<string | null>(
    link.tokenHash && isPasswordLinkType(link.type) ? null : INVALID_LINK_MESSAGE
  )
  const [loading, setLoading] = useState(false)

  // Take the one-time token out of the address bar, so that it stays out of
  // the browser history and of anything that records page addresses
  useEffect(() => {
    if (window.location.search) {
      window.history.replaceState(window.history.state, '', window.location.pathname)
    }
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    const passwordError = validateNewPassword(password, confirmation)
    if (passwordError) {
      // Checked against itself, the password alone passes unless it is the
      // culprit (length): otherwise only the confirmation can be wrong
      const field: ErrorField =
        validateNewPassword(password, password) ? 'password' : 'confirmation'
      setError({ field, message: passwordError })
      return
    }

    setLoading(true)
    try {
      const response = await fetch('/api/auth/set-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tokenHash: link.tokenHash, type: link.type, password, confirmation }),
      })

      if (response.ok) {
        // Full page load: the session cookies set by the route are read from scratch
        window.location.assign('/films')
        return
      }

      const body: { error?: string; code?: string } | null = await response.json().catch(() => null)
      const message = body?.error || 'Une erreur est survenue. Réessayez dans un instant.'
      if (body?.code && DEAD_LINK_CODES.includes(body.code)) {
        setLinkError(message)
      } else {
        setError({ field: 'password', message })
      }
    } catch {
      setError({ field: 'password', message: 'Connexion impossible. Vérifiez votre réseau, puis réessayez.' })
    }
    setLoading(false)
  }

  /** The error under a field, when it concerns that field */
  const errorFor = (field: ErrorField) =>
    error?.field === field ? (
      <p id={ERROR_ID} className={styles.error} role="alert">
        {error.message}
      </p>
    ) : null

  return (
    <AuthCard
      title="Choisissez votre mot de passe"
      footer={
        <Link href="/login" className={styles.link}>
          Retour à la connexion
        </Link>
      }
    >
      {linkError ? (
        <div className={styles.form}>
          <p className={styles.error} role="alert">
            {linkError}
          </p>
          <Link href="/mot-de-passe-oublie" className={styles.buttonLink}>
            Mot de passe oublié
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className={styles.form} noValidate>
          <div className={styles.field}>
            <label htmlFor="password" className={styles.label}>Mot de passe</label>
            <input
              id="password"
              type={visible ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={styles.input}
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              autoComplete="new-password"
              aria-invalid={error?.field === 'password' ? true : undefined}
              aria-describedby={
                error?.field === 'password' ? `password-hint ${ERROR_ID}` : 'password-hint'
              }
              autoFocus
            />
            <p id="password-hint" className={styles.text}>
              {PASSWORD_MIN_LENGTH} caractères au minimum.
            </p>
            {errorFor('password')}
          </div>

          <div className={styles.field}>
            <label htmlFor="confirmation" className={styles.label}>Confirmez le mot de passe</label>
            <input
              id="confirmation"
              type={visible ? 'text' : 'password'}
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              className={styles.input}
              required
              maxLength={PASSWORD_MAX_LENGTH}
              autoComplete="new-password"
              aria-invalid={error?.field === 'confirmation' ? true : undefined}
              aria-describedby={error?.field === 'confirmation' ? ERROR_ID : undefined}
            />
            {errorFor('confirmation')}
          </div>

          <button
            type="button"
            className={styles.toggle}
            onClick={() => setVisible((current) => !current)}
            aria-pressed={visible}
          >
            {visible ? 'Masquer les mots de passe' : 'Afficher les mots de passe'}
          </button>

          <button type="submit" className={styles.button} disabled={loading}>
            {loading ? 'Enregistrement...' : 'Enregistrer et entrer'}
          </button>
        </form>
      )}
    </AuthCard>
  )
}
