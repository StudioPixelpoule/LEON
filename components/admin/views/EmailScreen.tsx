'use client'

/**
 * Admin Courriel screen (COURRIELS-2b): the Friday digest. Same look as the
 * other screens of the admin.
 *
 * - Title-sentence: the state of the week (« Envoi prévu vendredi 11
 *   décembre à 17 h, à 5 personnes », « Rien de nouveau cette semaine : pas
 *   d'envoi », « Envoyé le … », « Suspendu cette semaine »).
 * - Nouveautés: LEON's proposal for the next Friday, each line removable and
 *   movable (buttons, so the keyboard works), and any title of the catalogue
 *   can be added by a search.
 * - « Le film de la semaine » (COURRIELS-2c): LEON's choice by default (the
 *   best rated new title with a wide picture); « Film de la semaine » on a
 *   line puts that title forward instead, saved with the other choices.
 * - « Reporter » (COURRIELS-2c) holds a title of LEON's back for next week,
 *   where it comes first; « Annuler le report » puts it back. « Retirer »
 *   still removes it for good. A sentence and tooltips tell them apart.
 * - « À découvrir »: three titles, each replaced by another draw or a search.
 * - A short word (500 characters, plain text) shown at the top of the email.
 * - The preview of the email as it would leave, in an isolated frame,
 *   following the changes on the screen, saved or not.
 * - Enregistrer, M'envoyer cet aperçu (to the administrator only), Suspendre
 *   cette semaine / Reprendre, Revenir à la proposition de LEON (after a
 *   confirmation in the page).
 * - « M'envoyer un courriel d'essai » (the layout, or mail-tester.com), moved
 *   here from the Personnes screen, available even before the setup.
 * - « M'envoyer un exemple de demande arrivée » (COURRIELS-3): the email
 *   « Ta demande est arrivée » with a real title of the catalogue, to the
 *   administrator only, available even before the setup.
 * - The history of the past editions.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { useAdminToast } from '@/components/admin/Toast/Toast'
import { TestEmailForm } from '@/components/admin/components/TestEmailForm'
import { useAdminDialog } from '@/components/admin/hooks/useAdminDialog'
import { useEmailDigest, type PreviewResult } from '@/components/admin/hooks/useEmailDigest'
import { sessionFetch } from '@/lib/session-client'
import {
  CARRIED_LABEL,
  EMAIL_FOOTER,
  POSTPONE_HELP,
  POSTPONE_TOOLTIP,
  REMOVE_TOOLTIP,
  NOTE_MAX_LENGTH,
  SETUP_MISSING_MESSAGE,
  deliveryLabel,
  featuredLabel,
  featuredLine,
  frenchDate,
  moveItem,
  noteLength,
  removedLabel,
  screenHeadline,
  statusLabel,
  titlesLabel,
  type CatalogueTitleView,
  type DigestDraft,
  type DigestScreenView,
  type DiscoveryView,
  type EditionEntryView,
} from '@/lib/admin-email'
import styles from './EmailScreen.module.css'

/** « M'envoyer un exemple de demande arrivée » (COURRIELS-3) */
const REQUEST_ARRIVED_SAMPLE_URL = '/api/admin/email-request-arrived/sample'

/** The preview is asked again this long after the last change. */
const PREVIEW_DELAY_MS = 500
const SEARCH_DELAY_MS = 300

interface DraftState {
  entries: EditionEntryView[]
  /** LEON's titles removed since the last save */
  removed: EditionEntryView[]
  discoveries: DiscoveryView[]
  note: string
  /** The line the administrator put forward; null: LEON's choice */
  featured: string | null
  /** LEON's titles held back for next week */
  postponed: EditionEntryView[]
}

function initialDraft(view: DigestScreenView): DraftState {
  return {
    entries: view.edition.entries,
    removed: [],
    discoveries: view.edition.discoveries,
    note: view.edition.note,
    featured: view.edition.featured,
    postponed: view.edition.postponed ?? [],
  }
}

