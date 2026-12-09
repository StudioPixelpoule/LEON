'use client'

import { useEffect, useState } from 'react'
import { isUnsubscribeToken } from '@/lib/email/links'
import AuthCard from '../login/AuthCard'
import styles from '../login/login.module.css'

interface UnsubscribeFormProps {
  token: string
}

type Step =
  | 'ask'
  | 'unsubscribed'
  | 'resubscribed'
  /** Malformed or unknown token: one neutral message, whatever the cause */
  | 'invalid'

const INVALID_MESSAGE = 'Ce lien n’est pas valide. Utilisez le lien du dernier courriel reçu.'
const NETWORK_MESSAGE = 'Connexion impossible. Vérifiez votre réseau, puis réessayez.'
const UNAVAILABLE_MESSAGE = 'Le service est indisponible pour le moment. Réessayez plus tard.'

/**
 * The /desabonnement page: one button, then a confirmation with a way back.
 * The token is kept in memory and taken out of the address bar, so that it
 * stays out of the browser history and of what records page addresses.
 */
export default function UnsubscribeForm({ token }: UnsubscribeFormProps) {
  const [link] = useState(token)
  const [step, setStep] = useState<Step>(isUnsubscribeToken(token) ? 'ask' : 'invalid')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (window.location.search) {
      window.history.replaceState(window.history.state, '', window.location.pathname)
    }
  }, [])

  async function send(action: 'unsubscribe' | 'resubscribe') {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/email/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jeton: link }),
      })
      const body: { status?: string; message?: string } | null = await response.json().catch(() => null)

      if (response.ok && body?.status === 'done') {
        setStep(action === 'unsubscribe' ? 'unsubscribed' : 'resubscribed')
      } else if (body?.status === 'unknown') {
        setStep('invalid')
      } else {
        setError(body?.message || UNAVAILABLE_MESSAGE)
      }
    } catch {
      setError(NETWORK_MESSAGE)
    }
    setBusy(false)
  }

  const errorLine = error ? (
    <p className={styles.error} role="alert">{error}</p>
  ) : null

  return (
    <AuthCard title="Résumé du vendredi">
      {step === 'ask' && (
        <div className={styles.form}>
          <p className={styles.text}>
            Chaque vendredi, LEON envoie les films et les séries ajoutés dans la semaine.
            Vous pouvez arrêter de le recevoir.
          </p>
          {errorLine}
          <button type="button" className={styles.button} onClick={() => void send('unsubscribe')} disabled={busy}>
            {busy ? 'Un instant…' : 'Me désabonner'}
          </button>
        </div>
      )}

      {step === 'unsubscribed' && (
        <div className={styles.form}>
          <p className={styles.notice} role="status">Vous ne recevrez plus le résumé du vendredi.</p>
          <p className={styles.text}>
            Les autres courriels de LEON, comme ceux du mot de passe, continuent d’arriver.
            Un désabonnement par erreur ?
          </p>
          {errorLine}
          <button type="button" className={styles.button} onClick={() => void send('resubscribe')} disabled={busy}>
            {busy ? 'Un instant…' : 'Me réabonner'}
          </button>
        </div>
      )}

      {step === 'resubscribed' && (
        <div className={styles.form}>
          <p className={styles.notice} role="status">C’est noté : le résumé du vendredi vous sera de nouveau envoyé.</p>
        </div>
      )}

      {step === 'invalid' && (
        <div className={styles.form}>
          <p className={styles.error} role="alert">{INVALID_MESSAGE}</p>
        </div>
      )}
    </AuthCard>
  )
}
