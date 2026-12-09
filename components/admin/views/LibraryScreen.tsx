'use client'

/**
 * Admin Médiathèque list (ADMIN-4A): a title-sentence with the catalogue
 * figures, "Scanner les dossiers" and "Ajouter", the Films / Séries
 * selector, the search field, and the list by slices of 50 with, on each
 * line, "Fiche", "Affiche" and "Supprimer". Same look as the dashboard
 * (OverviewView) and the Transcodage screen, on the tokens of the admin shell.
 *
 * Reads: the list from GET /api/admin/library-search in list mode
 * (useLibraryList); the catalogue figures from GET /api/admin/overview,
 * received from the admin page (one source, shared with the dashboard).
 *
 * Actions, all on the existing routes and windows, unchanged:
 * - "Fiche": MediaDetailModal with useMediaEdit (PATCH /api/admin/update-media-info);
 * - "Affiche": PosterEditModal (GET /api/admin/search-tmdb, then the same PATCH);
 * - "Supprimer": preview by GET /api/admin/delete-media, then DELETE on the
 *   same route, confirmed inside the page (no browser dialog);
 * - "Scanner les dossiers": POST /api/scan and POST /api/scan-series, the
 *   two scans of the former Scanner sub-tab;
 * - "Ajouter" (TÉLÉVERSEMENT-2): a panel of the page with two ways, "Envoyer
 *   depuis cet appareil" (UploadSection, the queue being held by the admin
 *   page) and "Rattacher un fichier déjà sur le NAS" (the existing
 *   ImportSection, unchanged). The indicator of the shell opens it on the
 *   first way (takePanelRequest of UploadProvider).
 *
 * Between the title-sentence and the list, the "Demandes" section (ADMIN-4B,
 * LibraryRequests): the pending film requests and their actions, on the
 * existing /api/media-requests routes.
 *
 * ADMIN-4C, the former sub-tabs taken over (the Médiathèque has none left):
 * - Affiches: "Sans affiche (N)" next to Films / Séries keeps the rows
 *   without a poster (rule of the former screen, lib/admin-library.ts);
 *   "Affiche" on a line sets it, and the line then leaves that list;
 * - Génériques: the "Générique" section of a series' detail window
 *   (SeriesCredits, /api/admin/credits-settings); a line under the list
 *   says where it went;
 * - Scanner: "Scanner les dossiers" above; "Retirer les films disparus"
 *   (/api/admin/cleanup-missing) in the "Rarement utile" line at the bottom,
 *   after a preview by the route's simulation (GET) and a confirmation
 *   inside the page; the removal sends the ids of the preview, and a
 *   refusal of the route (folder unreadable, too many films missing) is
 *   shown instead of the question (ADMIN-6D);
 * - Demandes: the section above (ADMIN-4B).
 */

import { useEffect, useRef, useState } from 'react'
import { useAdminToast } from '@/components/admin/Toast/Toast'
import { ImportSection } from '@/components/admin/components/ImportSection'
import { UploadSection } from '@/components/admin/uploads/UploadSection'
import { useUploads } from '@/components/admin/uploads/UploadProvider'
import { LibraryRequests } from '@/components/admin/views/LibraryRequests'
import { MediaDetailModal } from '@/components/admin/components/MediaDetailModal'
import { PosterEditModal } from '@/components/admin/components/PosterEditModal'
import { useAdminDialog } from '@/components/admin/hooks/useAdminDialog'
import { SeriesCredits } from '@/components/admin/components/SeriesCredits'
import { useLibraryList } from '@/components/admin/hooks/useLibraryList'
import { useMediaEdit } from '@/components/admin/hooks/useMediaEdit'
import { useSeriesScanProgress } from '@/components/admin/hooks/useSeriesScanProgress'
import type { MediaItem, TMDBResult } from '@/types/admin'
import type { CatalogReading } from '@/lib/admin-overview'
import {
  CREDITS_HINT,
  LIBRARY_TITLE,
  MISSING_FILES_ACTION,
  MISSING_FILES_LOOKING,
  MISSING_FILES_UNAVAILABLE,
  catalogSentence,
  deleteConsequences,
  deleteQuestion,
  emptySentence,
  hasMore,
  missingFilesConfirmLabel,
  missingFilesCount,
  missingFilesDetail,
  missingFilesIds,
  missingFilesOutcome,
  missingFilesQuestion,
  missingFilesRefusal,
  missingPostersLabel,
  scanProgressSentence,
  scanSentence,
  shownSentence,
  sourceFilesLabel,
  stateLabel,
  type DeletePreviewReading,
  type LibraryKind,
  type LibraryRow,
  type MissingFilesAnswer,
  type ScanOutcome,
} from '@/lib/admin-library'
import styles from './LibraryScreen.module.css'
import { sessionFetch } from '@/lib/session-client'

