'use client'

/**
 * "Demandes" section of the Médiathèque list (ADMIN-4B), between the
 * title-sentence and the list. One line per pending film request, a Rouille
 * pixel in front, with "Marquer comme ajouté" (status added, undoable for a
 * few seconds) and "Refuser" (status rejected, confirmed inside the page).
 * "Voir les demandes traitées" unfolds the 20 most recently decided, in grey,
 * with "Remettre en attente" only.
 *
 * Reads and writes through useLibraryRequests (GET and PATCH of the existing
 * /api/media-requests routes). The dashboard line "demande(s) de film en
 * attente" opens the list on this section (#demandes); the heading then takes
 * the focus, which brings it into view.
 */

import { useEffect, useRef, useState } from 'react'
import { useAdminToast } from '@/components/admin/Toast/Toast'
import { useLibraryRequests } from '@/components/admin/hooks/useLibraryRequests'
import { REQUESTS_ANCHOR } from '@/lib/admin-navigation'
import {
  NO_PROCESSED,
  REFUSE_DETAIL,
  REQUESTS_LOADING,
  REQUESTS_TITLE,
  REQUESTS_UNAVAILABLE,
  UNDO_DELAY_MS,
  addedNote,
  pendingRows,
  pendingSummary,
  processedRows,
  processedDetails,
  processedToggleLabel,
  refuseQuestion,
  refusedNote,
  requestDetails,
  requestTitle,
  restoredNote,
  type RequestRow,
} from '@/lib/admin-requests'
import styles from './LibraryScreen.module.css'

interface LibraryRequestsProps {
  /** Asks for a new reading of the dashboard figures (pending requests) */
  onRequestsChange?: () => void
}

interface Note {
  text: string
  /** Request that "Annuler" puts back in pending (after "Marquer comme ajouté") */
  undo: RequestRow | null
}

const PROCESSED_ID = 'library-requests-processed'

/** True when the address asks for the requests section */
function openedOnRequests(location: Pick<Location, 'hash' | 'search'>): boolean {
  return location.hash === `#${REQUESTS_ANCHOR}` || new URLSearchParams(location.search).get('onglet') === REQUESTS_ANCHOR
}

