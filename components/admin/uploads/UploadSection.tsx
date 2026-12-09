'use client'

/**
 * « Envoyer depuis cet appareil », in the « Ajouter » panel of the
 * Médiathèque (TÉLÉVERSEMENT-2).
 *
 * 1. Choice of the files: several at once, from the chooser or dropped on
 *    the panel; or a whole folder, dropped or chosen with « Choisir un
 *    dossier », read down to its sub-folders, its videos only
 *    (lib/uploads/folder.ts, TÉLÉVERSEMENT-3).
 * 2. Preparation, before anything is sent (lib/uploads/prepare.ts): film or
 *    episode from the « SxxEyy » mark, series and season of an episode, name
 *    on the NAS, all editable, checked as they are typed with the server's
 *    own rules; where the file will arrive. Files found in a folder take the
 *    season and the series of their path when their name has no mark. The
 *    lines are kept in order (series, season, episode) and, from two episodes
 *    on, « Pour tous les épisodes » sets one series and one season on all of
 *    them (lib/uploads/batch.ts). « Envoyer » puts them in the queue, in that
 *    order.
 * 3. The queue (lib/uploads/queue.ts, held by the admin page through
 *    UploadProvider, so that it goes on when another entry is shown): one
 *    file at a time, with its progress, speed, time left and state; « Pause »,
 *    « Reprendre », « Annuler » (confirmed inside the page, erases what the
 *    NAS received), « Retirer » for a finished or refused line.
 * 4. The uploads interrupted by a reload, read from GET /api/admin/uploads:
 *    « Reprendre » asks for the same file again and checks its name, size and
 *    date before going on from the bytes received; « Abandonner » erases it
 *    (confirmed inside the page).
 *
 * Reads GET /api/admin/uploads/destinations (series folders and seasons)
 * and GET /api/admin/uploads; every request goes through sessionFetch.
 */

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type RefObject } from 'react'
import { useAdminDialog, type AdminDialogProps } from '@/components/admin/hooks/useAdminDialog'
import { ADMIN_SECTIONS, adminHref, sectionLocation } from '@/lib/admin-navigation'
import { sessionFetch } from '@/lib/session-client'
import {
  EPISODES_SETTING_FROM,
  applyToEpisodes,
  episodeCount,
  refreshSeries,
  settingProblems,
  sortDrafts,
  type EpisodesSetting,
} from '@/lib/uploads/batch'
import { folderLabel, ignoredText, readChosenFolder, readDrop, type PickedContent } from '@/lib/uploads/folder'
import {
  UPLOAD_ACCEPT,
  destinationOf,
  destinationOfView,
  detectKind,
  draftProblems,
  formatBytes,
  percentOf,
  prepareDraft,
  resumeProblem,
  targetOf,
  type SeriesChoice,
  type SeriesDestination,
  type UploadDraft,
  type UploadView,
} from '@/lib/uploads/prepare'
import { SLOW_MESSAGE, UPLOADS_URL, type QueueItem } from '@/lib/uploads/queue'
import { progressText, statusText } from '@/lib/uploads/upload-text'
import { deviceNameOf, forgetDeviceName, useNow, useUploads, type UploadsContextValue } from './UploadProvider'
import styles from './UploadSection.module.css'

export const DESTINATIONS_URL = '/api/admin/uploads/destinations'

/** Value of the series list for « Nouvelle série » (a folder name never holds a « / ») */
const NEW_SERIES = '/nouvelle'

const TRANSCODE_SECTION = ADMIN_SECTIONS.find((section) => section.slug === 'transcodage') ?? ADMIN_SECTIONS[0]
const TRANSCODE_HREF = adminHref(sectionLocation(TRANSCODE_SECTION))

type Loading = 'loading' | 'ready' | 'failed'

interface Interrupted {
  view: UploadView
  /** Why the file chosen again was not taken, or why the abandon failed */
  problem: string | null
  confirming: boolean
  busy: boolean
}

