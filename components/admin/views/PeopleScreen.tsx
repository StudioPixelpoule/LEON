'use client'

/**
 * Admin Personnes screen (ADMIN-5): a single screen, without sub-tabs, in
 * place of the former Utilisateurs and Activité sub-tabs. Same look as the
 * dashboard, the Transcodage screen and the Médiathèque.
 *
 * - Title-sentence: how many people have an account, then in grey who
 *   watches what right now (same definitions as the dashboard: positions
 *   moved less than 5 minutes ago, test accounts left out).
 * - "Inviter une personne": the existing InviteUserForm in a panel of the
 *   page (POST /api/admin/invitations, same limits).
 * - One line per person (test accounts hidden): name and address, state,
 *   activity, actions.
 * - Actions: "Renvoyer" and "Annuler l'invitation" for an invitation never
 *   accepted, "Supprimer le compte" for an active account, none on oneself or
 *   an administrator. A deletion is only possible after its preview
 *   (GET /api/admin/users/[id]) and a confirmation inside the page that names
 *   the person; one at a time.
 * - "Lectures en cours (N)": the positions of a person, each removable after
 *   a confirmation (DELETE /api/users, kept from the former Utilisateurs).
 * - "M'envoyer un courriel d'essai" (COURRIELS-1): the email layout sent to
 *   the administrator's own address, or to mail-tester.com
 *   (POST /api/admin/email-test).
 * - "M'envoyer le résumé de cette semaine" (COURRIELS-2a): the real Friday
 *   digest of the week under way, to the same destinations, nothing sent when
 *   nothing is new (POST /api/admin/email-digest-test). One test panel open
 *   at a time.
 */

import { Fragment, useEffect, useRef, useState } from 'react'
import { useAdminToast } from '@/components/admin/Toast/Toast'
import { InviteUserForm } from '@/components/admin/components/InviteUserForm'
import { TestEmailForm, type TestEmailKind } from '@/components/admin/components/TestEmailForm'
import { useAdminDialog } from '@/components/admin/hooks/useAdminDialog'
import { usePeople } from '@/components/admin/hooks/usePeople'
import {
  PEOPLE_FOOTER,
  deletionConfirmLabel,
  deletionConsequences,
  deletionQuestion,
  peopleHeadline,
  personActions,
  personActivity,
  personName,
  personState,
  positionQuestion,
  positionTitle,
  positionsLabel,
  visiblePeople,
  watchingSentence,
  type DeletionMode,
  type DeletionPreview,
} from '@/lib/admin-people'
import type { AdminUser, InProgressItem } from '@/types/admin'
import styles from './PeopleScreen.module.css'

interface PeopleScreenProps {
  /** Asks the dashboard figures (and the shell) for a new reading after an account left */
  onPeopleChange?: () => void
}

interface PendingDeletion {
  user: AdminUser
  mode: DeletionMode
  /** null while the preview loads */
  preview: DeletionPreview | null
  previewFailed: boolean
  busy: boolean
}

interface PendingPosition {
  userId: string
  item: InProgressItem
  busy: boolean
}