export function LibraryRequests({ onRequestsChange }: LibraryRequestsProps) {
  const { addToast } = useAdminToast()
  const requests = useLibraryRequests()
  const [now] = useState(() => Date.now())

  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [showProcessed, setShowProcessed] = useState(false)
  const [note, setNote] = useState<Note | null>(null)

  const headingRef = useRef<HTMLHeadingElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const returnFocusTo = useRef<string | null>(null)
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Opened from the dashboard (#demandes) or from the former Demandes sub-tab
  // (onglet=demandes, rewritten to #demandes): the heading takes the focus
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (openedOnRequests(window.location)) headingRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(() => () => {
    if (noteTimer.current) clearTimeout(noteTimer.current)
  }, [])

  // The confirmation takes the focus on the button that changes nothing
  useEffect(() => {
    if (confirmingId) {
      cancelRef.current?.focus()
    } else if (returnFocusTo.current) {
      document.getElementById(returnFocusTo.current)?.focus()
      returnFocusTo.current = null
    }
  }, [confirmingId])

  function showNote(next: Note) {
    if (noteTimer.current) clearTimeout(noteTimer.current)
    setNote(next)
    noteTimer.current = setTimeout(() => {
      setNote(null)
      noteTimer.current = null
    }, UNDO_DELAY_MS)
  }

  /** The line that had the focus is gone: the focus goes back to the heading */
  function focusHeading() {
    headingRef.current?.focus()
  }

  async function changeStatus(row: RequestRow, status: RequestRow['status']): Promise<boolean> {
    const accepted = await requests.setStatus(row.id, status)
    if (!accepted) {
      addToast('error', 'Action impossible', 'La demande n’a pas changé. Réessayez dans un instant.')
      return false
    }
    onRequestsChange?.()
    return true
  }

  async function markAdded(row: RequestRow) {
    if (!(await changeStatus(row, 'added'))) return
    showNote({ text: addedNote(row), undo: row })
    focusHeading()
  }

  async function undoAdded(row: RequestRow) {
    if (!(await changeStatus(row, 'pending'))) return
    showNote({ text: restoredNote(row), undo: null })
    focusHeading()
  }

  function askRefuse(row: RequestRow) {
    setConfirmingId(row.id)
  }

  function cancelRefuse() {
    if (confirmingId) returnFocusTo.current = `library-refuse-${confirmingId}`
    setConfirmingId(null)
  }

  async function confirmRefuse(row: RequestRow) {
    if (!(await changeStatus(row, 'rejected'))) return
    setConfirmingId(null)
    showNote({ text: refusedNote(row), undo: null })
    focusHeading()
  }

  async function putBack(row: RequestRow) {
    if (!(await changeStatus(row, 'pending'))) return
    showNote({ text: restoredNote(row), undo: null })
    focusHeading()
  }

  const pending = pendingRows(requests.rows)
  const processed = processedRows(requests.rows)
  const ready = requests.status === 'ready'
  const summary = ready
    ? pendingSummary(pending.length)
    : requests.status === 'failed' ? REQUESTS_UNAVAILABLE : REQUESTS_LOADING

  return (
    <section id={REQUESTS_ANCHOR} className={styles.requests} aria-labelledby="library-requests-title">
      <div className={styles.requestsHead}>
        <h2 id="library-requests-title" ref={headingRef} tabIndex={-1} className={styles.requestsTitle}>
          {REQUESTS_TITLE}
        </h2>
        <p className={styles.requestsSummary}>{summary}</p>
        {ready && (
          <button
            type="button"
            className={`${styles.textButton} ${styles.requestsToggle}`}
            aria-expanded={showProcessed}
            aria-controls={PROCESSED_ID}
            onClick={() => setShowProcessed((open) => !open)}
          >
            {processedToggleLabel(showProcessed)}
          </button>
        )}
      </div>

      <div className={styles.requestsNote}>
        <p role="status" className={styles.requestsNoteText}>{note?.text ?? ''}</p>
        {note?.undo && (
          <button
            type="button"
            className={styles.textButton}
            onClick={() => note.undo && void undoAdded(note.undo)}
            disabled={requests.busyIds.has(note.undo.id)}
          >
            Annuler
          </button>
        )}
      </div>

      {pending.length > 0 && (
        <ul className={styles.requestList} aria-label="Demandes en attente">
          {pending.map((row) => {
            const busy = requests.busyIds.has(row.id)
            const confirming = confirmingId === row.id
            return (
              <li key={row.id} className={styles.request}>
                <div className={styles.requestLine}>
                  <span className={`${styles.pixel} ${styles.pixelSignal}`} aria-hidden="true" />
                  <p className={styles.requestText}>
                    <span className={styles.requestTitle}>{requestTitle(row)}</span>
                    <span className={styles.requestMeta}>{requestDetails(row, now)}</span>
                  </p>
                  <div className={styles.requestActions}>
                    <button
                      type="button"
                      className={styles.textButton}
                      onClick={() => void markAdded(row)}
                      disabled={busy || confirming}
                    >
                      Marquer comme ajouté
                    </button>
                    <button
                      type="button"
                      id={`library-refuse-${row.id}`}
                      className={styles.textButton}
                      aria-expanded={confirming}
                      onClick={() => askRefuse(row)}
                      disabled={busy || confirming}
                    >
                      Refuser
                    </button>
                  </div>
                </div>
                {confirming && (
                  <div
                    className={styles.requestConfirm}
                    role="group"
                    aria-label={`Confirmer le refus de ${requestTitle(row)}`}
                  >
                    <p className={styles.confirmText}>{refuseQuestion(row)}</p>
                    <p className={styles.confirmDetail}>{REFUSE_DETAIL}</p>
                    <div className={styles.confirmActions}>
                      <button
                        type="button"
                        className={styles.button}
                        onClick={() => void confirmRefuse(row)}
                        disabled={busy}
                      >
                        Refuser la demande
                      </button>
                      <button
                        type="button"
                        ref={cancelRef}
                        className={styles.button}
                        onClick={cancelRefuse}
                        disabled={busy}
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

      {ready && showProcessed && (
        <div id={PROCESSED_ID} className={styles.processed}>
          <h3 id="library-requests-processed-title" className={styles.processedTitle}>Demandes traitées</h3>
          {processed.length === 0 ? (
            <p className={styles.processedEmpty}>{NO_PROCESSED}</p>
          ) : (
            <ul className={styles.requestList} aria-labelledby="library-requests-processed-title">
              {processed.map((row) => (
                <li key={row.id} className={`${styles.request} ${styles.requestProcessed}`}>
                  <div className={styles.requestLine}>
                    <span className={styles.pixel} aria-hidden="true" />
                    <p className={styles.requestText}>
                      <span>{requestTitle(row)}</span>
                      <span>{processedDetails(row, now)}</span>
                    </p>
                    <div className={styles.requestActions}>
                      <button
                        type="button"
                        className={styles.textButton}
                        onClick={() => void putBack(row)}
                        disabled={requests.busyIds.has(row.id)}
                      >
                        Remettre en attente
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
