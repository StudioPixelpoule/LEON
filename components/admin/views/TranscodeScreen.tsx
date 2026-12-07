'use client'

/**
 * Admin Transcodage screen (ADMIN-3B): a title-sentence, the running
 * conversion with its controls, the failures, the queue, the conversions
 * finished lately and a line of rarely useful actions. Same look as the
 * dashboard (OverviewView), on the tokens of the admin shell.
 *
 * State: GET /api/transcode?quick=true (useTranscodeScreen). Actions: the
 * existing routes, POST /api/transcode (start, pause, resume, stop, scan,
 * cleanup-incomplete, start-watcher, stop-watcher) and POST
 * /api/admin/transcode-queue (move-to-top, remove, retry-failed,
 * dismiss-failed). The former TranscodeView stays in the repository until
 * ADMIN-6.
 */

import { useEffect, useRef, useState } from 'react'
import { useAdminToast } from '@/components/admin/Toast/Toast'
import {
  TRANSCODE_QUEUE_URL,
  TRANSCODE_URL,
  postAction,
  useTranscodeScreen,
  type ActionAnswer,
} from '@/components/admin/hooks/useTranscodeScreen'
import {
  QUEUE_PREVIEW_SIZE,
  cleanupMessage,
  currentProgressLabel,
  formatDateTime,
  isLongReason,
  queuePreview,
  recentDetail,
  scanMessage,
  shortReason,
  transcodeHeadline,
  transcodeSummary,
  type FailureLine,
  type TranscodeStatus,
} from '@/lib/admin-transcode'
import type { ToastType } from '@/types/admin'
import styles from './TranscodeScreen.module.css'

interface TranscodeScreenProps {
  /** Conversions in progress plus waiting, each time the state is read (menu counter) */
  onQueueSizeChange?: (queueSize: number) => void
}

interface Feedback {
  type: ToastType
  title: string
  message?: string
}

type Confirmation = 'stop' | 'cleanup' | null

const STATUS_LINE: Record<TranscodeStatus, string> = {
  running: 'Se met en pause dès que quelqu\'un regarde un film.',
  'paused-manual': 'Reprendra où elle en était.',
  'paused-playback': 'Reprendra d\'elle-même à la fin de la lecture.',
  idle: 'Se met en pause dès que quelqu\'un regarde un film.',
}

