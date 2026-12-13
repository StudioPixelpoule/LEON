/**
 * Page « Paramètres » (/parametres): three sober sections, in the language of
 * the sign-in pages (FRONT-6) on the page margin of Ma liste.
 *
 * - « Votre nom »: the display name (1 to 40 characters), and the address,
 *   read only, under it
 * - « Mot de passe »: current, new and confirmation; the route checks the
 *   current one before anything changes, and the other devices are then
 *   signed out
 * - « Résumé du vendredi »: a switch, the same change as the unsubscribe link
 *
 * Every request goes through sessionFetch; the routes take the account from
 * the session (app/api/account/*, app/api/auth/change-password).
 * Plain buttons, fields and a role="switch" button: reachable with the
 * keyboard and the TV remote, each showing the white selection outline.
 */

'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import Header from '@/components/Header/Header'
import { useAuth } from '@/contexts/AuthContext'
import { sessionFetch } from '@/lib/session-client'
import { AUTH_MESSAGES } from '@/lib/auth-errors'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, validateNewPassword } from '@/lib/password-rules'
import {
  ACCOUNT_MESSAGES,
  DISPLAY_NAME_MAX_LENGTH,
  checkDisplayName,
  type AccountSettings as Settings,
} from '@/lib/account-settings'
import styles from './parametres.module.css'

interface ErrorAnswer {
  error?: string
  code?: string
}

async function readAnswer<T>(response: Response): Promise<(T & ErrorAnswer) | null> {
  return (await response.json().catch(() => null)) as (T & ErrorAnswer) | null
}

export default function AccountSettings() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const response = await sessionFetch('/api/account', { cache: 'no-store' })
      const body = await readAnswer<Settings>(response)
      if (response.ok && body) {
        setSettings(body)
      } else {
        setLoadError(body?.error || ACCOUNT_MESSAGES.unavailable)
      }
    } catch {
      setLoadError(AUTH_MESSAGES.network)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <>
      <Header />
      <main className={styles.main}>
        <h1 className={styles.title}>Paramètres</h1>

        {loadError ? (
          <div className={styles.sections}>
            <p className={styles.error} role="alert">{loadError}</p>
            <button type="button" className={styles.secondaryButton} onClick={() => void load()}>
              Réessayer
            </button>
          </div>
        ) : !settings ? (
          <p className={styles.text} role="status">Chargement…</p>
        ) : (
          <div className={styles.sections}>
            <NameSection initialName={settings.displayName ?? ''} email={settings.email} />
            <PasswordSection email={settings.email} />
            <DigestSection initial={settings.weeklyDigest} />
          </div>
        )}
      </main>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* « Votre nom »                                                       */
/* ------------------------------------------------------------------ */

function NameSection({ initialName, email }: { initialName: string; email: string }) {
  const { refreshUser } = useAuth()
  const [name, setName] = useState(initialName)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setNotice('')

    const check = checkDisplayName(name)
    if (!check.ok) {
      setError(check.error)
      return
    }

    setBusy(true)
    try {
      const response = await sessionFetch('/api/account/name', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: check.name }),
      })
      const body = await readAnswer<{ displayName: string }>(response)
      if (response.ok && body?.displayName) {
        setName(body.displayName)
        setNotice('Nom enregistré.')
        // The header reads the name from the account: read it again
        void refreshUser()
      } else {
        setError(body?.error || ACCOUNT_MESSAGES.unavailable)
      }
    } catch {
      setError(AUTH_MESSAGES.network)
    }
    setBusy(false)
  }

  return (
    <section className={styles.section} aria-labelledby="name-title">
      <h2 id="name-title" className={styles.sectionTitle}>Votre nom</h2>
      <p className={styles.text}>Il s’affiche en haut du site et dans le résumé du vendredi.</p>

      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        <div className={styles.field}>
          <label htmlFor="display-name" className={styles.label}>Nom affiché</label>
          <input
            id="display-name"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setNotice('')
            }}
            className={styles.input}
            maxLength={DISPLAY_NAME_MAX_LENGTH * 2}
            autoComplete="nickname"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'display-name-hint display-name-error' : 'display-name-hint'}
          />
          <p id="display-name-hint" className={styles.hint}>
            {DISPLAY_NAME_MAX_LENGTH} caractères au plus.
          </p>
          {error && (
            <p id="display-name-error" className={styles.error} role="alert">{error}</p>
          )}
        </div>

        <div className={styles.actions}>
          <button type="submit" className={styles.button} disabled={busy}>
            {busy ? 'Enregistrement…' : 'Enregistrer'}
          </button>
          <p className={styles.notice} role="status">{notice}</p>
        </div>
      </form>

      <dl className={styles.readOnly}>
        <dt className={styles.label}>Adresse courriel</dt>
        <dd className={styles.value}>{email}</dd>
      </dl>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* « Mot de passe »                                                    */