export const DELETE_MEDIA_URL = '/api/admin/delete-media'
export const MEDIA_INFO_URL = '/api/admin/update-media-info'
export const TMDB_SEARCH_URL = '/api/admin/search-tmdb'
export const SCAN_FILMS_URL = '/api/scan'
export const SCAN_SERIES_URL = '/api/scan-series?background=true'
/** GET simulates (nothing removed), POST removes the films whose file disappeared */
export const MISSING_FILES_URL = '/api/admin/cleanup-missing'

interface LibraryScreenProps {
  /** Catalogue figures of GET /api/admin/overview (null while unknown) */
  catalog: CatalogReading | null
  /** Asks for a new reading of those figures, after the catalogue changed */
  onCatalogChange?: () => void
  /** Asks for a new reading of the dashboard figures, after a film request changed status */
  onRequestsChange?: () => void
}

interface PendingDelete {
  row: LibraryRow
  /** null while the preview loads */
  preview: DeletePreviewReading | null
  previewFailed: boolean
  deleteSource: boolean
  busy: boolean
}

interface MissingFilesCleanup {
  /** Simulation of the route, null while it runs */
  preview: MissingFilesAnswer | null
  previewFailed: boolean
  /** The route refused to look (folder unreadable or empty, too many films missing) */
  refusal: string | null
  busy: boolean
}

interface PosterEdit {
  row: LibraryRow
  query: string
  suggestions: TMDBResult[]
  searching: boolean
  saving: boolean
}

/** The two ways of the "Ajouter" panel */
type AddWay = 'device' | 'nas'

const ADD_WAYS: Array<{ way: AddWay; label: string }> = [
  { way: 'device', label: 'Envoyer depuis cet appareil' },
  { way: 'nas', label: 'Rattacher un fichier déjà sur le NAS' },
]

const KINDS: Array<{ kind: LibraryKind; label: string }> = [
  { kind: 'movie', label: 'Films' },
  { kind: 'series', label: 'Séries' },
]

function mediaQuery(row: Pick<LibraryRow, 'id' | 'type'>): string {
  return new URLSearchParams({ id: row.id, type: row.type }).toString()
}