export function PeopleScreen({ onPeopleChange }: PeopleScreenProps) {
  const { addToast } = useAdminToast()
  const people = usePeople()
  const now = people.readAt

  const [inviting, setInviting] = useState(false)
  const [resending, setResending] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingDeletion | null>(null)
  const [openPositions, setOpenPositions] = useState<string | null>(null)
  const [pendingPosition, setPendingPosition] = useState<PendingPosition | null>(null)

  const [inviteBusy, setInviteBusy] = useState(false)
  const inviteButtonRef = useRef<HTMLButtonElement>(null)
  // The open test panel, if any: the layout test or the digest of the week
  const [testing, setTesting] = useState<TestEmailKind | null>(null)
  const [testBusy, setTestBusy] = useState(false)
  const testButtonRef = useRef<HTMLButtonElement>(null)
  const digestButtonRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const headlineRef = useRef<HTMLParagraphElement>(null)
  const returnFocusTo = useRef<string | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  // The confirmation takes the focus, on the button that changes nothing
  const confirmingKey = pending ? `${pending.user.id}-${pending.mode}` : null
  useEffect(() => {
    if (confirmingKey) {
      cancelRef.current?.focus()
    } else if (returnFocusTo.current) {
      document.getElementById(returnFocusTo.current)?.focus()
      returnFocusTo.current = null
    }
  }, [confirmingKey])

  // Escape closes the invitation panel (not while sending) and cancels a confirmation (ADMIN-6D)
  const invitePanel = useAdminDialog<HTMLElement>({
    open: inviting,
    onClose: closeInvite,
    busy: inviteBusy,
    trapFocus: false,
    returnFocus: inviteButtonRef,
  })
  const testPanel = useAdminDialog<HTMLElement>({
    open: testing !== null,
    onClose: closeTest,
    busy: testBusy,
    trapFocus: false,
    returnFocus: testing === 'digest' ? digestButtonRef : testButtonRef,
  })
  const deletionKeys = useAdminDialog<HTMLDivElement>({
    open: pending !== null,
    onClose: cancelDeletion,
    busy: pending?.busy ?? false,
    trapFocus: false,
    manageFocus: false,
  })

  const rows = visiblePeople(people.users)

  // ─── Invitation ───────────────────────────────────────────────────────────

  function closeInvite() {
    setInviting(false)
    setInviteBusy(false)
    inviteButtonRef.current?.focus()
  }

  function closeTest() {
    const button = testing === 'digest' ? digestButtonRef : testButtonRef
    setTesting(null)
    setTestBusy(false)
    button.current?.focus()
  }

  /** Opens this test panel, or closes it when it is the one open (never while sending) */
  function toggleTest(kind: TestEmailKind) {
    if (testBusy) return
    setTesting((open) => (open === kind ? null : kind))
  }

  async function handleInvite(email: string, firstName: string) {
    const result = await people.invite(email, firstName)
    if (result.ok) {
      addToast('success', 'Invitation envoyée', 'La personne reçoit un courriel pour choisir son mot de passe.')
      closeInvite()
    }
    return result
  }

  async function handleResend(user: AdminUser) {
    setResending(user.id)
    const result = await people.resend(user.id)
    if (!mounted.current) return
    setResending(null)
    if (result.ok) {
      addToast('success', 'Invitation renvoyée', 'Un nouveau courriel vient de partir. Le lien précédent ne fonctionne plus.')
    } else {
      addToast('error', 'Invitation non envoyée', result.message)
    }
  }

  // ─── Deletion and cancellation ────────────────────────────────────────────

  function askDeletion(user: AdminUser, mode: DeletionMode) {
    if (pending?.busy) return
    setPendingPosition(null)
    setPending({ user, mode, preview: null, previewFailed: false, busy: false })
    void (async () => {
      const preview = await people.preview(user.id)
      if (!mounted.current) return
      setPending((previous) => previous && previous.user.id === user.id && previous.mode === mode
        ? { ...previous, preview, previewFailed: preview === null }
        : previous)
    })()
  }

  function cancelDeletion() {
    if (pending) returnFocusTo.current = deletionButtonId(pending.user.id, pending.mode)
    setPending(null)
  }

  async function confirmDeletion() {
    if (!pending?.preview || pending.busy) return
    const { user, mode } = pending
    setPending({ ...pending, busy: true })
    const result = await people.removeAccount(user.id, mode)
    if (!mounted.current) return
    if (result.ok) {
      addToast('success', mode === 'invitation' ? 'Invitation annulée' : 'Compte supprimé', result.message)
      setPending(null)
      if (openPositions === user.id) setOpenPositions(null)
      onPeopleChange?.()
      headlineRef.current?.focus()
    } else {
      addToast('error', mode === 'invitation' ? 'Invitation non annulée' : 'Suppression impossible', result.message)
      setPending((previous) => previous && previous.user.id === user.id ? { ...previous, busy: false } : previous)
    }
  }

  // ─── Lectures en cours ────────────────────────────────────────────────────

  function togglePositions(user: AdminUser) {
    setPendingPosition(null)
    setOpenPositions((open) => open === user.id ? null : user.id)
  }

  async function confirmPosition() {
    if (!pendingPosition || pendingPosition.busy) return
    const { userId, item } = pendingPosition
    setPendingPosition({ ...pendingPosition, busy: true })
    const result = await people.removePosition(userId, item.media_id)
    if (!mounted.current) return
    if (result.ok) {
      addToast('success', 'Lecture retirée', `${positionTitle(item)} n'est plus dans les lectures en cours.`)
      setPendingPosition(null)
    } else {
      addToast('error', 'Lecture non retirée', result.message)
      setPendingPosition((previous) => previous ? { ...previous, busy: false } : previous)
    }
  }

  // ─── Render ───────────────────────────────────────────────────────────────

  const ready = people.status === 'ready'
  const deletionBusy = pending?.busy === true

  return (
    <div className={styles.screen}>
      <h1 className={styles.visuallyHidden}>Personnes</h1>
      <div className={styles.top}>
        <p className={styles.headline} ref={headlineRef} tabIndex={-1}>
          {ready ? (
            <>
              <span className={styles.headlineStrong}>{peopleHeadline(rows.length)}</span>{' '}
              <span className={styles.headlineSoft}>{watchingSentence(rows, now)}</span>
            </>
          ) : (
            <span className={styles.headlineSoft}>
              {people.status === 'failed' ? 'La liste des personnes est indisponible pour le moment.' : 'Lecture de la liste…'}
            </span>
          )}
        </p>
        <div className={styles.topActions}>
          <button
            ref={inviteButtonRef}
            type="button"
            className={`${styles.button} ${styles.buttonFilled}`}
            aria-expanded={inviting}
            aria-controls="people-invite-panel"
            onClick={() => setInviting((open) => !open)}
          >
            Inviter une personne
          </button>
          <button
            ref={testButtonRef}
            type="button"
            className={styles.button}
            aria-expanded={testing === 'layout'}
            aria-controls="people-test-email-panel"
            onClick={() => toggleTest('layout')}
          >
            M&apos;envoyer un courriel d&apos;essai
          </button>
          <button
            ref={digestButtonRef}
            type="button"
            className={styles.button}
            aria-expanded={testing === 'digest'}
            aria-controls="people-test-email-panel"
            onClick={() => toggleTest('digest')}
          >
            M&apos;envoyer le résumé de cette semaine
          </button>
        </div>
      </div>

      {inviting && (
        <section
          id="people-invite-panel"
          ref={invitePanel.ref}
          className={styles.panel}
          aria-label="Inviter une personne"
          onKeyDown={invitePanel.onKeyDown}
        >
          <InviteUserForm onSubmit={handleInvite} onCancel={closeInvite} onBusyChange={setInviteBusy} />
        </section>
      )}

      {testing && (
        <section
          id="people-test-email-panel"
          ref={testPanel.ref}
          className={styles.panel}
          aria-label={testing === 'digest' ? 'Résumé de cette semaine' : 'Courriel d\'essai'}
          onKeyDown={testPanel.onKeyDown}
        >
          {/* A new key per kind: switching panels starts from a fresh form */}
          <TestEmailForm key={testing} kind={testing} onCancel={closeTest} onBusyChange={setTestBusy} />
        </section>
      )}

      <section aria-label="Liste des personnes">
        {rows.length > 0 && (
          <table className={styles.table} role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Personne</th>
                <th scope="col" role="columnheader" className={styles.state}>État</th>
                <th scope="col" role="columnheader" className={styles.activity}>Activité</th>
                <th scope="col" role="columnheader" className={styles.actionsCell}>
                  <span className={styles.visuallyHidden}>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {rows.map((user) => {
                const name = personName(user)
                const state = personState(user, now)
                const actions = personActions(user)
                const confirming = pending?.user.id === user.id ? pending : null
                const positionsOpen = openPositions === user.id
                return (
                  <Fragment key={user.id}>
                    <tr role="row">
                      <th scope="row" role="rowheader" className={styles.person}>
                        <span className={styles.name}>{name}{user.is_self && <span className={styles.self}> (vous)</span>}</span>
                        <span className={styles.address}>{user.email}</span>
                      </th>
                      <td role="cell" className={styles.state}>
                        <span className={styles.stateLine}>
                          {state.tone === 'signal' && <span className={styles.pixel} aria-hidden="true" />}
                          {state.label}
                        </span>
                      </td>
                      <td role="cell" className={styles.activity}>{personActivity(user, now)}</td>
                      <td role="cell" className={styles.actionsCell}>
                        <div className={styles.rowActions}>
                          {user.in_progress_items.length > 0 && (
                            <button
                              type="button"
                              className={styles.textButton}
                              aria-expanded={positionsOpen}
                              aria-controls={`people-positions-${user.id}`}
                              onClick={() => togglePositions(user)}
                            >
                              {positionsLabel(user.in_progress_items.length)}
                            </button>
                          )}
                          {actions.includes('resend') && (
                            <button
                              type="button"
                              className={styles.textButton}
                              onClick={() => void handleResend(user)}
                              disabled={resending === user.id}
                            >
                              Renvoyer
                            </button>
                          )}
                          {actions.includes('cancel-invitation') && (
                            <button
                              type="button"
                              id={deletionButtonId(user.id, 'invitation')}
                              className={styles.textButton}
                              aria-expanded={confirming?.mode === 'invitation'}
                              onClick={() => askDeletion(user, 'invitation')}
                              disabled={confirming !== null || deletionBusy}
                            >
                              Annuler l&apos;invitation
                            </button>
                          )}
                          {actions.includes('delete') && (
                            <button
                              type="button"
                              id={deletionButtonId(user.id, 'delete')}
                              className={styles.textButton}
                              aria-expanded={confirming?.mode === 'delete'}
                              onClick={() => askDeletion(user, 'delete')}
                              disabled={confirming !== null || deletionBusy}
                            >
                              Supprimer le compte
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {confirming && (
                      <tr role="row" className={styles.subRow}>
                        <td role="cell" colSpan={4} className={styles.subCell}>
                          <div role="group" aria-label={deletionQuestion(name, confirming.mode)} onKeyDown={deletionKeys.onKeyDown}>
                            <p className={styles.confirmText}>{deletionQuestion(name, confirming.mode)}</p>
                            <p className={styles.confirmDetail} role="status">
                              {confirming.preview
                                ? deletionConsequences(confirming.preview, confirming.mode)
                                : confirming.previewFailed
                                  ? "L'aperçu est indisponible : rien ne sera supprimé. Réessayez dans un instant."
                                  : 'Lecture de ce qui sera effacé…'}
                            </p>
                            <div className={styles.confirmActions}>
                              <button
                                type="button"
                                className={styles.button}
                                onClick={() => void confirmDeletion()}
                                disabled={!confirming.preview || confirming.busy}
                              >
                                {deletionConfirmLabel(name, confirming.mode)}
                              </button>
                              <button
                                type="button"
                                ref={cancelRef}
                                className={styles.button}
                                onClick={cancelDeletion}
                                disabled={confirming.busy}
                              >
                                Annuler
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}

                    {positionsOpen && user.in_progress_items.length > 0 && (
                      <tr role="row" className={styles.subRow}>
                        <td role="cell" colSpan={4} className={styles.subCell} id={`people-positions-${user.id}`}>
                          <ul className={styles.positions} aria-label={`Lectures en cours de ${name}`}>
                            {user.in_progress_items.map((item) => {
                              const askingThis = pendingPosition?.userId === user.id && pendingPosition.item.media_id === item.media_id
                              return (
                                <li key={item.media_id} className={styles.position}>
                                  <div className={styles.positionLine}>
                                    <span className={styles.positionTitle}>{positionTitle(item)}</span>
                                    <span className={styles.positionMeta}>{item.progress_percent} %</span>
                                    <button
                                      type="button"
                                      className={styles.textButton}
                                      disabled={askingThis}
                                      onClick={() => setPendingPosition({ userId: user.id, item, busy: false })}
                                    >
                                      Retirer
                                    </button>
                                  </div>
                                  {askingThis && pendingPosition && (
                                    <div className={styles.positionConfirm} role="group" aria-label={`Retirer ${positionTitle(item)}`}>
                                      <p className={styles.confirmDetail}>{positionQuestion(item, name)}</p>
                                      <div className={styles.confirmActions}>
                                        <button type="button" className={styles.button} disabled={pendingPosition.busy} onClick={() => void confirmPosition()}>
                                          Retirer
                                        </button>
                                        <button type="button" className={styles.button} disabled={pendingPosition.busy} onClick={() => setPendingPosition(null)}>
                                          Annuler
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </li>
                              )
                            })}
                          </ul>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        )}

        {ready && rows.length === 0 && (
          <p className={styles.placeholder}>Aucune personne n&apos;a de compte pour le moment.</p>
        )}

        <p className={styles.footer}>{PEOPLE_FOOTER}</p>
      </section>
    </div>
  )
}

function deletionButtonId(userId: string, mode: DeletionMode): string {
  return `people-${mode}-${userId}`
}