function toDraft(sendAt: string, state: DraftState): DigestDraft {
  return {
    sendAt,
    order: state.entries.map((entry) => entry.key),
    removed: state.removed.map((entry) => entry.key),
    added: state.entries.filter((entry) => entry.pick).map((entry) => entry.key),
    discoveries: state.discoveries.map(({ kind, id }) => ({ kind, id })),
    note: state.note,
    // A choice whose line was removed falls back to LEON's
    featured: state.featured && state.entries.some((entry) => entry.key === state.featured) ? state.featured : null,
    postponed: state.postponed.map((entry) => entry.key),
  }
}

/** What saving compares: the same draft, the same choices. */
function signature(state: DraftState): string {
  return JSON.stringify({
    entries: state.entries.map((entry) => entry.key),
    removed: state.removed.map((entry) => entry.key),
    discoveries: state.discoveries.map((item) => `${item.kind}:${item.id}`),
    note: state.note.trim(),
    featured: state.featured && state.entries.some((entry) => entry.key === state.featured) ? state.featured : null,
    postponed: state.postponed.map((entry) => entry.key),
  })
}

/** The catalogue title a line stands for. */
function titleKey(item: { kind: string; id: string }): string {
  return item.kind === 'film' ? `film:${item.id}` : `series:${item.id}`
}

function yearSuffix(year: number | null): string {
  return year ? ` (${year})` : ''
}

/**
 * The preview only (the email that leaves is untouched): a scrollbar always
 * shown in the frame, so a long email never looks cut where the frame ends,
 * even where the system hides scrollbars until they are used.
 */
const PREVIEW_SCROLLBAR_STYLE = '<style>'
  + 'html{overflow-y:scroll;}'
  + '::-webkit-scrollbar{width:12px;}'
  + '::-webkit-scrollbar-track{background:#1c1d20;}'
  + '::-webkit-scrollbar-thumb{background:#6b6e73;border:3px solid #1c1d20;border-radius:6px;}'
  + '@supports not selector(::-webkit-scrollbar){html{scrollbar-color:#6b6e73 #1c1d20;}}'
  + '</style>'

function withVisibleScrollbar(html: string): string {
  return html.includes('</head>')
    ? html.replace('</head>', () => `${PREVIEW_SCROLLBAR_STYLE}</head>`)
    : `${PREVIEW_SCROLLBAR_STYLE}${html}`
}

type SearchTarget = { kind: 'entry' } | { kind: 'discovery'; slot: number }