export function LibraryScreen({ catalog, onCatalogChange, onRequestsChange }: LibraryScreenProps) {
  const { addToast } = useAdminToast()
  const list = useLibraryList()
  const [now] = useState(() => Date.now())

  const [adding, setAdding] = useState(false)
  const [addWay, setAddWay] = useState<AddWay>('device')
  const [importBusy, setImportBusy] = useState(false)
  const uploads = useUploads()
  const [scanning, setScanning] = useState(false)
  const [scanResult, setScanResult] = useState<string | null>(null)
  const { seriesScanProgress, startPolling, stopPolling } = useSeriesScanProgress()

  const [selectedMedia, setSelectedMedia] = useState<MediaItem | null>(null)
  const [detailPreview, setDetailPreview] = useState<DeletePreviewReading | null>(null)
  const [detailDeleteSource, setDetailDeleteSource] = useState(false)
  const edit = useMediaEdit({ selectedMedia, setSelectedMedia, setResults: list.setResults })

  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null)
  const [poster, setPoster] = useState<PosterEdit | null>(null)
  const [cleanup, setCleanup] = useState<MissingFilesCleanup | null>(null)
  const [cleanupNote, setCleanupNote] = useState<string | null>(null)

  const cancelRef = useRef<HTMLButtonElement>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const addTitleRef = useRef<HTMLHeadingElement>(null)
  const cleanupTriggerRef = useRef<HTMLButtonElement>(null)
  const cleanupCancelRef = useRef<HTMLButtonElement>(null)
  const cleanupReturnFocus = useRef(false)
  const returnFocusTo = useRef<string | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      stopPolling()
    }
  }, [stopPolling])

  // The confirmation takes the focus, on the button that changes nothing
  const confirmingId = pendingDelete?.row.id
  useEffect(() => {
    if (confirmingId) {
      cancelRef.current?.focus()
    } else if (returnFocusTo.current) {
      // Cancelled: back to the "Supprimer" of the line, enabled again by now
      document.getElementById(returnFocusTo.current)?.focus()
      returnFocusTo.current = null
    }
  }, [confirmingId])

  // The confirmation of the clean-up takes the focus; cancelled, back to its button
  const cleanupOpen = cleanup !== null
  useEffect(() => {
    if (cleanupOpen) {
      cleanupCancelRef.current?.focus()
    } else if (cleanupReturnFocus.current) {
      cleanupTriggerRef.current?.focus()
      cleanupReturnFocus.current = false
    }
  }, [cleanupOpen])

  // The indicator of the shell asks for the panel of the uploads: opened on that way
  const panelRequest = uploads?.panelRequest ?? 0
  const takePanelRequest = uploads?.takePanelRequest
  useEffect(() => {
    if (!takePanelRequest?.()) return
    setAddWay('device')
    setAdding(true)
  }, [panelRequest, takePanelRequest])

  // Escape closes the "Ajouter" panel (not while importing) and cancels a confirmation (ADMIN-6D).
  // The uploads go on when it is closed: they are held by the admin page.
  const addPanel = useAdminDialog<HTMLElement>({
    open: adding,
    onClose: closeAddPanel,
    busy: importBusy,
    trapFocus: false,
    initialFocus: addTitleRef,
    returnFocus: addButtonRef,
  })
  const deleteKeys = useAdminDialog<HTMLDivElement>({
    open: pendingDelete !== null,
    onClose: cancelDelete,
    busy: pendingDelete?.busy ?? false,
    trapFocus: false,
    manageFocus: false,
  })
  const cleanupKeys = useAdminDialog<HTMLDivElement>({
    open: cleanup !== null,
    onClose: cancelCleanup,
    busy: cleanup?.busy ?? false,
    trapFocus: false,
    manageFocus: false,
  })

  const rowsMatchSelection = list.kind === list.selectedKind && list.missingOnly === list.selectedMissingOnly
  const rows = rowsMatchSelection ? list.rows : []
  const kindLabel = list.selectedKind === 'movie' ? 'films' : 'séries'
  // The count answers the kind of the rows shown; unknown while the other kind loads
  const missingPosters = list.kind === list.selectedKind ? list.missingPosters : null

  // ─── Scan ─────────────────────────────────────────────────────────────────

  async function scanFilms(): Promise<ScanOutcome['films']> {
    try {
      const response = await sessionFetch(SCAN_FILMS_URL, { method: 'POST', credentials: 'include' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data = (await response.json()) as { stats?: { new?: number } }
      return { added: data.stats?.new ?? 0 }
    } catch (error) {
      console.warn('[ADMIN] Film scan failed:', error)
      return null
    }
  }

  async function scanSeries(): Promise<ScanOutcome['series']> {
    try {
      const response = await sessionFetch(SCAN_SERIES_URL, { method: 'POST', credentials: 'include' })
      const data = (await response.json()) as { success?: boolean; error?: string }
      if (!response.ok || !data.success) throw new Error(data.error || `HTTP ${response.status}`)
      return await new Promise((resolve) => {
        startPolling({
          onScanEnd: () => {},
          onComplete: (result, error) => {
            if (error || !result) {
              console.warn('[ADMIN] Series scan failed:', error)
              resolve(null)
            } else {
              resolve({ addedSeries: result.stats?.newSeries ?? 0, addedEpisodes: result.stats?.newEpisodes ?? 0 })
            }
          },
        })
      })
    } catch (error) {
      console.warn('[ADMIN] Series scan failed:', error)
      return null
    }
  }

  async function handleScan() {
    setScanning(true)
    setScanResult(null)
    const [films, series] = await Promise.all([scanFilms(), scanSeries()])
    if (!mounted.current) return
    setScanning(false)
    setScanResult(scanSentence({ films, series }))
    onCatalogChange?.()
    await list.reload()
  }

  function closeAddPanel() {
    setAdding(false)
    setImportBusy(false)
  }

  function handleImported() {
    onCatalogChange?.()
    void list.reload()
  }

  // ─── Fiche ────────────────────────────────────────────────────────────────

  function closeDetail() {
    setSelectedMedia(null)
    setDetailPreview(null)
    setDetailDeleteSource(false)
    edit.setModalMode('view')
  }

  async function openDetail(row: LibraryRow) {
    setSelectedMedia(row)
    setDetailPreview(null)
    setDetailDeleteSource(false)
    edit.setModalMode('view')

    try {
      const [previewResponse, infoResponse] = await Promise.all([
        sessionFetch(`${DELETE_MEDIA_URL}?${mediaQuery(row)}`),
        sessionFetch(`${MEDIA_INFO_URL}?${mediaQuery(row)}`),
      ])
      const previewData = await previewResponse.json()
      const infoData = await infoResponse.json()

      if (previewData.success) setDetailPreview(previewData.preview)

      if (infoData.success && infoData.media) {
        setSelectedMedia((previous) => previous && previous.id === row.id ? {
          ...previous,
          tmdb_id: infoData.media.tmdb_id,
          overview: infoData.media.overview,
          backdrop_url: infoData.media.backdrop_url,
          trailer_url: infoData.media.trailer_url,
        } : previous)
        edit.initEditFields(infoData.media)
      }
    } catch (error) {
      console.error('[LIBRARY] Erreur chargement infos:', error)
    }
  }

  /** "Supprimer" of the detail window: the window closes, the page asks */
  function deleteFromDetail() {
    const row = list.rows.find((candidate) => candidate.id === selectedMedia?.id)
    if (!row) return
    const preview = detailPreview
    const deleteSource = detailDeleteSource && !!preview?.hasSourceFiles
    closeDetail()
    askDelete(row, preview, deleteSource)
  }

  // ─── Supprimer ────────────────────────────────────────────────────────────

  function askDelete(row: LibraryRow, knownPreview: DeletePreviewReading | null = null, deleteSource = false) {
    setPendingDelete({ row, preview: knownPreview, previewFailed: false, deleteSource, busy: false })
    if (knownPreview) return

    void (async () => {
      let preview: DeletePreviewReading | null = null
      try {
        const response = await sessionFetch(`${DELETE_MEDIA_URL}?${mediaQuery(row)}`)
        const data = await response.json()
        if (data.success && data.preview) preview = data.preview as DeletePreviewReading
      } catch (error) {
        console.warn('[ADMIN] Delete preview unavailable:', error)
      }
      setPendingDelete((previous) => previous && previous.row.id === row.id
        ? { ...previous, preview, previewFailed: preview === null }
        : previous)
    })()
  }

  function cancelDelete() {
    if (pendingDelete) returnFocusTo.current = `library-delete-${pendingDelete.row.id}`
    setPendingDelete(null)
  }

  async function confirmDelete() {
    if (!pendingDelete?.preview || pendingDelete.busy) return
    const { row, deleteSource } = pendingDelete
    setPendingDelete({ ...pendingDelete, busy: true })
    try {
      const params = new URLSearchParams({ id: row.id, type: row.type })
      if (deleteSource) params.set('deleteSource', 'true')
      const response = await sessionFetch(`${DELETE_MEDIA_URL}?${params.toString()}`, { method: 'DELETE' })
      const data = await response.json()
      if (!data.success) throw new Error(data.error || 'Suppression échouée')
      addToast('success', 'Supprimé', data.message)
      list.removeRow(row.id)
      setPendingDelete(null)
      onCatalogChange?.()
    } catch (error) {
      console.error('[LIBRARY] Erreur suppression:', error)
      addToast('error', 'Suppression impossible', error instanceof Error ? error.message : 'Réessayez dans un instant.')
      setPendingDelete((previous) => previous && previous.row.id === row.id ? { ...previous, busy: false } : previous)
    }
  }

  // ─── Affiche ──────────────────────────────────────────────────────────────

  function openPoster(row: LibraryRow) {
    setPoster({ row, query: '', suggestions: [], searching: false, saving: false })
  }

  async function searchPoster() {
    if (!poster) return
    const { row } = poster
    setPoster({ ...poster, searching: true })
    let suggestions: TMDBResult[] | null = null
    try {
      const params = new URLSearchParams({ query: poster.query || row.title, type: row.type === 'movie' ? 'movie' : 'tv' })
      const response = await sessionFetch(`${TMDB_SEARCH_URL}?${params.toString()}`, { credentials: 'include' })
      const data = (await response.json()) as { results?: TMDBResult[] }
      if (data.results) suggestions = data.results.slice(0, 8)
    } catch (error) {
      console.error('[POSTERS] Erreur recherche TMDB:', error)
    }
    setPoster((previous) => previous && previous.row.id === row.id
      ? { ...previous, searching: false, suggestions: suggestions ?? previous.suggestions }
      : previous)
  }

  async function selectPoster(tmdbId: number) {
    if (!poster) return
    const { row } = poster
    setPoster({ ...poster, saving: true })
    try {
      const response = await sessionFetch(MEDIA_INFO_URL, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.id, type: row.type, tmdb_id: tmdbId, refreshFromTmdb: true }),
        credentials: 'include',
      })
      const data = (await response.json().catch(() => ({}))) as { media?: MediaItem; error?: string }
      if (!response.ok) throw new Error(data.error || 'Erreur inconnue')
      const media = data.media
      if (media) list.setResults((previous) => previous.map((item) => item.id === row.id ? { ...item, ...media } : item))
      setPoster(null)
      addToast('success', 'Affiche mise à jour', 'Les métadonnées ont été synchronisées avec TMDB')
    } catch (error) {
      console.error('[POSTERS] Erreur mise à jour:', error)
      addToast('error', 'Erreur de mise à jour', error instanceof Error ? error.message : 'Erreur inconnue')
      setPoster((previous) => previous && previous.row.id === row.id ? { ...previous, saving: false } : previous)
    }
  }

  // ─── Rarement utile: films whose file disappeared ─────────────────────────

  function askCleanup() {
    setCleanupNote(null)
    setCleanup({ preview: null, previewFailed: false, refusal: null, busy: false })
    void (async () => {
      let preview: MissingFilesAnswer | null = null
      let refusal: string | null = null
      try {
        // GET is the route's simulation: it removes nothing
        const response = await sessionFetch(MISSING_FILES_URL, { credentials: 'include', cache: 'no-store' })
        const data = (await response.json()) as MissingFilesAnswer
        refusal = missingFilesRefusal(data)
        // Usable only when it names every film it counts: the removal sends their ids
        if (!refusal && response.ok && missingFilesIds(data) !== null) preview = data
      } catch (error) {
        console.warn('[ADMIN] Missing files preview unavailable:', error)
      }
      if (!mounted.current) return
      setCleanup((previous) => previous && { ...previous, preview, refusal, previewFailed: preview === null && refusal === null })
    })()
  }

  function cancelCleanup() {
    cleanupReturnFocus.current = true
    setCleanup(null)
  }

  async function confirmCleanup() {
    const ids = missingFilesIds(cleanup?.preview ?? null)
    if (!cleanup?.preview || cleanup.busy || !ids || ids.length === 0) return
    setCleanup({ ...cleanup, busy: true })
    let answer: MissingFilesAnswer | null = null
    try {
      // Only the films of the preview: the route removes those still missing, keeps the others
      const response = await sessionFetch(MISSING_FILES_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
        credentials: 'include',
      })
      const data = (await response.json().catch(() => null)) as MissingFilesAnswer | null
      answer = response.ok || missingFilesRefusal(data) ? data : null
    } catch (error) {
      console.error('[ADMIN] Missing files clean-up failed:', error)
    }
    if (!mounted.current) return
    cleanupReturnFocus.current = true
    setCleanup(null)
    setCleanupNote(missingFilesOutcome(answer))
    if ((answer?.result?.deleted ?? 0) > 0) {
      onCatalogChange?.()
      void list.reload()
    }
  }

  // ─── Render ───────────────────────────────────────────────────────────────

  const scanText = scanning ? scanProgressSentence(seriesScanProgress) : scanResult
  const firstLoad = list.status === 'loading' && rows.length === 0
  const switching = !rowsMatchSelection && list.status !== 'failed'

  const cleanupMissing = cleanup?.preview ? missingFilesCount(cleanup.preview) ?? 0 : 0

  return (
    <div className={styles.screen}>
      <h1 className={styles.visuallyHidden}>Médiathèque</h1>
      <div className={styles.top}>
        <p className={styles.headline}>
          <span className={styles.headlineStrong}>{LIBRARY_TITLE}</span>{' '}
          <span className={styles.headlineSoft}>
            {catalog ? catalogSentence(catalog) : 'Chiffres indisponibles pour le moment.'}
          </span>
        </p>
        <div className={styles.topActions}>
          <button type="button" className={styles.button} onClick={() => void handleScan()} disabled={scanning}>
            Scanner les dossiers
          </button>
          <button
            ref={addButtonRef}
            type="button"
            className={`${styles.button} ${styles.buttonFilled}`}
            aria-expanded={adding}
            aria-controls="library-add-panel"
            onClick={() => (adding ? closeAddPanel() : setAdding(true))}
          >
            Ajouter
          </button>
        </div>
      </div>

      {scanText && <p className={styles.note} role="status">{scanText}</p>}

      {adding && (
        <section
          id="library-add-panel"
          ref={addPanel.ref}
          className={styles.panel}
          aria-labelledby="library-add-title"
          onKeyDown={addPanel.onKeyDown}
        >
          <div className={styles.panelHead}>
            <h2 id="library-add-title" ref={addTitleRef} className={styles.panelTitle}>Ajouter</h2>
            <button type="button" className={styles.textButton} onClick={closeAddPanel}>Fermer</button>
          </div>
          <div className={styles.ways} role="group" aria-label="Comment ajouter">
            {ADD_WAYS.map(({ way, label }) => (
              <button
                key={way}
                type="button"
                className={styles.kind}
                aria-pressed={addWay === way}
                disabled={importBusy && way !== addWay}
                onClick={() => setAddWay(way)}
              >
                {label}
              </button>
            ))}
          </div>
          {addWay === 'device'
            ? <UploadSection />
            : <ImportSection defaultOpen onImported={handleImported} onBusyChange={setImportBusy} />}
        </section>
      )}

      <LibraryRequests onRequestsChange={onRequestsChange} />

      <div className={styles.filters}>
        <div className={styles.kindsRow}>
          <div className={styles.kinds} role="group" aria-label="Films ou séries">
            {KINDS.map(({ kind, label }) => (
              <button
                key={kind}
                type="button"
                className={styles.kind}
                aria-pressed={list.selectedKind === kind}
                onClick={() => {
                  setPendingDelete(null)
                  list.setKind(kind)
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={styles.missing}
            aria-pressed={list.selectedMissingOnly}
            onClick={() => {
              setPendingDelete(null)
              list.setMissingOnly(!list.selectedMissingOnly)
            }}
          >
            {missingPostersLabel(missingPosters)}
          </button>
        </div>
        <label className={styles.searchField}>
          <span className={styles.searchLabel}>Rechercher</span>
          <input
            type="search"
            className={styles.search}
            value={list.typed}
            onChange={(event) => list.setTyped(event.target.value)}
            placeholder="un titre, une personne"
            autoComplete="off"
          />
        </label>
      </div>

      <section aria-label={`Liste des ${kindLabel}`}>
        {rows.length > 0 && (
          <table className={styles.table} role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Titre</th>
                <th scope="col" role="columnheader" className={styles.year}>Année</th>
                <th scope="col" role="columnheader" className={styles.state}>État</th>
                <th scope="col" role="columnheader" className={styles.actionsCell}>
                  <span className={styles.visuallyHidden}>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {rows.map((row) => {
                const confirming = pendingDelete?.row.id === row.id ? pendingDelete : null
                return [
                  <tr key={row.id} role="row">
                    <th scope="row" role="rowheader" className={styles.title}>{row.title}</th>
                    <td role="cell" className={styles.year}>{row.year ?? '—'}</td>
                    <td role="cell" className={styles.state}>{stateLabel(row, now)}</td>
                    <td role="cell" className={styles.actionsCell}>
                      <div className={styles.rowActions}>
                        <button type="button" className={styles.textButton} onClick={() => void openDetail(row)}>
                          Fiche
                        </button>
                        <button type="button" className={styles.textButton} onClick={() => openPoster(row)}>
                          Affiche
                        </button>
                        <button
                          type="button"
                          id={`library-delete-${row.id}`}
                          className={styles.textButton}
                          aria-expanded={confirming !== null}
                          onClick={() => askDelete(row)}
                          disabled={confirming !== null}
                        >
                          Supprimer
                        </button>
                      </div>
                    </td>
                  </tr>,
                  confirming && (
                    <tr key={`${row.id}-confirm`} role="row" className={styles.confirmRow}>
                      <td role="cell" colSpan={4} className={styles.confirmCell}>
                        <div role="group" aria-label={`Confirmer la suppression de ${row.title}`} onKeyDown={deleteKeys.onKeyDown}>
                          <p className={styles.confirmText}>{deleteQuestion(row)}</p>
                          <p className={styles.confirmDetail} role="status">
                            {confirming.preview
                              ? deleteConsequences(row.type, confirming.preview)
                              : confirming.previewFailed
                                ? "L'aperçu de la suppression est indisponible : rien ne sera supprimé. Réessayez dans un instant."
                                : "Lecture de ce qui sera supprimé…"}
                          </p>
                          {confirming.preview?.hasSourceFiles && (
                            <label className={styles.check}>
                              <input
                                type="checkbox"
                                checked={confirming.deleteSource}
                                disabled={confirming.busy}
                                onChange={(event) => setPendingDelete({ ...confirming, deleteSource: event.target.checked })}
                              />
                              {sourceFilesLabel(confirming.preview)}
                            </label>
                          )}
                          <div className={styles.confirmActions}>
                            <button
                              type="button"
                              className={styles.button}
                              onClick={() => void confirmDelete()}
                              disabled={!confirming.preview || confirming.busy}
                            >
                              {confirming.deleteSource ? "Supprimer, fichiers d'origine compris" : 'Supprimer'}
                            </button>
                            <button
                              type="button"
                              ref={cancelRef}
                              className={styles.button}
                              onClick={cancelDelete}
                              disabled={confirming.busy}
                            >
                              Annuler
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ),
                ]
              })}
            </tbody>
          </table>
        )}

        {(firstLoad || switching) && <p className={styles.placeholder} role="status">Chargement de la liste…</p>}
        {list.status === 'failed' && rows.length === 0 && (
          <p className={styles.placeholder} role="status">La liste est indisponible pour le moment.</p>
        )}
        {list.status === 'ready' && rowsMatchSelection && rows.length === 0 && (
          <p className={styles.placeholder}>{emptySentence(list.kind, list.query, list.missingOnly)}</p>
        )}

        {rows.length > 0 && (
          <div className={styles.listFooter}>
            {hasMore(rows.length, list.total) && (
              <button
                type="button"
                className={styles.textButton}
                onClick={() => void list.loadMore()}
                disabled={list.loadingMore}
              >
                Afficher plus
              </button>
            )}
            <p className={styles.footerText}>
              {shownSentence(list.kind, rows.length, list.total, list.missingOnly)}
              {list.status === 'failed' && ' Dernière lecture impossible.'}
              {list.query && !list.peopleSearched && ' La recherche par personne est indisponible, seuls les titres sont cherchés.'}
            </p>
          </div>
        )}

        <p className={styles.hint}>{CREDITS_HINT}</p>
      </section>

      <section className={styles.rarely} aria-labelledby="library-rarely">
        <h2 id="library-rarely" className={styles.rarelyLabel}>Rarement utile</h2>
        <button
          ref={cleanupTriggerRef}
          type="button"
          className={styles.textButton}
          aria-expanded={cleanup !== null}
          disabled={cleanup !== null}
          onClick={askCleanup}
        >
          {MISSING_FILES_ACTION}
        </button>
        {cleanupNote && <p className={styles.rarelyNote} role="status">{cleanupNote}</p>}

        {cleanup && (
          <div
            className={styles.rarelyConfirm}
            role="group"
            aria-label="Confirmer le retrait des films disparus"
            onKeyDown={cleanupKeys.onKeyDown}
          >
            {cleanup.preview ? (
              <>
                <p className={styles.confirmText}>{missingFilesQuestion(cleanup.preview)}</p>
                {cleanupMissing > 0 && <p className={styles.confirmDetail}>{missingFilesDetail(cleanup.preview)}</p>}
              </>
            ) : cleanup.refusal ? (
              <p className={styles.confirmText} role="alert">{cleanup.refusal}</p>
            ) : (
              <p className={styles.confirmText} role="status">
                {cleanup.previewFailed ? MISSING_FILES_UNAVAILABLE : MISSING_FILES_LOOKING}
              </p>
            )}
            <div className={styles.confirmActions}>
              {cleanupMissing > 0 && (
                <button type="button" className={styles.button} disabled={cleanup.busy} onClick={() => void confirmCleanup()}>
                  {missingFilesConfirmLabel(cleanupMissing)}
                </button>
              )}
              <button type="button" ref={cleanupCancelRef} className={styles.button} disabled={cleanup.busy} onClick={cancelCleanup}>
                {(cleanup.preview && cleanupMissing === 0) || cleanup.refusal ? 'Fermer' : 'Annuler'}
              </button>
            </div>
          </div>
        )}
      </section>

      {selectedMedia && (
        <MediaDetailModal
          selectedMedia={selectedMedia}
          deletePreview={detailPreview}
          modalMode={edit.modalMode}
          setModalMode={edit.setModalMode}
          editTitle={edit.editTitle}
          setEditTitle={edit.setEditTitle}
          editYear={edit.editYear}
          setEditYear={edit.setEditYear}
          editTmdbId={edit.editTmdbId}
          setEditTmdbId={edit.setEditTmdbId}
          editPosterUrl={edit.editPosterUrl}
          setEditPosterUrl={edit.setEditPosterUrl}
          editBackdropUrl={edit.editBackdropUrl}
          setEditBackdropUrl={edit.setEditBackdropUrl}
          editTrailerUrl={edit.editTrailerUrl}
          setEditTrailerUrl={edit.setEditTrailerUrl}
          saving={edit.saving}
          deleteSourceFiles={detailDeleteSource}
          setDeleteSourceFiles={setDetailDeleteSource}
          handleSaveEdit={edit.handleSaveEdit}
          handleRefreshFromTmdb={edit.handleRefreshFromTmdb}
          handleDelete={deleteFromDetail}
          closeModal={closeDetail}
          detailsExtra={selectedMedia.type === 'series'
            ? <SeriesCredits key={`${selectedMedia.id}-${selectedMedia.title}`} seriesId={selectedMedia.id} showName={selectedMedia.title} />
            : null}
        />
      )}

      {poster && (
        <PosterEditModal
          type={poster.row.type}
          title={poster.row.title}
          year={poster.row.year}
          posterUrl={poster.row.poster_url}
          searchQuery={poster.query}
          setSearchQuery={(query) => setPoster((previous) => previous ? { ...previous, query } : previous)}
          suggestions={poster.suggestions}
          searching={poster.searching}
          saving={poster.saving}
          onSearch={() => void searchPoster()}
          onSelect={(tmdbId) => void selectPoster(tmdbId)}
          onClose={() => setPoster(null)}
        />
      )}
    </div>
  )
}
