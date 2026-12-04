'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  isPasswordLinkType,
  validateNewPassword,
} from '@/lib/password-rules'
import styles from '../login/login.module.css'

interface ChoosePasswordFormProps {
  tokenHash: string
  type: string
}

const INVALID_LINK_MESSAGE =
  'Ce lien a expiré, a déjà été utilisé ou n\'est pas valide. Demandez un nouveau lien.'

// Answers of the route after which the link can no longer be used. Every other
// refusal ("compromised_password" included) leaves the link intact: the message
// is shown above the form, which stays usable.
const DEAD_LINK_CODES = ['invalid_link', 'password_refused']

export default function ChoosePasswordForm({ tokenHash, type }: ChoosePasswordFormProps) {
  // Kept in state: the address bar is cleaned right after the first render
  const [link] = useState({ tokenHash, type })
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState<string | null>(null)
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
      setError(passwordError)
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
        setError(message)
      }
    } catch {
      setError('Connexion impossible. Vérifiez votre réseau, puis réessayez.')
    }
    setLoading(false)
  }

  return (
    <div className={styles.container}>
      <main className={styles.card}>
        <div className={styles.logo}>
          <span className={styles.logoText}>LEON</span>
          <span className={styles.logoDot}></span>
        </div>

        <h1 className={styles.title}>Choisissez votre mot de passe</h1>

        {linkError ? (
          <div className={styles.form}>
            <div className={styles.error} role="alert">
              {linkError}
            </div>
            <Link href="/mot-de-passe-oublie" className={styles.buttonLink}>
              Mot de passe oublié
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className={styles.form} noValidate>
            {error && (
              <div className={styles.error} role="alert">
                {error}
              </div>
            )}

            <div className={styles.inputGroup}>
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
                aria-describedby="password-hint"
                autoFocus
              />
              <p id="password-hint" className={styles.hint}>
                {PASSWORD_MIN_LENGTH} caractères au minimum.
              </p>
            </div>

            <div className={styles.inputGroup}>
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
              />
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

        <div className={styles.footer}>
          <Link href="/login" className={styles.link}>
            Retour à la connexion
          </Link>
        </div>
      </main>
    </div>
  )
}