export function EmailScreen() {
  const { addToast } = useAdminToast()
  const digest = useEmailDigest()
  const view = digest.view

  const [draft, setDraft] = useState<DraftState | null>(null)
  const [savedSignature, setSavedSignature] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmingReset, setConfirmingReset] = useState(false)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [searchTarget, setSearchTarget] = useState<SearchTarget | null>(null)
  const [testing, setTesting] = useState(false)
  const [testBusy, setTestBusy] = useState(false)
  const [sampleBusy, setSampleBusy] = useState(false)
  const testButtonRef = useRef<HTMLButtonElement>(null)
  const resetCancelRef = useRef<HTMLButtonElement>(null)
  const pendingFocus = useRef<string | null>(null)
  /** Where each title postponed on this screen stood, to put it back in its place */
  const postponedFrom = useRef(new Map<string, number>())

  // A new answer of the server (load, save, action) starts a fresh draft
  useEffect(() => {
    if (!view) return
    const fresh = initialDraft(view)
    setDraft(fresh)
    setSavedSignature(signature(fresh))
  }, [view])

  // Focus follows a moved line
  useEffect(() => {
    if (!pendingFocus.current) return
    document.getElementById(pendingFocus.current)?.focus()
    pendingFocus.current = null
  }, [draft])

  useEffect(() => {
    if (confirmingReset) resetCancelRef.current?.focus()
  }, [confirmingReset])

  const sendAt = view?.edition.sendAt ?? ''
  const currentDraft = useMemo(() => (draft && sendAt ? toDraft(sendAt, draft) : null), [draft, sendAt])
  const draftKey = currentDraft ? JSON.stringify(currentDraft) : ''

  // The preview follows the draft, a moment after the last change
  const previewRequest = digest.preview
  useEffect(() => {
    if (!currentDraft) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const result = await previewRequest(currentDraft)
      if (!cancelled) setPreview(result)
    }, PREVIEW_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // draftKey stands for currentDraft
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, previewRequest])

  const testPanel = useAdminDialog<HTMLElement>({
    open: testing,
    onClose: closeTest,
    busy: testBusy,
    trapFocus: false,
    returnFocus: testButtonRef,
  })

  function closeTest() {
    setTesting(false)
    setTestBusy(false)
    testButtonRef.current?.focus()
  }

  const dirty = draft !== null && signature(draft) !== savedSignature
  const edition = view?.edition ?? null
  const frozen = edition !== null && edition.status !== 'draft' && edition.status !== 'suspended'

  // ─── Changes to the draft ────────────────────────────────────────────────

  function update(change: (state: DraftState) => DraftState) {
    setDraft((state) => (state ? change(state) : state))
  }

  function moveEntry(index: number, offset: -1 | 1) {
    if (!draft) return
    const entry = draft.entries[index]
    const target = index + offset
    // Keep the focus on the same button, or on the other one at an end of the list
    const atEnd = target === 0 || target === draft.entries.length - 1
    pendingFocus.current = entryButtonId(entry.key, atEnd ? (offset === -1 ? 'down' : 'up') : (offset === -1 ? 'up' : 'down'))
    update((state) => ({ ...state, entries: moveItem(state.entries, index, offset) }))
  }

  function removeEntry(entry: EditionEntryView) {
    update((state) => ({
      ...state,
      entries: state.entries.filter((item) => item.key !== entry.key),
      // A title the administrator added simply leaves; one of LEON's is removed for good once saved
      removed: entry.pick ? state.removed : [...state.removed, entry],
    }))
    pendingFocus.current = 'email-entries-heading'
  }

  /** « Reporter »: out of this week, first next week; nothing is marked. */
  function postponeEntry(entry: EditionEntryView) {
    if (!draft) return
    postponedFrom.current.set(entry.key, draft.entries.findIndex((item) => item.key === entry.key))
    update((state) => ({
      ...state,
      entries: state.entries.filter((item) => item.key !== entry.key),
      postponed: [...state.postponed, entry],
    }))
    pendingFocus.current = 'email-entries-heading'
  }

  /** « Annuler le report »: back in this week's digest, where it stood. */
  function cancelPostpone(entry: EditionEntryView) {
    const at = postponedFrom.current.get(entry.key)
    postponedFrom.current.delete(entry.key)
    update((state) => {
      const entries = [...state.entries]
      entries.splice(at === undefined || at < 0 ? entries.length : Math.min(at, entries.length), 0, entry)
      return { ...state, entries, postponed: state.postponed.filter((item) => item.key !== entry.key) }
    })
  }

  function restoreEntry(entry: EditionEntryView) {
    update((state) => ({
      ...state,
      removed: state.removed.filter((item) => item.key !== entry.key),
      entries: [...state.entries, entry],
    }))
  }

  function addTitle(title: CatalogueTitleView): string | null {
    if (!draft) return null
    const key = titleKey(title)
    if (draft.entries.some((entry) => titleKey(entry) === key)) return 'Ce titre est déjà dans le résumé.'
    const removed = draft.removed.find((entry) => titleKey(entry) === key)
    if (removed) {
      restoreEntry(removed)
      return null
    }
    const postponed = draft.postponed.find((entry) => titleKey(entry) === key)
    if (postponed) {
      cancelPostpone(postponed)
      return null
    }
    const entry: EditionEntryView = {
      key,
      kind: title.kind,
      id: title.id,
      title: title.title,
      year: title.year,
      posterUrl: title.posterUrl,
      detail: title.kind === 'series' ? 'Série' : null,
      pick: true,
      rating: title.rating ?? null,
      wide: title.wide === true,
    }
    update((state) => ({ ...state, entries: [...state.entries, entry] }))
    return null
  }

  /** Puts this line forward as « Le film de la semaine », or gives the choice back to LEON. */
  function toggleFeatured(entry: EditionEntryView, featuredNow: boolean) {
    update((state) => ({ ...state, featured: featuredNow ? null : entry.key }))
  }

  function setDiscovery(slot: number, discovery: DiscoveryView) {
    update((state) => {
      const discoveries = [...state.discoveries]
      discoveries[slot] = discovery
      return { ...state, discoveries }
    })
  }

  /** Another title of LEON's draw for this place: not shown elsewhere, not among the new titles. */
  function redraw(slot: number) {
    if (!draft || !view) return
    const taken = new Set([...draft.discoveries.map(titleKey), ...draft.entries.map(titleKey)])
    const pool = view.pool
    const current = draft.discoveries[slot]
    const start = current ? pool.findIndex((item) => titleKey(item) === titleKey(current)) + 1 : 0
    for (let step = 0; step < pool.length; step++) {
      const candidate = pool[(start + step) % pool.length]
      if (!taken.has(titleKey(candidate))) {
        setDiscovery(slot, candidate)
        return
      }
    }
    addToast('info', 'Aucun autre tirage', 'Tous les titres bien notés sont déjà proposés. Choisissez-en un par la recherche.')
  }

  function chooseFromSearch(title: CatalogueTitleView): string | null {
    if (!searchTarget || !draft) return null
    if (searchTarget.kind === 'entry') {
      const problem = addTitle(title)
      if (!problem) setSearchTarget(null)
      return problem
    }
    const key = titleKey(title)
    if (draft.entries.some((entry) => titleKey(entry) === key)) return 'Ce titre est déjà parmi les nouveautés.'
    if (draft.discoveries.some((item, index) => index !== searchTarget.slot && titleKey(item) === key)) {
      return 'Ce titre est déjà proposé à découvrir.'
    }
    setDiscovery(searchTarget.slot, title)
    setSearchTarget(null)
    return null
  }

  // ─── Actions ─────────────────────────────────────────────────────────────

  async function run(action: () => Promise<{ ok: boolean; message: string }>, title: string, failTitle: string) {
    if (busy) return
    setBusy(true)
    const result = await action()
    setBusy(false)
    if (result.ok) addToast('success', title, result.message)
    else addToast('error', failTitle, result.message)
    return result.ok
  }

  async function handleSave() {
    if (!currentDraft) return
    await run(() => digest.save(currentDraft), 'Résumé enregistré', 'Résumé non enregistré')
  }

  async function handleSendPreview() {
    if (!currentDraft) return
    await run(() => digest.sendPreview(currentDraft), 'Aperçu', 'Aperçu non envoyé')
  }

  async function handleSuspend() {
    if (!edition) return
    if (edition.status === 'suspended') await run(() => digest.resume(edition.sendAt), 'Résumé repris', 'Reprise impossible')
    else await run(() => digest.suspend(edition.sendAt), 'Résumé suspendu', 'Suspension impossible')
  }

  async function handleReset() {
    if (!edition) return
    const ok = await run(() => digest.reset(edition.sendAt), 'Proposition de LEON', 'Retour impossible')
    if (ok !== undefined) setConfirmingReset(false)
  }

  /** « M'envoyer un exemple de demande arrivée »: the answer comes as a toast. */
  async function handleSendSample() {
    if (sampleBusy) return
    setSampleBusy(true)
    try {
      const response = await sessionFetch(REQUEST_ARRIVED_SAMPLE_URL, { method: 'POST' })
      const body: { success?: boolean; message?: string } | null = await response.json().catch(() => null)
      if (response.ok && body?.success) addToast('success', 'Exemple envoyé', body.message ?? 'Exemple envoyé à votre adresse.')
      else addToast('error', 'Exemple non envoyé', body?.message ?? 'Une erreur est survenue. Réessayez dans un instant.')
    } catch {
      addToast('error', 'Exemple non envoyé', 'Connexion impossible. Vérifiez votre réseau, puis réessayez.')
    }
    setSampleBusy(false)
  }

  // ─── Render ──────────────────────────────────────────────────────────────

  const headline = view ? screenHeadline(view) : null
  const featuredKey = draft ? featuredLine(draft.entries, currentDraft?.featured ?? null) : null
  const noteCount = draft ? noteLength(draft.note) : 0

  const testButton = (
    <button
      ref={testButtonRef}
      type="button"
      className={styles.button}
      aria-expanded={testing}
      aria-controls="email-test-panel"
      onClick={() => { if (!testBusy) setTesting((open) => !open) }}
    >
      M&apos;envoyer un courriel d&apos;essai
    </button>
  )

  const sampleButton = (
    <button
      type="button"
      className={styles.button}
      onClick={() => void handleSendSample()}
      disabled={sampleBusy}
      aria-busy={sampleBusy || undefined}
    >
      {sampleBusy ? 'Envoi de l’exemple…' : 'M\'envoyer un exemple de demande arrivée'}
    </button>
  )

  const testSection = testing && (
    <section
      id="email-test-panel"
      ref={testPanel.ref}
      className={styles.panel}
      aria-label="Courriel d'essai"
      onKeyDown={testPanel.onKeyDown}
    >
      <TestEmailForm kind="layout" onCancel={closeTest} onBusyChange={setTestBusy} />
    </section>
  )

  if (digest.status !== 'ready' || !view || !draft || !edition) {
    const message = digest.status === 'missing'
      ? SETUP_MISSING_MESSAGE
      : digest.status === 'failed'
        ? 'Le résumé est indisponible pour le moment.'
        : 'Lecture du résumé…'
    return (
      <div className={styles.screen}>
        <h1 className={styles.visuallyHidden}>Courriel</h1>
        <div className={styles.top}>
          <p className={styles.headline}>
            <span className={digest.status === 'missing' ? styles.headlineStrong : styles.headlineSoft}>{message}</span>
          </p>
          <div className={styles.topActions}>
            {digest.status === 'failed' && (
              <button type="button" className={styles.button} onClick={() => void digest.reload()}>Réessayer</button>
            )}
            {testButton}
            {sampleButton}
          </div>
        </div>
        {testSection}
      </div>
    )
  }

  return (
    <div className={styles.screen}>
      <h1 className={styles.visuallyHidden}>Courriel</h1>
      <div className={styles.top}>
        <p className={styles.headline} id="email-headline">
          <span className={styles.headlineStrong}>{headline?.strong}</span>
          {headline?.soft && <> <span className={styles.headlineSoft}>{headline.soft}</span></>}
        </p>
        <div className={styles.topActions}>{testButton}{sampleButton}</div>
      </div>
      {testSection}

      <div className={styles.layout}>
        <div className={styles.editor}>
          {/* Nouveautés */}
          <section aria-labelledby="email-entries-heading" className={styles.section}>
            <h2 id="email-entries-heading" className={styles.sectionTitle} tabIndex={-1}>
              Nouveautés <span className={styles.count}>{draft.entries.length}</span>
            </h2>
            <p id="email-entries-help" className={styles.note}>{POSTPONE_HELP}</p>
            {draft.entries.length === 0 ? (
              <p className={styles.placeholder}>Aucun titre à annoncer pour le moment.</p>
            ) : (
              <ol className={styles.entries} aria-label="Nouveautés du résumé, dans l'ordre">
                {draft.entries.map((entry, index) => (
                  <li key={entry.key} className={styles.entry}>
                    <Poster url={entry.posterUrl} />
                    <div className={styles.entryBody}>
                      <div className={styles.entryText}>
                        <EntryTitle title={entry.title} year={entry.year} />
                        {entry.detail && <span className={styles.entryDetail}>{entry.detail}</span>}
                        {entry.pick && <span className={styles.entryDetail}>Ajouté par vous</span>}
                        {entry.carried && <span className={styles.entryDetail}>{CARRIED_LABEL}</span>}
                        {entry.key === featuredKey && (
                          <span className={styles.entryFeatured}>{featuredLabel(currentDraft?.featured === entry.key)}</span>
                        )}
                      </div>
                      <div className={styles.entryActions}>
                        {entry.wide && (
                          <button
                            type="button"
                            className={`${styles.textButton} ${entry.key === featuredKey ? styles.textButtonOn : ''}`}
                            aria-pressed={entry.key === featuredKey}
                            aria-label={entry.key === featuredKey && currentDraft?.featured === entry.key
                              ? `Rendre à LEON le choix du film de la semaine (actuellement ${entry.title})`
                              : `Mettre ${entry.title} en film de la semaine`}
                            disabled={frozen || (entry.key === featuredKey && currentDraft?.featured !== entry.key)}
                            onClick={() => toggleFeatured(entry, currentDraft?.featured === entry.key)}
                          >
                            Film de la semaine
                          </button>
                        )}
                        <button
                          type="button"
                          id={entryButtonId(entry.key, 'up')}
                          className={styles.textButton}
                          aria-label={`Monter ${entry.title}`}
                          disabled={frozen || index === 0}
                          onClick={() => moveEntry(index, -1)}
                        >
                          Monter
                        </button>
                        <button
                          type="button"
                          id={entryButtonId(entry.key, 'down')}
                          className={styles.textButton}
                          aria-label={`Descendre ${entry.title}`}
                          disabled={frozen || index === draft.entries.length - 1}
                          onClick={() => moveEntry(index, 1)}
                        >
                          Descendre
                        </button>
                        {!entry.pick && (
                          <button
                            type="button"
                            className={styles.textButton}
                            aria-label={`Reporter ${entry.title} à vendredi prochain`}
                            aria-describedby="email-entries-help"
                            title={POSTPONE_TOOLTIP}
                            disabled={frozen}
                            onClick={() => postponeEntry(entry)}
                          >
                            Reporter
                          </button>
                        )}
                        <button
                          type="button"
                          className={styles.textButton}
                          aria-label={`Retirer ${entry.title}`}
                          aria-describedby="email-entries-help"
                          title={REMOVE_TOOLTIP}
                          disabled={frozen}
                          onClick={() => removeEntry(entry)}
                        >
                          Retirer
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}

            {draft.postponed.length > 0 && (
              <div className={styles.removed} aria-label="Titres reportés à vendredi prochain" role="group">
                <p className={styles.note}>Reportés à vendredi prochain, où ils passeront en tête des nouveautés :</p>
                <ul className={styles.removedList}>
                  {draft.postponed.map((entry) => (
                    <li key={entry.key} className={styles.removedItem}>
                      <span>{entry.title}</span>
                      <button
                        type="button"
                        className={styles.textButton}
                        aria-label={`Annuler le report de ${entry.title}`}
                        disabled={frozen}
                        onClick={() => cancelPostpone(entry)}
                      >
                        Annuler le report
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {draft.removed.length > 0 && (
              <div className={styles.removed} aria-label="Titres retirés, pas encore enregistrés" role="group">
                <p className={styles.note}>Retirés (une fois enregistré, ils ne seront plus proposés) :</p>
                <ul className={styles.removedList}>
                  {draft.removed.map((entry) => (
                    <li key={entry.key} className={styles.removedItem}>
                      <span>{entry.title}</span>
                      <button type="button" className={styles.textButton} aria-label={`Remettre ${entry.title}`} onClick={() => restoreEntry(entry)}>
                        Remettre
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {edition.removedCount > 0 && <p className={styles.note}>{removedLabel(edition.removedCount)}</p>}

            {!frozen && (
              searchTarget?.kind === 'entry' ? (
                <TitleSearch
                  label="Ajouter un titre du catalogue"
                  search={digest.search}
                  onChoose={chooseFromSearch}
                  onClose={() => setSearchTarget(null)}
                />
              ) : (
                <button type="button" className={styles.button} onClick={() => setSearchTarget({ kind: 'entry' })}>
                  Ajouter un titre
                </button>
              )
            )}
          </section>

          {/* À découvrir */}
          <section aria-labelledby="email-discoveries-heading" className={styles.section}>
            <h2 id="email-discoveries-heading" className={styles.sectionTitle}>À découvrir</h2>
            <ul className={styles.entries} aria-label="Titres à découvrir">
              {draft.discoveries.map((discovery, slot) => (
                <li key={`${slot}-${discovery.kind}-${discovery.id}`} className={styles.entry}>
                  <Poster url={discovery.posterUrl} />
                  <div className={styles.entryBody}>
                    <div className={styles.entryText}>
                      <EntryTitle title={discovery.title} year={discovery.year} />
                      {discovery.kind === 'series' && <span className={styles.entryDetail}>Série</span>}
                    </div>
                    <div className={styles.entryActions}>
                      <button
                        type="button"
                        className={styles.textButton}
                        aria-label={`Autre tirage à la place de ${discovery.title}`}
                        disabled={frozen}
                        onClick={() => redraw(slot)}
                      >
                        Autre tirage
                      </button>
                      <button
                        type="button"
                        className={styles.textButton}
                        aria-label={`Choisir un titre à la place de ${discovery.title}`}
                        disabled={frozen}
                        onClick={() => setSearchTarget({ kind: 'discovery', slot })}
                      >
                        Choisir
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            {draft.discoveries.length === 0 && <p className={styles.placeholder}>Aucun titre bien noté à proposer.</p>}
            {searchTarget?.kind === 'discovery' && (
              <TitleSearch
                label={`Choisir un titre à découvrir à la place de ${draft.discoveries[searchTarget.slot]?.title ?? 'ce titre'}`}
                search={digest.search}
                onChoose={chooseFromSearch}
                onClose={() => setSearchTarget(null)}
              />
            )}
          </section>

          {/* A word */}
          <section aria-labelledby="email-note-heading" className={styles.section}>
            <h2 id="email-note-heading" className={styles.sectionTitle}>Petit mot</h2>
            <label htmlFor="email-note" className={styles.note}>
              Affiché sous le film de la semaine, sous « Le mot de Lionel ». Texte simple, {NOTE_MAX_LENGTH} caractères au plus.
            </label>
            <textarea
              id="email-note"
              className={styles.textarea}
              value={draft.note}
              maxLength={NOTE_MAX_LENGTH}
              rows={4}
              disabled={frozen}
              aria-describedby="email-note-count"
              onChange={(event) => update((state) => ({ ...state, note: event.target.value }))}
            />
            <p id="email-note-count" className={styles.note}>{noteCount} / {NOTE_MAX_LENGTH}</p>
          </section>

          {/* Actions */}
          <div className={styles.actions}>
            <button
              type="button"
              className={`${styles.button} ${styles.buttonFilled}`}
              disabled={busy || frozen || !dirty}
              onClick={() => void handleSave()}
            >
              Enregistrer
            </button>
            <button type="button" className={styles.button} disabled={busy} onClick={() => void handleSendPreview()}>
              M&apos;envoyer cet aperçu
            </button>
            <button type="button" className={styles.button} disabled={busy || frozen} onClick={() => void handleSuspend()}>
              {edition.status === 'suspended' ? 'Reprendre' : 'Suspendre cette semaine'}
            </button>
            <button
              type="button"
              className={styles.button}
              disabled={busy || frozen || (!edition.adjusted && !dirty) || confirmingReset}
              aria-expanded={confirmingReset}
              onClick={() => setConfirmingReset(true)}
            >
              Revenir à la proposition de LEON
            </button>
          </div>
          {dirty && <p className={styles.note} role="status">Modifications non enregistrées.</p>}

          {confirmingReset && (
            <div
              className={styles.confirm}
              role="group"
              aria-label="Revenir à la proposition de LEON"
              onKeyDown={(event) => { if (event.key === 'Escape' && !busy) setConfirmingReset(false) }}
            >
              <p className={styles.confirmText}>
                Revenir à la proposition de LEON ? Vos choix de cette semaine (ordre, titres ajoutés, retirés ou reportés, film de la semaine, À découvrir, petit mot) seront perdus.
              </p>
              <div className={styles.actions}>
                <button type="button" className={styles.button} disabled={busy} onClick={() => void handleReset()}>
                  Revenir à la proposition
                </button>
                <button type="button" ref={resetCancelRef} className={styles.button} disabled={busy} onClick={() => setConfirmingReset(false)}>
                  Annuler
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Preview */}
        <section aria-labelledby="email-preview-heading" className={styles.previewColumn}>
          <h2 id="email-preview-heading" className={styles.sectionTitle}>Aperçu</h2>
          {preview === null && <p className={styles.placeholder}>Préparation de l&apos;aperçu…</p>}
          {preview?.kind === 'empty' && (
            <p className={styles.placeholder}>Aucun titre à annoncer : aucun courriel ne partirait.</p>
          )}
          {preview?.kind === 'failed' && <p className={styles.placeholder}>{preview.message}</p>}
          {preview?.kind === 'email' && (
            <>
              <p className={styles.subject}><span className={styles.subjectLabel}>Objet :</span> {preview.subject}</p>
              <p id="email-preview-scroll" className={styles.note}>Le courriel défile dans le cadre, jusqu&apos;à sa signature.</p>
              {/* An empty sandbox: no script, no form, no navigation out of the frame */}
              <iframe
                className={styles.previewFrame}
                title="Aperçu du courriel"
                aria-describedby="email-preview-scroll"
                sandbox=""
                srcDoc={withVisibleScrollbar(preview.html)}
              />
            </>
          )}
        </section>
      </div>

      {/* History */}
      <section aria-labelledby="email-history-heading" className={styles.section}>
        <h2 id="email-history-heading" className={styles.sectionTitle}>Éditions passées</h2>
        {view.history.length === 0 ? (
          <p className={styles.placeholder}>Aucun résumé n&apos;est encore parti.</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Vendredi</th>
                <th scope="col">État</th>
                <th scope="col">Titres</th>
                <th scope="col">Personnes</th>
              </tr>
            </thead>
            <tbody>
              {view.history.map((item) => (
                <tr key={item.sendAt}>
                  <th scope="row">{frenchDate(item.sendAt)}</th>
                  <td>{statusLabel(item.status)}</td>
                  <td>{titlesLabel(item.titles)}</td>
                  <td>{deliveryLabel(item)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className={styles.footer}>{EMAIL_FOOTER}</p>
      </section>
    </div>
  )
}

function entryButtonId(key: string, direction: 'up' | 'down'): string {
  return `email-entry-${key.replace(':', '-')}-${direction}`
}

/** A title on two lines at most; the whole title stays in the tooltip and for screen readers. */
function EntryTitle({ title, year }: { title: string; year: number | null }) {
  const full = `${title}${yearSuffix(year)}`
  return <span className={styles.entryTitle} title={full}>{full}</span>
}

function Poster({ url }: { url: string | null }) {
  return url
    // eslint-disable-next-line @next/next/no-img-element
    ? <img className={styles.poster} src={url} alt="" width={46} height={69} loading="lazy" />
    : <span className={styles.poster} aria-hidden="true" />
}

interface TitleSearchProps {
  label: string
  search: (query: string) => Promise<CatalogueTitleView[] | null>
  /** Returns a problem to show, or null when the title was taken */
  onChoose: (title: CatalogueTitleView) => string | null
  onClose: () => void
}

/** A search in the catalogue, its results as buttons. Escape closes it. */
function TitleSearch({ label, search, onChoose, onClose }: TitleSearchProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<CatalogueTitleView[] | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { inputRef.current?.focus() }, [])

  useEffect(() => {
    const words = query.trim()
    if (words.length < 2) {
      setResults(null)
      return
    }
    let cancelled = false
    const timer = setTimeout(async () => {
      const found = await search(words)
      if (cancelled) return
      setResults(found ?? [])
      setMessage(found === null ? 'La recherche est indisponible pour le moment.' : null)
    }, SEARCH_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, search])

  return (
    <div
      className={styles.search}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}
    >
      <label htmlFor="email-search" className={styles.note}>{label}</label>
      <div className={styles.searchLine}>
        <input
          ref={inputRef}
          id="email-search"
          type="search"
          className={styles.input}
          value={query}
          placeholder="Titre d'un film ou d'une série"
          autoComplete="off"
          onChange={(event) => { setQuery(event.target.value); setMessage(null) }}
        />
        <button type="button" className={styles.button} onClick={onClose}>Fermer</button>
      </div>
      {message && <p className={styles.note} role="alert">{message}</p>}
      {results && results.length === 0 && !message && <p className={styles.note}>Aucun titre trouvé.</p>}
      {results && results.length > 0 && (
        <ul className={styles.results} aria-label="Résultats">
          {results.map((title) => (
            <li key={`${title.kind}-${title.id}`}>
              <button
                type="button"
                className={styles.result}
                onClick={() => setMessage(onChoose(title))}
              >
                <Poster url={title.posterUrl} />
                <span className={styles.resultText}>
                  <EntryTitle title={title.title} year={title.year} />
                  <span className={styles.entryDetail}>{title.kind === 'series' ? 'Série' : 'Film'}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