export function UploadSection() {
  const uploads = useUploads()
  if (!uploads) return <p className={styles.note}>L&apos;envoi n&apos;est possible que depuis la page de l&apos;admin.</p>
  return <UploadLane uploads={uploads} />
}

function UploadLane({ uploads }: { uploads: UploadsContextValue }) {
  const { queue, snapshot } = uploads
  const items = snapshot.items
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // ─── What the server says ─────────────────────────────────────────────

  const [destinations, setDestinations] = useState<SeriesDestination[]>([])
  const [destinationsState, setDestinationsState] = useState<Loading>('loading')
  const [interrupted, setInterrupted] = useState<Interrupted[]>([])
  const [chunkSize, setChunkSize] = useState<number | null>(null)
  const [interruptedState, setInterruptedState] = useState<Loading>('loading')

  useEffect(() => {
    async function loadDestinations() {
      try {
        const response = await sessionFetch(DESTINATIONS_URL, { credentials: 'include' })
        const data = (await response.json()) as { series?: SeriesDestination[] }
        if (!response.ok || !Array.isArray(data.series)) throw new Error(`HTTP ${response.status}`)
        if (!mounted.current) return
        setDestinations(data.series)
        setDestinationsState('ready')
      } catch (error) {
        console.warn('[UPLOAD] Series folders unavailable:', error)
        if (mounted.current) setDestinationsState('failed')
      }
    }
    async function loadInterrupted() {
      try {
        const response = await sessionFetch(UPLOADS_URL, { credentials: 'include' })
        const data = (await response.json()) as { uploads?: UploadView[]; chunkSize?: number }
        if (!response.ok || !Array.isArray(data.uploads)) throw new Error(`HTTP ${response.status}`)
        if (!mounted.current) return
        setInterrupted(data.uploads.map((view) => ({ view, problem: null, confirming: false, busy: false })))
        setChunkSize(typeof data.chunkSize === 'number' ? data.chunkSize : null)
        setInterruptedState('ready')
      } catch (error) {
        console.warn('[UPLOAD] Interrupted uploads unavailable:', error)
        if (mounted.current) setInterruptedState('failed')
      }
    }
    void loadDestinations()
    void loadInterrupted()
  }, [])

  // ─── Preparation ──────────────────────────────────────────────────────

  const [drafts, setDrafts] = useState<UploadDraft[]>([])
  const draftCount = useRef(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  /** A dropped folder being read */
  const [reading, setReading] = useState(false)
  /** What the last folder held: videos added, files ignored, or why it could not be read */
  const [folderNote, setFolderNote] = useState<string | null>(null)

  // React has no prop for it: the folder chooser lists every file of the folder chosen
  useEffect(() => {
    folderInput.current?.setAttribute('webkitdirectory', '')
  }, [])

  // The folders arrived after files were chosen: their closest series is looked for again, except where chosen by hand
  useEffect(() => {
    if (destinationsState !== 'ready') return
    setDrafts((current) => refreshSeries(current, destinations))
  }, [destinations, destinationsState])

  /** Files to prepare, with their path inside the folder they came from; the lines stay in order */
  function addFiles(files: ReadonlyArray<{ file: File; relativePath?: string }>) {
    if (files.length === 0) return
    const added = files.map(({ file, relativePath }) => {
      draftCount.current += 1
      return prepareDraft(`draft-${draftCount.current}`, file, destinations, relativePath)
    })
    setDrafts((current) => sortDrafts([...current, ...added]))
  }

  /** What a drop or a chosen folder held: loose files as before, the videos of the folders, and what was left aside */
  function addContent(content: PickedContent<File>) {
    addFiles([...content.loose.map((file) => ({ file })), ...content.videos])
    if (content.folders === 0) {
      setFolderNote(null)
      return
    }
    const found = content.videos.length === 0
      ? 'Aucune vidéo dans ce dossier.'
      : content.videos.length === 1 ? '1 vidéo ajoutée.' : `${content.videos.length} vidéos ajoutées.`
    setFolderNote([found, ignoredText(content.ignored)].filter(Boolean).join(' '))
  }

  function onChoose(event: ChangeEvent<HTMLInputElement>) {
    addFiles(Array.from(event.target.files ?? []).map((file) => ({ file })))
    // The same file can be chosen again later
    event.target.value = ''
  }

  function onChooseFolder(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length > 0) addContent(readChosenFolder(files))
  }

  function hasFiles(event: DragEvent<HTMLElement>): boolean {
    return Array.from(event.dataTransfer?.types ?? []).includes('Files')
  }

  function onDragOver(event: DragEvent<HTMLElement>) {
    if (!hasFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    if (!dragging) setDragging(true)
  }

  function onDragLeave(event: DragEvent<HTMLElement>) {
    const next = event.relatedTarget as Node | null
    if (next && event.currentTarget.contains(next)) return
    setDragging(false)
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    if (!hasFiles(event)) return
    event.preventDefault()
    setDragging(false)
    // The entries are taken now, while the drop runs; the folders are read after
    const content = readDrop(event.dataTransfer)
    setReading(true)
    content
      .then((read) => {
        if (mounted.current) addContent(read)
      })
      .catch((error: unknown) => {
        console.warn('[UPLOAD] Dropped folder unreadable:', error)
        if (mounted.current) setFolderNote('Ce dossier n\'a pas pu être lu entièrement : rien n\'en a été ajouté. Réessayez, ou choisissez-le avec « Choisir un dossier ».')
      })
      .finally(() => {
        if (mounted.current) setReading(false)
      })
  }

  function changeDraft(key: string, change: Partial<UploadDraft>) {
    setDrafts((current) => current.map((draft) => (draft.key === key ? { ...draft, ...change } : draft)))
  }

  function removeDraft(key: string) {
    setDrafts((current) => current.filter((draft) => draft.key !== key))
  }

  /** « Pour tous les épisodes »: every episode gets the series and the season, the lines are put in order again */
  function applySetting(setting: EpisodesSetting) {
    setDrafts((current) => sortDrafts(applyToEpisodes(current, setting)))
  }

  const prepared = useMemo(
    () => drafts.map((draft) => ({ draft, problems: draftProblems(draft, destinations), destination: destinationOf(draft, destinations) })),
    [drafts, destinations],
  )
  const blocked = prepared.some((entry) => entry.problems.length > 0)
  const episodes = episodeCount(drafts)
  const firstEpisode = drafts.find((draft) => draft.kind === 'episode') ?? null

  function send() {
    if (blocked || prepared.length === 0) return
    // In order (series, season, episode), even after lines were edited: the queue sends them as given
    queue.add(sortDrafts(drafts).map((draft) => ({
      file: draft.file,
      fileName: draft.fileName,
      target: targetOf(draft),
      destination: destinationOf(draft, destinations) ?? '',
    })))
    setDrafts([])
  }

  // ─── Queue ────────────────────────────────────────────────────────────

  const now = useNow(items.some((item) => item.status === 'retrying'))
  const [cancelKey, setCancelKey] = useState<string | null>(null)
  // The « Annuler » of the line asked last: the focus goes back to it when the confirmation is dismissed
  const [askedCancelKey, setAskedCancelKey] = useState<string | null>(null)
  const keepSending = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const cancelKeys = useAdminDialog<HTMLDivElement>({
    open: cancelKey !== null,
    onClose: () => setCancelKey(null),
    trapFocus: false,
    initialFocus: keepSending,
    returnFocus: cancelButton,
  })

  function askCancel(key: string) {
    setAskedCancelKey(key)
    setCancelKey(key)
  }

  function confirmCancel(key: string) {
    setCancelKey(null)
    void queue.cancel(key)
  }

  // ─── Interrupted uploads ──────────────────────────────────────────────

  const resumeInput = useRef<HTMLInputElement>(null)
  const resumeTarget = useRef<string | null>(null)
  const inQueue = new Set(items.map((item) => item.uploadId).filter((id): id is string => id !== null))
  const waitingResume = interrupted.filter((entry) => !inQueue.has(entry.view.id))
  const keepUpload = useRef<HTMLButtonElement>(null)
  const abandonButton = useRef<HTMLButtonElement>(null)
  const [askedAbandonId, setAskedAbandonId] = useState<string | null>(null)
  const abandoning = interrupted.find((entry) => entry.confirming) ?? null
  const abandonKeys = useAdminDialog<HTMLDivElement>({
    open: abandoning !== null,
    onClose: () => setInterrupted((current) => current.map((entry) => ({ ...entry, confirming: false }))),
    busy: abandoning?.busy ?? false,
    trapFocus: false,
    initialFocus: keepUpload,
    returnFocus: abandonButton,
  })

  function changeInterrupted(id: string, change: Partial<Interrupted>) {
    setInterrupted((current) => current.map((entry) => (entry.view.id === id ? { ...entry, ...change } : entry)))
  }

  function expectedName(view: UploadView): string {
    return deviceNameOf(view.id) ?? view.fileName
  }

  function pickForResume(id: string) {
    resumeTarget.current = id
    resumeInput.current?.click()
  }

  function onResumeChosen(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null
    event.target.value = ''
    const id = resumeTarget.current
    resumeTarget.current = null
    const entry = interrupted.find((candidate) => candidate.view.id === id)
    if (!file || !entry) return
    const problem = resumeProblem(entry.view, expectedName(entry.view), file)
    if (problem) {
      changeInterrupted(entry.view.id, { problem })
      return
    }
    if (chunkSize === null) {
      changeInterrupted(entry.view.id, { problem: 'Taille des morceaux inconnue : rouvrez le panneau, puis réessayez.' })
      return
    }
    queue.adopt({ file, upload: entry.view, chunkSize, destination: destinationOfView(entry.view) })
    setInterrupted((current) => current.filter((candidate) => candidate.view.id !== entry.view.id))
  }

  async function abandon(id: string) {
    changeInterrupted(id, { busy: true, problem: null })
    let problem: string | null = null
    try {
      const response = await sessionFetch(`${UPLOADS_URL}/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'include' })
      if (!response.ok && response.status !== 404) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        problem = data.error || `Abandon refusé par le serveur (HTTP ${response.status}).`
      }
    } catch (error) {
      console.warn('[UPLOAD] Abandon failed:', error)
      problem = 'La connexion au serveur a été coupée : rien n\'a été effacé. Réessayez dans un instant.'
    }
    if (!mounted.current) return
    if (problem) {
      changeInterrupted(id, { busy: false, confirming: false, problem })
      return
    }
    forgetDeviceName(id)
    setInterrupted((current) => current.filter((entry) => entry.view.id !== id))
  }

  // ─── Render ───────────────────────────────────────────────────────────

  return (
    <div
      className={styles.lane}
      data-dragging={dragging ? 'true' : undefined}
      onDragEnter={onDragOver}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className={styles.drop}>
        <p className={styles.dropText}>
          {dragging
            ? 'Déposez les fichiers ou le dossier ici.'
            : 'Films et épisodes (.mkv, .mp4, .m4v, .avi, .mov), un ou plusieurs, ou un dossier entier (une saison, une série). Glissez-les ici, ou :'}
        </p>
        <div className={styles.chooseButtons}>
          <button type="button" className={styles.button} onClick={() => fileInput.current?.click()}>
            Choisir des fichiers
          </button>
          <button type="button" className={styles.button} onClick={() => folderInput.current?.click()}>
            Choisir un dossier
          </button>
        </div>
        <input
          ref={fileInput}
          className={styles.fileInput}
          type="file"
          multiple
          accept={UPLOAD_ACCEPT}
          tabIndex={-1}
          aria-label="Fichiers vidéo à envoyer"
          onChange={onChoose}
        />
        <input
          ref={folderInput}
          className={styles.fileInput}
          type="file"
          multiple
          tabIndex={-1}
          aria-label="Dossier à envoyer"
          onChange={onChooseFolder}
        />
        <input
          ref={resumeInput}
          className={styles.fileInput}
          type="file"
          accept={UPLOAD_ACCEPT}
          tabIndex={-1}
          aria-label="Fichier à reprendre"
          onChange={onResumeChosen}
        />
      </div>
      {(reading || folderNote) && (
        <p className={styles.note} role="status">{reading ? 'Lecture du dossier…' : folderNote}</p>
      )}
      {destinationsState === 'failed' && (
        <p className={styles.note} role="status">
          Liste des séries indisponible : un épisode ira dans la série du nom donné, créée si elle n&apos;existe pas.
        </p>
      )}

      {waitingResume.length > 0 && (
        <section className={styles.block} aria-labelledby="upload-interrupted-title">
          <h3 id="upload-interrupted-title" className={styles.blockTitle}>Envois interrompus</h3>
          <ul className={styles.list}>
            {waitingResume.map((entry) => {
              const { view } = entry
              const nameId = `upload-interrupted-${view.id}`
              return (
                <li key={view.id} className={styles.row}>
                  <div role="group" aria-labelledby={nameId}>
                    <div className={styles.rowHead}>
                      <p id={nameId} className={styles.fileName}>{view.fileName}</p>
                    </div>
                    <p className={styles.meta}>
                      {destinationOfView(view)} · reçu {formatBytes(view.received)} sur {formatBytes(view.size)}
                    </p>
                    <p className={styles.meta}>Pour reprendre, choisissez à nouveau « {expectedName(view)} » sur cet appareil.</p>
                    {entry.problem && <p className={styles.refusal} role="status">{entry.problem}</p>}
                    {!entry.confirming && (
                      <div className={styles.actions}>
                        <button type="button" className={styles.textButton} onClick={() => pickForResume(view.id)}>Reprendre</button>
                        <button
                          ref={view.id === askedAbandonId ? abandonButton : undefined}
                          type="button"
                          className={styles.textButton}
                          onClick={() => {
                            setAskedAbandonId(view.id)
                            changeInterrupted(view.id, { confirming: true, problem: null })
                          }}
                        >
                          Abandonner
                        </button>
                      </div>
                    )}
                    {entry.confirming && (
                      <div
                        ref={abandonKeys.ref}
                        className={styles.confirm}
                        role="group"
                        aria-label={`Confirmer l'abandon de ${view.fileName}`}
                        onKeyDown={abandonKeys.onKeyDown}
                      >
                        <p className={styles.confirmText}>Abandonner l&apos;envoi de « {view.fileName} » ?</p>
                        <p className={styles.confirmDetail}>
                          Les {formatBytes(view.received)} déjà reçus seront effacés du NAS ; il faudra tout envoyer à nouveau.
                        </p>
                        <div className={styles.confirmActions}>
                          <button type="button" className={styles.button} onClick={() => void abandon(view.id)} disabled={entry.busy}>
                            Abandonner l&apos;envoi
                          </button>
                          <button
                            ref={keepUpload}
                            type="button"
                            className={styles.button}
                            onClick={() => changeInterrupted(view.id, { confirming: false })}
                            disabled={entry.busy}
                          >
                            Garder
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {interruptedState === 'failed' && (
        <p className={styles.note} role="status">Les envois interrompus n&apos;ont pas pu être lus. Rouvrez le panneau pour réessayer.</p>
      )}

      {prepared.length > 0 && (
        <section className={styles.block} aria-labelledby="upload-prepare-title">
          <h3 id="upload-prepare-title" className={styles.blockTitle}>À envoyer</h3>
          {episodes >= EPISODES_SETTING_FROM && firstEpisode && (
            <EpisodesSettingForm
              initial={{ series: firstEpisode.series, season: firstEpisode.season }}
              episodes={episodes}
              destinations={destinations}
              onApply={applySetting}
            />
          )}
          <ul className={styles.list}>
            {prepared.map(({ draft, problems, destination }) => (
              <DraftRow
                key={draft.key}
                draft={draft}
                problems={problems}
                destination={destination}
                destinations={destinations}
                onChange={(change) => changeDraft(draft.key, change)}
                onRemove={() => removeDraft(draft.key)}
              />
            ))}
          </ul>
          <div className={styles.sendRow}>
            <button type="button" className={`${styles.button} ${styles.buttonFilled}`} onClick={send} disabled={blocked}>
              Envoyer
            </button>
            {blocked && <p className={styles.meta}>Corrigez ou retirez les fichiers signalés pour envoyer.</p>}
          </div>
        </section>
      )}

      {items.length > 0 && (
        <section className={styles.block} aria-labelledby="upload-queue-title">
          <h3 id="upload-queue-title" className={styles.blockTitle}>File d&apos;envoi</h3>
          <ul className={styles.list}>
            {items.map((item) => (
              <QueueRow
                key={item.key}
                item={item}
                now={now}
                confirming={cancelKey === item.key}
                cancelDialog={cancelKeys}
                keepSending={keepSending}
                onPause={() => queue.pause(item.key)}
                onResume={() => queue.resume(item.key)}
                cancelButton={item.key === askedCancelKey ? cancelButton : undefined}
                onAskCancel={() => askCancel(item.key)}
                onKeep={() => setCancelKey(null)}
                onCancel={() => confirmCancel(item.key)}
                onRemove={() => queue.remove(item.key)}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

// ─── The series of an episode ───────────────────────────────────────────────

interface SeriesPickerProps {
  series: SeriesChoice
  destinations: SeriesDestination[]
  onChange: (series: SeriesChoice) => void
}

/** « Série » (an existing folder or « Nouvelle série… ») and the name of a new series: on a line and in « Pour tous les épisodes » */
function SeriesPicker({ series, destinations, onChange }: SeriesPickerProps) {
  const folders = destinations.map((entry) => entry.folder)
  // A folder chosen earlier that the list no longer holds stays shown, so that its refusal reads clearly
  if (series.mode === 'existing' && !folders.includes(series.folder)) folders.push(series.folder)
  return (
    <>
      <label className={styles.field}>
        <span className={styles.label}>Série</span>
        <select
          className={styles.input}
          value={series.mode === 'existing' ? series.folder : NEW_SERIES}
          onChange={(event) => {
            const value = event.target.value
            onChange(value === NEW_SERIES ? { mode: 'new', name: series.mode === 'new' ? series.name : '' } : { mode: 'existing', folder: value })
          }}
        >
          {folders.map((folder) => <option key={folder} value={folder}>{folder}</option>)}
          <option value={NEW_SERIES}>Nouvelle série…</option>
        </select>
      </label>
      {series.mode === 'new' && (
        <label className={styles.field}>
          <span className={styles.label}>Nom de la nouvelle série</span>
          <input
            className={styles.input}
            value={series.name}
            onChange={(event) => onChange({ mode: 'new', name: event.target.value })}
            autoComplete="off"
          />
        </label>
      )}
    </>
  )
}

// ─── « Pour tous les épisodes » ─────────────────────────────────────────────

interface EpisodesSettingFormProps {
  /** What the form shows first: the series and the season of the first episode */
  initial: EpisodesSetting
  episodes: number
  destinations: SeriesDestination[]
  onApply: (setting: EpisodesSetting) => void
}

/**
 * One series and one season for every episode being prepared. Nothing
 * changes until « Appliquer »; each line stays editable after.
 */
function EpisodesSettingForm({ initial, episodes, destinations, onApply }: EpisodesSettingFormProps) {
  const [setting, setSetting] = useState<EpisodesSetting>(initial)
  /** How many episodes were set, until the form changes again */
  const [applied, setApplied] = useState<number | null>(null)
  const problems = settingProblems(setting, destinations)
  const problemsId = 'upload-episodes-setting-problems'

  function change(next: Partial<EpisodesSetting>) {
    setSetting((current) => ({ ...current, ...next }))
    setApplied(null)
  }

  return (
    <div className={styles.setting} role="group" aria-labelledby="upload-episodes-setting-title">
      <h4 id="upload-episodes-setting-title" className={styles.settingTitle}>Pour tous les épisodes</h4>
      <p className={styles.meta}>
        La série et la saison des {episodes} épisodes ci-dessous, en une fois. Les films ne changent pas ; chaque ligne reste modifiable ensuite.
      </p>
      <div className={styles.fields}>
        <SeriesPicker series={setting.series} destinations={destinations} onChange={(series) => change({ series })} />
        <label className={`${styles.field} ${styles.fieldNarrow}`}>
          <span className={styles.label}>Saison</span>
          <input
            className={styles.input}
            inputMode="numeric"
            value={setting.season}
            onChange={(event) => change({ season: event.target.value })}
            aria-invalid={problems.length > 0 || undefined}
            aria-describedby={problems.length > 0 ? problemsId : undefined}
            autoComplete="off"
          />
        </label>
      </div>
      {problems.length > 0 && (
        <ul id={problemsId} className={styles.problems}>
          {problems.map((problem) => <li key={problem}>{problem}</li>)}
        </ul>
      )}
      <div className={styles.sendRow}>
        <button
          type="button"
          className={styles.button}
          disabled={problems.length > 0}
          onClick={() => {
            onApply(setting)
            setApplied(episodes)
          }}
        >
          Appliquer
        </button>
        {applied !== null && (
          <p className={styles.meta} role="status">{applied === 1 ? 'Réglé sur 1 épisode.' : `Réglé sur les ${applied} épisodes.`}</p>
        )}
      </div>
    </div>
  )
}

// ─── A file being prepared ──────────────────────────────────────────────────

interface DraftRowProps {
  draft: UploadDraft
  problems: string[]
  destination: string | null
  destinations: SeriesDestination[]
  onChange: (change: Partial<UploadDraft>) => void
  onRemove: () => void
}

function DraftRow({ draft, problems, destination, destinations, onChange, onRemove }: DraftRowProps) {
  const base = `upload-${draft.key}`
  const problemsId = `${base}-problems`
  const invalid = problems.length > 0
  const folder = folderLabel(draft.relativePath)

  return (
    <li className={styles.row}>
      <div role="group" aria-labelledby={`${base}-file`}>
        <div className={styles.rowHead}>
          <p id={`${base}-file`} className={styles.fileName}>{draft.file.name}</p>
          <button type="button" className={styles.textButton} onClick={onRemove} aria-label={`Retirer ${draft.file.name}`}>
            Retirer
          </button>
        </div>
        <p className={styles.meta}>{formatBytes(draft.file.size)}{folder && ` · ${folder}`}</p>

        <div className={styles.kinds} role="group" aria-label="Film ou épisode">
          {(['film', 'episode'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              className={styles.kind}
              aria-pressed={draft.kind === kind}
              onClick={() => onChange({ kind })}
            >
              {kind === 'film' ? 'Film' : 'Épisode'}
            </button>
          ))}
          {detectKind(draft.file.name, draft.relativePath) !== draft.kind && <span className={styles.meta}>choisi à la main</span>}
        </div>

        <div className={styles.fields}>
          <label className={`${styles.field} ${styles.fieldWide}`}>
            <span className={styles.label}>Nom d&apos;arrivée</span>
            <input
              className={styles.input}
              value={draft.fileName}
              onChange={(event) => onChange({ fileName: event.target.value })}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? problemsId : undefined}
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          {draft.kind === 'episode' && (
            <>
              <SeriesPicker
                series={draft.series}
                destinations={destinations}
                onChange={(series) => onChange({ series, seriesChosenByHand: true })}
              />
              <label className={`${styles.field} ${styles.fieldNarrow}`}>
                <span className={styles.label}>Saison</span>
                <input
                  className={styles.input}
                  inputMode="numeric"
                  value={draft.season}
                  onChange={(event) => onChange({ season: event.target.value })}
                  autoComplete="off"
                />
              </label>
            </>
          )}
        </div>

        <p className={styles.destination}>
          Arrivera dans : <span className={styles.destinationPath}>{destination ?? '—'}</span>
        </p>
        {invalid && (
          <ul id={problemsId} className={styles.problems}>
            {problems.map((problem) => <li key={problem}>{problem}</li>)}
          </ul>
        )}
      </div>
    </li>
  )
}

// ─── A line of the queue ────────────────────────────────────────────────────

interface QueueRowProps {
  item: QueueItem
  now: number
  confirming: boolean
  cancelDialog: AdminDialogProps<HTMLDivElement>
  keepSending: RefObject<HTMLButtonElement>
  /** Where the focus goes back when the confirmation is dismissed */
  cancelButton?: RefObject<HTMLButtonElement>
  onPause: () => void
  onResume: () => void
  onAskCancel: () => void
  onKeep: () => void
  onCancel: () => void
  onRemove: () => void
}

function QueueRow({ item, now, confirming, cancelDialog, keepSending, cancelButton, onPause, onResume, onAskCancel, onKeep, onCancel, onRemove }: QueueRowProps) {
  const nameId = `upload-queue-${item.key}`
  const percent = percentOf(item.received, item.size)
  const running = item.status === 'waiting' || item.status === 'sending' || item.status === 'retrying'
  const finished = item.status === 'done' || item.status === 'refused'

  return (
    <li className={styles.row}>
      <div role="group" aria-labelledby={nameId}>
        <div className={styles.rowHead}>
          <p id={nameId} className={styles.fileName}>{item.fileName}</p>
          <p className={styles.status} data-status={item.status}>{statusText(item, now)}</p>
        </div>
        <p className={styles.meta}>{item.destination} · {formatBytes(item.size)}</p>
        <div
          className={styles.bar}
          role="progressbar"
          aria-label={`Progression de ${item.fileName}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <span className={styles.fill} data-status={item.status} style={{ width: `${percent}%` }} />
        </div>

        {!finished && <p className={styles.meta}>{progressText(item)}</p>}
        {item.status === 'retrying' && item.message && <p className={styles.meta}>{item.message}</p>}
        {item.slow && (item.status === 'sending' || item.status === 'retrying') && <p className={styles.warning}>{SLOW_MESSAGE}</p>}
        {item.status === 'refused' && <p className={styles.refusal} role="status">{item.message}</p>}
        {item.status === 'done' && (
          <p className={styles.arrived} role="status">
            {item.message} <Link href={TRANSCODE_HREF} className={styles.inlineLink}>Voir Transcodage</Link>
          </p>
        )}

        {!confirming && item.status !== 'cancelling' && (
          <div className={styles.actions}>
            {running && <button type="button" className={styles.textButton} onClick={onPause}>Pause</button>}
            {item.status === 'paused' && <button type="button" className={styles.textButton} onClick={onResume}>Reprendre</button>}
            {(running || item.status === 'paused') && (
              <button ref={cancelButton} type="button" className={styles.textButton} onClick={onAskCancel}>Annuler</button>
            )}
            {finished && <button type="button" className={styles.textButton} onClick={onRemove}>Retirer</button>}
          </div>
        )}
        {confirming && (
          <div
            ref={cancelDialog.ref}
            className={styles.confirm}
            role="group"
            aria-label={`Confirmer l'annulation de ${item.fileName}`}
            onKeyDown={cancelDialog.onKeyDown}
          >
            <p className={styles.confirmText}>Annuler l&apos;envoi de « {item.fileName} » ?</p>
            <p className={styles.confirmDetail}>
              {item.received > 0
                ? `Les ${formatBytes(item.received)} déjà reçus seront effacés du NAS ; il faudra tout envoyer à nouveau.`
                : 'Le fichier sort de la file ; rien n\'est encore arrivé sur le NAS.'}
            </p>
            <div className={styles.confirmActions}>
              <button type="button" className={styles.button} onClick={onCancel}>Annuler l&apos;envoi</button>
              <button ref={keepSending} type="button" className={styles.button} onClick={onKeep}>Continuer l&apos;envoi</button>
            </div>
          </div>
        )}
      </div>
    </li>
  )
}
