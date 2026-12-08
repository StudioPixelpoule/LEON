'use client'

/**
 * "Générique" section of a series' detail window (ADMIN-4C). What the former
 * Génériques sub-tab (CreditsSettingsView) did, for this series only: the
 * duration of the end credits for the whole series and, per season, a
 * duration of its own. Each line can be set, changed or removed; a removal
 * is confirmed inside the window (no browser dialog).
 *
 * Reads GET /api/admin/credits-settings?show_name=… and the seasons from
 * GET /api/series/[id]; writes with POST and DELETE on
 * /api/admin/credits-settings, the same bodies as the former sub-tab. The
 * routes are unchanged. Rules and wording: lib/admin-credits.ts.
 */

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useAdminToast } from '@/components/admin/Toast/Toast'
import {
  CREDITS_FORMAT_ERROR,
  CREDITS_HELP,
  CREDITS_LOADING,
  CREDITS_SETTINGS_URL,
  CREDITS_TITLE,
  CREDITS_UNAVAILABLE,
  creditsDeleteUrl,
  creditsFieldLabel,
  creditsLines,
  creditsReadUrl,
  creditsRemoveQuestion,
  creditsSaveBody,
  creditsSavedMessage,
  creditsValueText,
  formatCreditsDuration,
  parseCreditsDuration,
  seasonsOf,
  withSetting,
  withoutSetting,
  type CreditsLine,
  type CreditsSetting,
  type SeriesSeasonsAnswer,
} from '@/lib/admin-credits'
import styles from './SeriesCredits.module.css'
import { sessionFetch } from '@/lib/session-client'

interface SeriesCreditsProps {
  seriesId: string
  /** Title of the series: the key of its settings (show_name) */
  showName: string
}

type Status = 'loading' | 'ready' | 'failed'

interface Editing {
  season: number | null
  text: string
  error: boolean
  saving: boolean
}

/** Key of a line in ids and state ("serie" for the whole series) */
function lineKey(season: number | null): string {
  return season === null ? 'serie' : `s${season}`
}

