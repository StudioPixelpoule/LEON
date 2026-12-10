'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { RefreshCw } from 'lucide-react'
import { sessionFetch } from '@/lib/session-client'
import { isMailTesterAddress } from '@/lib/email/test-destination'
import formStyles from './InviteUserForm.module.css'
import styles from './TestEmailForm.module.css'

/** Which test: the layout with a few posters, or the real digest of the week under way */
export type TestEmailKind = 'layout' | 'digest'

interface TestEmailFormProps {
  /** « layout » by default */
  kind?: TestEmailKind
  onCancel: () => void
  /** Told when sending starts and ends (the panel does not close on Escape meanwhile) */
  onBusyChange?: (busy: boolean) => void
}

type Destination = 'self' | 'mail-tester'

interface Answer {
  ok: boolean
  message: string
}

const MAIL_TESTER_HINT = 'Une adresse de la forme test-…@srv1.mail-tester.com, copiée depuis mail-tester.com.'
const NETWORK_MESSAGE = 'Connexion impossible. Vérifiez votre réseau, puis réessayez.'
const SERVER_MESSAGE = 'Une erreur est survenue. Réessayez dans un instant.'

const KINDS: Record<TestEmailKind, { endpoint: string; title: string; hint: string; submit: string }> = {
  layout: {
    endpoint: '/api/admin/email-test',
    title: 'Courriel d’essai',
    hint: 'La mise en page des courriels de LEON, avec quelques affiches du catalogue. Il part de ne-pas-repondre@leon.direct.',
    submit: 'Envoyer l’essai',
  },
  digest: {
    endpoint: '/api/admin/email-digest-test',
    title: 'Résumé de cette semaine',
    hint: 'Le vrai résumé du vendredi, construit avec les nouveautés arrivées depuis vendredi dernier à 17 h. Il ne part que vers vous (ou mail-tester.com), jamais aux autres personnes. Sans nouveauté, rien ne part.',
    submit: 'Envoyer le résumé',
  },
}

/**
 * « M'envoyer un courriel d'essai » (COURRIELS-1) and « M'envoyer le résumé
 * de cette semaine » (COURRIELS-2a): sends the email layout with posters of
 * the catalogue, or the real digest of the week, to the administrator's own
 * address (read on the server from the session) or to one mail-tester.com
 * address. The answer stays in the panel: sent, nothing new this week (the
 * digest only), not configured (no Resend key) or refused.
 */
export function TestEmailForm({ kind = 'layout', onCancel, onBusyChange }: TestEmailFormProps) {
  const texts = KINDS[kind]
  const [destination, setDestination] = useState<Destination>('self')
  const [address, setAddress] = useState('')
  const [sending, setSending] = useState(false)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [addressError, setAddressError] = useState<string | null>(null)

  useEffect(() => {
    onBusyChange?.(sending)
  }, [sending, onBusyChange])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending) return

    setAnswer(null)
    setAddressError(null)
    if (destination === 'mail-tester' && !isMailTesterAddress(address)) {
      setAddressError(MAIL_TESTER_HINT)
      return
    }

    setSending(true)
    try {
      const response = await sessionFetch(texts.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(destination === 'self' ? { destination } : { destination, address: address.trim() }),
      })
      const body: { success?: boolean; message?: string } | null = await response.json().catch(() => null)
      setAnswer({ ok: response.ok && body?.success === true, message: body?.message || SERVER_MESSAGE })
    } catch {
      setAnswer({ ok: false, message: NETWORK_MESSAGE })
    }
    setSending(false)
  }

  return (
    <form id="test-email-form" className={formStyles.form} onSubmit={handleSubmit} aria-labelledby="test-email-title" noValidate>
      <h3 id="test-email-title" className={formStyles.title}>{texts.title}</h3>
      <p className={formStyles.hint}>{texts.hint}</p>

      <fieldset className={styles.choices} disabled={sending}>
        <legend className={styles.legend}>Destination</legend>
        <label className={styles.choice}>
          <input
            type="radio"
            name="test-email-destination"
            value="self"
            checked={destination === 'self'}
            onChange={() => setDestination('self')}
          />
          À mon adresse
        </label>
        <label className={styles.choice}>
          <input
            type="radio"
            name="test-email-destination"
            value="mail-tester"
            checked={destination === 'mail-tester'}
            onChange={() => setDestination('mail-tester')}
          />
          À mail-tester.com, pour la note de délivrabilité
        </label>
      </fieldset>

      {destination === 'mail-tester' && (
        <div className={`${formStyles.field} ${styles.address}`}>
          <label htmlFor="test-email-address" className={formStyles.label}>Adresse de mail-tester.com</label>
          <input
            id="test-email-address"
            type="email"
            className={formStyles.input}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="test-xxxx@srv1.mail-tester.com"
            maxLength={80}
            autoComplete="off"
            spellCheck={false}
            disabled={sending}
            autoFocus
            aria-invalid={addressError ? true : undefined}
            aria-describedby={addressError ? 'test-email-address-error' : undefined}
          />
          {addressError && (
            <div id="test-email-address-error" className={formStyles.error} role="alert">
              <span className={formStyles.pixel} aria-hidden="true" />
              <span>{addressError}</span>
            </div>
          )}
        </div>
      )}

      {answer && (
        <div className={answer.ok ? styles.answer : formStyles.error} role={answer.ok ? 'status' : 'alert'}>
          <span className={answer.ok ? styles.done : formStyles.pixel} aria-hidden="true" />
          <span>{answer.message}</span>
        </div>
      )}

      <div className={formStyles.actions}>
        <button type="submit" className={`${formStyles.button} ${formStyles.buttonFilled}`} disabled={sending}>
          {sending && <RefreshCw size={14} className={formStyles.spin} aria-hidden="true" />}
          {sending ? 'Envoi en cours' : texts.submit}
        </button>
        <button type="button" className={formStyles.button} onClick={onCancel} disabled={sending}>
          Fermer
        </button>
      </div>
    </form>
  )
}