export function TranscodeScreen({ onQueueSizeChange }: TranscodeScreenProps) {
  const { addToast } = useAdminToast()
  const { screen, failed, readAt, refresh } = useTranscodeScreen()
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [confirming, setConfirming] = useState<Confirmation>(null)
  const [queueExpanded, setQueueExpanded] = useState(false)
  const [openReasons, setOpenReasons] = useState<ReadonlySet<string>>(new Set())

  const confirmRef = useRef<HTMLButtonElement>(null)
  const stopRef = useRef<HTMLButtonElement>(null)
  const cleanupRef = useRef<HTMLButtonElement>(null)

  const queueSize = screen?.queueSize
  useEffect(() => {
    if (queueSize !== undefined) onQueueSizeChange?.(queueSize)
  }, [queueSize, onQueueSizeChange])

  // The confirmation takes the focus, so the keyboard lands on its buttons
  useEffect(() => {
    if (confirming) confirmRef.current?.focus()
  }, [confirming])

  // A confirmation for a conversion that no longer exists goes away
  useEffect(() => {
    if (confirming === 'stop' && screen && !screen.canStop) setConfirming(null)
  }, [confirming, screen])

  async function run(key: string, perform: () => Promise<Feedback>, failure: string) {
    setBusy((previous) => new Set(previous).add(key))
    try {
      const feedback = await perform()
      addToast(feedback.type, feedback.title, feedback.message)
    } catch (error) {
      console.warn(`[ADMIN] Transcode action "${key}" failed:`, error)
      addToast('error', failure, 'Réessayez dans un instant.')
    } finally {
      setBusy((previous) => {
        const next = new Set(previous)
        next.delete(key)
        return next
      })
      await refresh()
    }
  }

  const control = (action: 'start' | 'pause' | 'resume' | 'stop', feedback: Feedback, failure: string) =>
    run('control', async () => {
      await postAction(TRANSCODE_URL, { action })
      return feedback
    }, failure)

  const onQueue = (key: string, body: Record<string, unknown>, feedback: Feedback, failure: string) =>
    run(key, async () => {
      await postAction(TRANSCODE_QUEUE_URL, body)
      return feedback
    }, failure)

  function cancelConfirmation() {
    const trigger = confirming === 'stop' ? stopRef.current : cleanupRef.current
    setConfirming(null)
    trigger?.focus()
  }

  function toggleReason(id: string) {
    setOpenReasons((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  if (!screen) {
    return (
      <div className={styles.screen}>
        <h1 className={styles.visuallyHidden}>Transcodage</h1>
        <p className={styles.placeholder} role="status">
          {failed ? 'La file de conversion est indisponible pour le moment.' : 'Chargement de la file…'}
        </p>
      </div>
    )
  }

  const { current, status } = screen
  const preview = queuePreview(screen.queue, screen.pendingCount, queueExpanded)
  const controlBusy = busy.has('control')

  return (
    <div className={styles.screen}>
      <h1 className={styles.visuallyHidden}>Transcodage</h1>

      <p className={styles.headline}>
        <span className={styles.headlineStrong}>{transcodeHeadline(status)}</span>{' '}
        <span className={styles.headlineSoft}>{transcodeSummary(screen.pendingCount, screen.failures.length)}</span>
      </p>

      {failed && (
        <p className={styles.stale} role="status">
          Dernière mise à jour impossible, l&apos;état affiché peut dater.
        </p>
      )}

      {/* Running conversion */}
      <section className={styles.current} aria-labelledby="transcode-current">
        <h2 id="transcode-current" className={styles.visuallyHidden}>Conversion en cours</h2>
        {current ? (
          <>
            <p className={styles.currentTitle}>{current.title}</p>
            <p className={styles.currentProgress}>{currentProgressLabel(current, readAt)}</p>
            <div
              className={styles.bar}
              role="progressbar"
              aria-label={`Progression de ${current.title}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={current.progress}
            >
              <span className={styles.barFill} style={{ width: `${current.progress}%` }} />
            </div>
            <p className={styles.currentNote}>{STATUS_LINE[status]}</p>
          </>
        ) : (
          <p className={styles.currentEmpty}>Aucune conversion en cours</p>
        )}

        {(screen.canStart || screen.canPause || screen.canResume || screen.canStop) && (
          <div className={styles.actions}>
            {screen.canStart && (
              <button
                type="button"
                className={styles.button}
                disabled={controlBusy}
                onClick={() => control('start', { type: 'success', title: 'Conversion démarrée' }, 'La conversion n\'a pas pu démarrer')}
              >
                Démarrer
              </button>
            )}
            {screen.canPause && (
              <button
                type="button"
                className={styles.button}
                disabled={controlBusy}
                onClick={() => control('pause', { type: 'info', title: 'Conversion mise en pause' }, 'La conversion n\'a pas pu être mise en pause')}
              >
                Mettre en pause
              </button>
            )}
            {screen.canResume && (
              <button
                type="button"
                className={styles.button}
                disabled={controlBusy}
                onClick={() => control('resume', { type: 'success', title: 'Conversion reprise' }, 'La conversion n\'a pas pu reprendre')}
              >
                Reprendre
              </button>
            )}
            {screen.canStop && (
              <button
                ref={stopRef}
                type="button"
                className={styles.button}
                disabled={controlBusy || confirming === 'stop'}
                aria-expanded={confirming === 'stop'}
                onClick={() => setConfirming('stop')}
              >
                Arrêter
              </button>
            )}
          </div>
        )}

        {confirming === 'stop' && current && (
          <div className={styles.confirm} role="group" aria-labelledby="transcode-stop-question">
            <p id="transcode-stop-question" className={styles.confirmText}>
              Arrêter la conversion de {current.title}{'\u00a0'}? Elle repartira de zéro au prochain démarrage.
            </p>
            <div className={styles.actions}>
              <button
                ref={confirmRef}
                type="button"
                className={styles.button}
                disabled={controlBusy}
                onClick={() => {
                  setConfirming(null)
                  void control('stop', {
                    type: 'warning',
                    title: 'Conversion arrêtée',
                    message: 'Elle repartira de zéro au prochain démarrage.',
                  }, 'La conversion n\'a pas pu être arrêtée')
                }}
              >
                Arrêter la conversion
              </button>
              <button type="button" className={styles.button} onClick={cancelConfirmation}>
                Annuler
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Failures */}
      {screen.failures.length > 0 && (
        <section className={styles.section} aria-labelledby="transcode-failures">
          <h2 id="transcode-failures" className={styles.label}>
            <span className={styles.pixelSignal} aria-hidden="true" />
            Échecs
          </h2>
          <ul className={styles.list}>
            {screen.failures.map((failure) => (
              <FailureRow
                key={failure.id}
                failure={failure}
                open={openReasons.has(failure.id)}
                onToggle={() => toggleReason(failure.id)}
                retryBusy={busy.has(`retry:${failure.id}`)}
                dismissBusy={busy.has(`dismiss:${failure.id}`) || busy.has('dismiss-all')}
                onRetry={() => onQueue(
                  `retry:${failure.id}`,
                  { action: 'retry-failed', jobId: failure.id },
                  { type: 'success', title: 'Remis en file', message: failure.title },
                  'Impossible de remettre ce film en file',
                )}
                onDismiss={() => onQueue(
                  `dismiss:${failure.id}`,
                  { action: 'dismiss-failed', jobId: failure.id },
                  { type: 'info', title: 'Échec effacé', message: failure.title },
                  'Impossible d\'effacer cet échec',
                )}
              />
            ))}
          </ul>
          {screen.failures.length > 1 && (
            <div className={styles.listFooter}>
              <button
                type="button"
                className={styles.textButton}
                disabled={busy.has('dismiss-all')}
                onClick={() => onQueue(
                  'dismiss-all',
                  { action: 'dismiss-failed' },
                  { type: 'info', title: 'Échecs effacés' },
                  'Impossible d\'effacer les échecs',
                )}
              >
                Tout effacer
              </button>
            </div>
          )}
        </section>
      )}

      {/* Queue */}
      <section className={styles.section} aria-labelledby="transcode-queue">
        <h2 id="transcode-queue" className={styles.label}>File d&apos;attente</h2>
        <ul className={styles.list}>
          {preview.lines.length === 0 ? (
            <li className={`${styles.row} ${styles.rowEmpty}`}>File vide</li>
          ) : (
            preview.lines.map((line) => (
              <li key={line.id} className={styles.row}>
                <span className={styles.rank}>{line.rank}</span>
                <span id={`transcode-queue-${line.id}`} className={styles.rowTitle}>{line.title}</span>
                <span className={styles.rowActions}>
                  {line.rank > 1 && (
                    <button
                      type="button"
                      className={styles.textButton}
                      disabled={busy.has(`top:${line.id}`)}
                      aria-describedby={`transcode-queue-${line.id}`}
                      onClick={() => onQueue(
                        `top:${line.id}`,
                        { action: 'move-to-top', jobId: line.id },
                        { type: 'success', title: 'Placé en premier', message: line.title },
                        'Impossible de déplacer ce film',
                      )}
                    >
                      Passer en premier
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.textButton}
                    disabled={busy.has(`remove:${line.id}`)}
                    aria-describedby={`transcode-queue-${line.id}`}
                    onClick={() => onQueue(
                      `remove:${line.id}`,
                      { action: 'remove', jobId: line.id },
                      { type: 'info', title: 'Retiré de la file', message: line.title },
                      'Impossible de retirer ce film',
                    )}
                  >
                    Retirer
                  </button>
                </span>
              </li>
            ))
          )}
        </ul>
        {(preview.shownLabel || preview.moreLabel || queueExpanded) && (
          <div className={styles.listFooter}>
            {preview.shownLabel && <span className={styles.footerText}>{preview.shownLabel}</span>}
            {preview.moreLabel && (
              <button type="button" className={styles.textButton} onClick={() => setQueueExpanded(true)}>
                {preview.moreLabel}
              </button>
            )}
            {queueExpanded && screen.queue.length > QUEUE_PREVIEW_SIZE && (
              <button type="button" className={styles.textButton} onClick={() => setQueueExpanded(false)}>
                Afficher moins
              </button>
            )}
          </div>
        )}
      </section>

      {/* Finished lately */}
      {screen.recent.length > 0 && (
        <section className={styles.section} aria-labelledby="transcode-recent">
          <h2 id="transcode-recent" className={styles.label}>Terminés récemment</h2>
          <ul className={styles.list}>
            {screen.recent.map((line) => (
              <li key={`${line.id}-${line.completedAt}`} className={styles.row}>
                <span className={styles.rowTitle}>{line.title}</span>
                <span className={styles.rowDetail}>{recentDetail(line)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Rarely useful */}
      <section className={styles.rarely} aria-labelledby="transcode-rarely">
        <h2 id="transcode-rarely" className={styles.rarelyLabel}>Rarement utile</h2>
        <button
          type="button"
          className={styles.textButton}
          disabled={busy.has('scan')}
          onClick={() => run('scan', async () => {
            const answer: ActionAnswer = await postAction(TRANSCODE_URL, { action: 'scan' })
            return { type: 'success', title: 'Recherche terminée', message: scanMessage(answer.count ?? 0) }
          }, 'La recherche de nouveaux fichiers a échoué')}
        >
          {busy.has('scan') ? 'Recherche en cours…' : 'Rechercher de nouveaux fichiers'}
        </button>
        <button
          ref={cleanupRef}
          type="button"
          className={styles.textButton}
          disabled={busy.has('cleanup') || confirming === 'cleanup'}
          aria-expanded={confirming === 'cleanup'}
          onClick={() => setConfirming('cleanup')}
        >
          Nettoyer les conversions incomplètes
        </button>
        <button
          type="button"
          className={styles.textButton}
          disabled={busy.has('watcher')}
          onClick={() => {
            const enable = !screen.watcherActive
            void run('watcher', async () => {
              await postAction(TRANSCODE_URL, { action: enable ? 'start-watcher' : 'stop-watcher' })
              return enable
                ? { type: 'success', title: 'Surveillance des dossiers activée' }
                : { type: 'info', title: 'Surveillance des dossiers désactivée' }
            }, 'La surveillance des dossiers n\'a pas pu être changée')
          }}
        >
          {screen.watcherActive ? 'Désactiver la surveillance des dossiers' : 'Activer la surveillance des dossiers'}
        </button>

        {confirming === 'cleanup' && (
          <div className={styles.confirm} role="group" aria-labelledby="transcode-cleanup-question">
            <p id="transcode-cleanup-question" className={styles.confirmText}>
              Supprimer les conversions restées inachevées ? La conversion en cours n&apos;est pas touchée.
            </p>
            <div className={styles.actions}>
              <button
                ref={confirmRef}
                type="button"
                className={styles.button}
                onClick={() => {
                  setConfirming(null)
                  void run('cleanup', async () => {
                    const answer = await postAction(TRANSCODE_URL, { action: 'cleanup-incomplete' })
                    return { type: 'success', title: 'Nettoyage terminé', message: cleanupMessage(answer.cleaned?.length ?? 0) }
                  }, 'Le nettoyage a échoué')
                }}
              >
                Nettoyer
              </button>
              <button type="button" className={styles.button} onClick={cancelConfirmation}>
                Annuler
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

interface FailureRowProps {
  failure: FailureLine
  open: boolean
  onToggle: () => void
  retryBusy: boolean
  dismissBusy: boolean
  onRetry: () => void
  onDismiss: () => void
}

function FailureRow({ failure, open, onToggle, retryBusy, dismissBusy, onRetry, onDismiss }: FailureRowProps) {
  const long = isLongReason(failure.reason)
  const reasonId = `transcode-reason-${failure.id}`
  const titleId = `transcode-failure-${failure.id}`
  return (
    <li className={styles.row}>
      <span className={styles.failureText}>
        <span id={titleId} className={styles.rowTitle}>{failure.title}</span>
        <span className={styles.rowDetail}>{formatDateTime(failure.failedAt)}</span>
        <span id={reasonId} className={long && open ? `${styles.reason} ${styles.reasonOpen}` : styles.reason}>
          {long && !open ? shortReason(failure.reason) : failure.reason}
        </span>
        {long && (
          <button
            type="button"
            className={styles.textButton}
            aria-expanded={open}
            aria-controls={reasonId}
            onClick={onToggle}
          >
            {open ? 'Replier' : 'Lire la suite'}
          </button>
        )}
      </span>
      <span className={styles.rowActions}>
        <button
          type="button"
          className={styles.textButton}
          disabled={retryBusy}
          aria-describedby={titleId}
          onClick={onRetry}
        >
          Réessayer
        </button>
        <button
          type="button"
          className={styles.textButton}
          disabled={dismissBusy}
          aria-describedby={titleId}
          onClick={onDismiss}
        >
          Effacer
        </button>
      </span>
    </li>
  )
}