export function SeriesCredits({ seriesId, showName }: SeriesCreditsProps) {
  const { addToast } = useAdminToast()
  const [status, setStatus] = useState<Status>('loading')
  const [settings, setSettings] = useState<CreditsSetting[]>([])
  const [seasons, setSeasons] = useState<number[]>([])
  const [editing, setEditing] = useState<Editing | null>(null)
  const [removing, setRemoving] = useState<{ season: number | null; busy: boolean } | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const returnFocusTo = useRef<string | null>(null)

  useEffect(() => {
    let current = true
    setStatus('loading')
    void (async () => {
      const [settingsAnswer, seriesAnswer] = await Promise.all([
        sessionFetch(creditsReadUrl(showName), { credentials: 'include', cache: 'no-store' })
          .then(async (response) => response.ok ? await response.json() as { success?: boolean; settings?: CreditsSetting[] } : null)
          .catch((error: unknown) => {
            console.warn('[ADMIN] Credits settings unavailable:', error)
            return null
          }),
        // 503 still lists the seasons awaiting their conversion
        sessionFetch(`/api/series/${encodeURIComponent(seriesId)}`, { credentials: 'include' })
          .then(async (response) => await response.json() as SeriesSeasonsAnswer)
          .catch((error: unknown) => {
            console.warn('[ADMIN] Series seasons unavailable:', error)
            return null
          }),
      ])
      if (!current) return
      if (!settingsAnswer?.success) {
        setStatus('failed')
        return
      }
      setSettings((settingsAnswer.settings ?? []).filter((setting) => setting.show_name === showName))
      setSeasons(seasonsOf(seriesAnswer))
      setStatus('ready')
    })()
    return () => {
      current = false
    }
  }, [seriesId, showName])

  // The field takes the focus when a line opens; the confirmation, on "Annuler"
  const editingKey = editing ? lineKey(editing.season) : null
  useEffect(() => {
    if (editingKey) inputRef.current?.focus()
  }, [editingKey])

  const removingKey = removing ? lineKey(removing.season) : null
  useEffect(() => {
    if (removingKey) {
      cancelRef.current?.focus()
    } else if (!editingKey && returnFocusTo.current) {
      document.getElementById(returnFocusTo.current)?.focus()
      returnFocusTo.current = null
    }
  }, [removingKey, editingKey])

  const lines = creditsLines(settings, seasons)
  const seriesSeconds = lines[0]?.own ?? null

  function openEdit(line: CreditsLine) {
    setRemoving(null)
    setEditing({ season: line.season, text: line.own === null ? '' : formatCreditsDuration(line.own), error: false, saving: false })
  }

  function closeEdit(season: number | null) {
    returnFocusTo.current = `credits-edit-${lineKey(season)}`
    setEditing(null)
  }

  async function save(event: FormEvent<HTMLFormElement>, line: CreditsLine) {
    event.preventDefault()
    if (!editing || editing.saving) return
    const seconds = parseCreditsDuration(editing.text)
    if (seconds === null) {
      setEditing({ ...editing, error: true })
      return
    }
    setEditing({ ...editing, error: false, saving: true })
    try {
      const response = await sessionFetch(CREDITS_SETTINGS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creditsSaveBody(showName, line.season, seconds)),
        credentials: 'include',
      })
      const data = (await response.json().catch(() => ({}))) as { success?: boolean; setting?: CreditsSetting; error?: string }
      if (!response.ok || !data.success) throw new Error(data.error || `HTTP ${response.status}`)
      const saved: CreditsSetting = data.setting ?? { show_name: showName, season_number: line.season, credits_duration: seconds }
      setSettings((previous) => withSetting(previous, saved))
      addToast('success', 'Générique enregistré', creditsSavedMessage(showName, line, seconds))
      closeEdit(line.season)
    } catch (error) {
      console.error('[ADMIN] Credits setting not saved:', error)
      addToast('error', 'Générique non enregistré', 'Réessayez dans un instant.')
      setEditing((previous) => previous ? { ...previous, saving: false } : previous)
    }
  }

  async function remove(line: CreditsLine) {
    if (!removing || removing.busy) return
    setRemoving({ ...removing, busy: true })
    try {
      const response = await sessionFetch(creditsDeleteUrl(showName, line.season), { method: 'DELETE', credentials: 'include' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      setSettings((previous) => withoutSetting(previous, line.season))
      addToast('success', 'Durée retirée', line.season === null ? `${showName}, toute la série` : `${showName}, saison ${line.season}`)
      // The line no longer has "Retirer": the focus goes to its "Régler"
      returnFocusTo.current = `credits-edit-${lineKey(line.season)}`
      setRemoving(null)
    } catch (error) {
      console.error('[ADMIN] Credits setting not removed:', error)
      addToast('error', 'Durée non retirée', 'Réessayez dans un instant.')
      setRemoving((previous) => previous ? { ...previous, busy: false } : previous)
    }
  }

  function cancelRemove(season: number | null) {
    returnFocusTo.current = `credits-remove-${lineKey(season)}`
    setRemoving(null)
  }

  return (
    <section className={styles.section} aria-labelledby="series-credits-title">
      <h4 id="series-credits-title" className={styles.title}>{CREDITS_TITLE}</h4>
      <p className={styles.help}>{CREDITS_HELP}</p>

      {status === 'loading' && <p className={styles.note} role="status">{CREDITS_LOADING}</p>}
      {status === 'failed' && <p className={styles.note} role="status">{CREDITS_UNAVAILABLE}</p>}

      {status === 'ready' && (
        <ul className={styles.lines} aria-label="Durées du générique">
          {lines.map((line) => {
            const key = lineKey(line.season)
            const open = editing?.season === line.season ? editing : null
            const confirming = removing?.season === line.season ? removing : null
            const errorId = `credits-error-${key}`
            return (
              <li key={key} className={styles.line}>
                <div className={styles.lineMain}>
                  <span className={styles.label} id={`credits-label-${key}`}>{line.label}</span>
                  <span className={line.own === null ? styles.valueSoft : styles.value}>{creditsValueText(line)}</span>
                  {!open && (
                    <span className={styles.actions}>
                      <button
                        type="button"
                        id={`credits-edit-${key}`}
                        className={styles.textButton}
                        aria-describedby={`credits-label-${key}`}
                        onClick={() => openEdit(line)}
                      >
                        {line.own === null ? 'Régler' : 'Modifier'}
                      </button>
                      {line.own !== null && (
                        <button
                          type="button"
                          id={`credits-remove-${key}`}
                          className={styles.textButton}
                          aria-describedby={`credits-label-${key}`}
                          aria-expanded={confirming !== null}
                          disabled={confirming !== null}
                          onClick={() => {
                            setEditing(null)
                            setRemoving({ season: line.season, busy: false })
                          }}
                        >
                          Retirer
                        </button>
                      )}
                    </span>
                  )}
                </div>

                {open && (
                  <form className={styles.form} onSubmit={(event) => void save(event, line)}>
                    <label className={styles.field}>
                      <span className={styles.visuallyHidden}>{creditsFieldLabel(line)}</span>
                      <input
                        ref={inputRef}
                        type="text"
                        inputMode="numeric"
                        className={styles.input}
                        value={open.text}
                        placeholder="1:30"
                        autoComplete="off"
                        aria-invalid={open.error}
                        aria-describedby={open.error ? errorId : undefined}
                        disabled={open.saving}
                        onChange={(event) => setEditing({ ...open, text: event.target.value, error: false })}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.stopPropagation()
                            closeEdit(line.season)
                          }
                        }}
                      />
                    </label>
                    <button type="submit" className={styles.button} disabled={open.saving}>Enregistrer</button>
                    <button type="button" className={styles.button} disabled={open.saving} onClick={() => closeEdit(line.season)}>
                      Annuler
                    </button>
                    {open.error && <p id={errorId} className={styles.error} role="alert">{CREDITS_FORMAT_ERROR}</p>}
                  </form>
                )}

                {confirming && (
                  <div className={styles.confirm} role="group" aria-label={`Confirmer le retrait : ${line.label}`}>
                    <p className={styles.confirmText}>{creditsRemoveQuestion(line, seriesSeconds)}</p>
                    <div className={styles.confirmActions}>
                      <button type="button" className={styles.button} disabled={confirming.busy} onClick={() => void remove(line)}>
                        Retirer
                      </button>
                      <button
                        type="button"
                        ref={cancelRef}
                        className={styles.button}
                        disabled={confirming.busy}
                        onClick={() => cancelRemove(line.season)}
                      >
                        Annuler
                      </button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