/* ------------------------------------------------------------------ */

type PasswordField = 'current' | 'password' | 'confirmation' | 'form'

interface PasswordError {
  field: PasswordField
  message: string
}

/** The field each refusal of the route is shown under */
const FIELD_BY_CODE: Readonly<Record<string, PasswordField>> = {
  current_password_missing: 'current',
  wrong_password: 'current',
  invalid_password: 'password',
  same_password: 'password',
  compromised_password: 'password',
  password_refused: 'password',
}

const OTHER_DEVICES =
  'Vos autres appareils seront déconnectés et devront se reconnecter avec le nouveau mot de passe. Celui-ci reste connecté.'

function PasswordSection({ email }: { email: string }) {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState<PasswordError | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setNotice('')

    if (!current) {
      setError({ field: 'current', message: AUTH_MESSAGES.currentPasswordMissing })
      return
    }
    const passwordError = validateNewPassword(password, confirmation)
    if (passwordError) {
      // Checked against itself, the new password alone passes unless it is the culprit
      const field: PasswordField = validateNewPassword(password, password) ? 'password' : 'confirmation'
      setError({ field, message: passwordError })
      return
    }
    if (password === current) {
      setError({ field: 'password', message: AUTH_MESSAGES.samePassword })
      return
    }

    setBusy(true)
    try {
      const response = await sessionFetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: current, password, confirmation }),
      })
      if (response.ok) {
        setCurrent('')
        setPassword('')
        setConfirmation('')
        setVisible(false)
        setNotice('Mot de passe changé. Vos autres appareils devront se reconnecter.')
      } else {
        const body = await readAnswer<object>(response)
        const field = (body?.code && FIELD_BY_CODE[body.code]) || 'form'
        setError({ field, message: body?.error || AUTH_MESSAGES.generic })
      }
    } catch {
      setError({ field: 'form', message: AUTH_MESSAGES.network })
    }
    setBusy(false)
  }

  const errorId = (field: PasswordField) => `password-error-${field}`
  const errorFor = (field: PasswordField) =>
    error?.field === field ? (
      <p id={errorId(field)} className={styles.error} role="alert">{error.message}</p>
    ) : null
  const describedBy = (field: PasswordField, hint?: string) =>
    [hint, error?.field === field ? errorId(field) : undefined].filter(Boolean).join(' ') || undefined

  return (
    <section className={styles.section} aria-labelledby="password-title">
      <h2 id="password-title" className={styles.sectionTitle}>Mot de passe</h2>
      <p className={styles.text}>{OTHER_DEVICES}</p>

      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        {/* For password managers: the account the new password belongs to */}
        <input type="text" name="username" value={email} autoComplete="username" readOnly hidden />

        <div className={styles.field}>
          <label htmlFor="current-password" className={styles.label}>Mot de passe actuel</label>
          <input
            id="current-password"
            type={visible ? 'text' : 'password'}
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            className={styles.input}
            maxLength={PASSWORD_MAX_LENGTH}
            autoComplete="current-password"
            aria-invalid={error?.field === 'current' ? true : undefined}
            aria-describedby={describedBy('current')}
          />
          {errorFor('current')}
        </div>

        <div className={styles.field}>
          <label htmlFor="new-password" className={styles.label}>Nouveau mot de passe</label>
          <input
            id="new-password"
            type={visible ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={styles.input}
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_LENGTH}
            autoComplete="new-password"
            aria-invalid={error?.field === 'password' ? true : undefined}
            aria-describedby={describedBy('password', 'new-password-hint')}
          />
          <p id="new-password-hint" className={styles.hint}>
            {PASSWORD_MIN_LENGTH} caractères au minimum.
          </p>
          {errorFor('password')}
        </div>

        <div className={styles.field}>
          <label htmlFor="confirm-password" className={styles.label}>Confirmez le nouveau mot de passe</label>
          <input
            id="confirm-password"
            type={visible ? 'text' : 'password'}
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            className={styles.input}
            maxLength={PASSWORD_MAX_LENGTH}
            autoComplete="new-password"
            aria-invalid={error?.field === 'confirmation' ? true : undefined}
            aria-describedby={describedBy('confirmation')}
          />
          {errorFor('confirmation')}
        </div>

        <button
          type="button"
          className={styles.toggle}
          onClick={() => setVisible((shown) => !shown)}
          aria-pressed={visible}
        >
          {visible ? 'Masquer les mots de passe' : 'Afficher les mots de passe'}
        </button>

        {errorFor('form')}

        <div className={styles.actions}>
          <button type="submit" className={styles.button} disabled={busy}>
            {busy ? 'Vérification…' : 'Changer le mot de passe'}
          </button>
          <p className={styles.notice} role="status">{notice}</p>
        </div>
      </form>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* « Résumé du vendredi »                                              */
/* ------------------------------------------------------------------ */

function DigestSection({ initial }: { initial: boolean | null }) {
  const [subscribed, setSubscribed] = useState<boolean | null>(initial)
  const [error, setError] = useState<string | null>(
    initial === null ? ACCOUNT_MESSAGES.unavailable : null
  )
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const toggle = async () => {
    if (subscribed === null || busy) return
    const wanted = !subscribed
    setBusy(true)
    setError(null)
    setNotice('')
    try {
      const response = await sessionFetch('/api/account/digest', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscribed: wanted }),
      })
      const body = await readAnswer<{ weeklyDigest: boolean }>(response)
      if (response.ok && typeof body?.weeklyDigest === 'boolean') {
        setSubscribed(body.weeklyDigest)
        setNotice(
          body.weeklyDigest
            ? 'C’est noté : vous recevrez le résumé chaque vendredi.'
            : 'C’est noté : vous ne recevrez plus le résumé du vendredi.'
        )
      } else {
        setError(body?.error || ACCOUNT_MESSAGES.unavailable)
      }
    } catch {
      setError(AUTH_MESSAGES.network)
    }
    setBusy(false)
  }

  return (
    <section className={styles.section} aria-labelledby="digest-title">
      <h2 id="digest-title" className={styles.sectionTitle}>Résumé du vendredi</h2>
      <p className={styles.text}>
        Chaque vendredi, LEON envoie par courriel les films et les séries ajoutés dans la semaine.
        Les courriels du mot de passe arrivent dans tous les cas.
      </p>

      <button
        type="button"
        role="switch"
        aria-checked={subscribed === true}
        className={styles.switchRow}
        onClick={() => void toggle()}
        disabled={subscribed === null || busy}
      >
        <span className={styles.switchLabel}>Recevoir le résumé des nouveautés chaque vendredi</span>
        <span className={styles.switchTrack} aria-hidden="true">
          <span className={styles.switchThumb} />
        </span>
      </button>

      {error && <p className={styles.error} role="alert">{error}</p>}
      <p className={styles.notice} role="status">{notice}</p>
    </section>
  )
}
