'use client'

import { useState } from 'react'
import Link from 'next/link'
import AuthCard from '../login/AuthCard'
import styles from '../login/login.module.css'

const SENT_MESSAGE = 'Si un compte existe pour cette adresse, un courriel vient de partir.'
const ERROR_ID = 'forgot-error'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)

    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })

      if (response.ok) {
        setSent(true)
      } else {
        const body: { error?: string } | null = await response.json().catch(() => null)
        setError(body?.error || 'Une erreur est survenue. Réessayez dans un instant.')
      }
    } catch {
      setError('Connexion impossible. Vérifiez votre réseau, puis réessayez.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthCard
      title="Mot de passe oublié"
      footer={
        <Link href="/login" className={styles.link}>
          Retour à la connexion
        </Link>
      }
    >
      {sent ? (
        <div className={styles.form}>
          <p className={styles.notice} role="status">
            {SENT_MESSAGE}
          </p>
          <p className={styles.text}>
            Ouvrez-le et suivez le lien pour choisir un nouveau mot de passe. Pensez à regarder
            dans les courriers indésirables.
          </p>
        </div>
      ) : (
        <>
          <p className={styles.text}>
            Indiquez l&apos;adresse de votre compte. Vous recevrez un lien pour choisir un nouveau
            mot de passe.
          </p>

          <form onSubmit={handleSubmit} className={styles.form}>
            <div className={styles.field}>
              <label htmlFor="email" className={styles.label}>Adresse courriel</label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={styles.input}
                placeholder="votre@email.com"
                required
                autoComplete="email"
                autoFocus
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? ERROR_ID : undefined}
              />
              {error && (
                <p id={ERROR_ID} className={styles.error} role="alert">
                  {error}
                </p>
              )}
            </div>

            <button type="submit" className={styles.button} disabled={loading}>
              {loading ? 'Envoi...' : 'Recevoir le lien'}
            </button>
          </form>
        </>
      )}
    </AuthCard>
  )
}
