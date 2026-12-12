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
 * 5. After a reload (TÉLÉVERSEMENT-4): what the page left behind, kept in
 *    this browser (lib/uploads/kept.ts), said in plain words with what to do
 *    (« 7 fichiers d'OVNIs n'ont pas été envoyés (dont 1 commencé).
 *    Redéposez le dossier ou les fichiers pour continuer. »); « Tout oublier »
 *    clears it and erases the uploads started, confirmed inside the page as
 *    « Abandonner ».
 * 6. Files dropped or chosen again (lib/uploads/redrop.ts): the file of an
 *    interrupted upload goes on by itself from the bytes the NAS holds; a
 *    file already in the queue is left aside; the others are prepared, then
 *    the server is asked which ones are already at their destination
 *    (POST /api/admin/uploads/present): those are left aside as « déjà
 *    envoyé », without an error.
 *
 * Reads GET /api/admin/uploads/destinations (series folders and seasons)
 * and GET /api/admin/uploads; every request goes through sessionFetch.
 */

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type RefObject } from 'react'
import { useAdminDialog, type AdminDialogProps } from '@/components/admin/hooks/useAdminDialog'
import { ADMIN_SECTIONS, adminHref, sectionLocation } from '@/lib/admin-navigation'
import { nasOnlyMessage } from '@/lib/nas-only'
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
import { forgetConfirmText, identityOf, leftoversText, type FileIdentity, type KeptFile } from '@/lib/uploads/kept'
import { metaOfView, type KeptMeta } from '@/lib/uploads/manager'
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
import {
  PRESENCE_MAX_FILES,
  presenceQuery,
  readPresence,
  triageDropped,
  triageNotes,
  type DroppedFile,
  type PresenceQuery,
} from '@/lib/uploads/redrop'
import { progressText, statusText } from '@/lib/uploads/upload-text'
import { deviceNameOf, forgetDeviceName } from '@/lib/uploads/device-names'
import { useNow, useUploads, type UploadsContextValue } from './UploadProvider'
import styles from './UploadSection.module.css'

export const DESTINATIONS_URL = '/api/admin/uploads/destinations'
export const PRESENT_URL = '/api/admin/uploads/present'

/** Value of the series list for « Nouvelle série » (a folder name never holds a « / ») */
const NEW_SERIES = '/nouvelle'

const TRANSCODE_SECTION = ADMIN_SECTIONS.find((section) => section.slug === 'transcodage') ?? ADMIN_SECTIONS[0]
const TRANSCODE_HREF = adminHref(sectionLocation(TRANSCODE_SECTION))

type Loading = 'loading' | 'ready' | 'failed'

/** What the last drop became, besides the files to send (lib/uploads/redrop.ts) */
interface DropOutcome {
  resumed: Array<{ name: string; received: number }>
  alreadySent: string[]
  queued: string[]
}

const NO_OUTCOME: DropOutcome = { resumed: [], alreadySent: [], queued: [] }

/** What is kept of a draft put in the queue */
function metaOfDraft(draft: UploadDraft, destination: string): KeptMeta {
  return {
    ...identityOf(draft.file),
    kind: draft.kind,
    fileName: draft.fileName,
    series: draft.kind === 'episode' ? (draft.series.mode === 'existing' ? draft.series.folder : draft.series.name.trim()) || null : null,
    destination,
  }
}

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
  const { queue, manager, snapshot } = uploads
  const { items, leftovers } = snapshot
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
  /** Outside the NAS the upload routes refuse everything: what they say, shown once */
  const [nasOnly, setNasOnly] = useState<string | null>(null)

  useEffect(() => {
    async function loadDestinations() {
      try {
        const response = await sessionFetch(DESTINATIONS_URL, { credentials: 'include' })
        const data = (await response.json()) as { series?: SeriesDestination[] }
        const offNas = nasOnlyMessage(data)
        if (offNas && mounted.current) setNasOnly(offNas)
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
        const offNas = nasOnlyMessage(data)
        if (offNas && mounted.current) setNasOnly(offNas)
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

  /** What the last drop became: resumed, already on the NAS, already in the queue */
  const [outcome, setOutcome] = useState<DropOutcome>(NO_OUTCOME)
  /** Drafts not yet checked against what the NAS holds */
  const [unchecked, setUnchecked] = useState<string[]>([])
  const [presence, setPresence] = useState<'idle' | 'checking' | 'failed'>('idle')
  const checkingPresence = useRef(false)

  /**
   * Files chosen or dropped, with their path inside the folder they came
   * from: the file of an interrupted upload goes on by itself, a file already
   * in the queue is left aside, the others are prepared (the lines stay in
   * order) and checked against what the NAS holds.
   */
  function addFiles(files: ReadonlyArray<DroppedFile<File>>) {
    if (files.length === 0) return
    const triage = triageDropped(files, {
      interrupted: waitingResume.map((entry) => ({ view: entry.view, expectedName: expectedName(entry.view) })),
      queued: manager.queuedFiles(),
    })
    const fresh = [...triage.fresh]
    const resumed: DropOutcome['resumed'] = []
    for (const { dropped, upload } of triage.resume) {
      // Without the chunk size the upload is opened again: the server gives it back from the bytes received
      if (chunkSize === null) {
        fresh.push(dropped)
        continue
      }
      manager.adopt({ file: dropped.file, upload, chunkSize, destination: destinationOfView(upload), meta: metaOfView(upload, dropped.file.name) })
      resumed.push({ name: dropped.file.name, received: upload.received })
    }
    if (resumed.length > 0) {
      const ids = new Set(triage.resume.map((entry) => entry.upload.id))
      setInterrupted((current) => current.filter((entry) => !ids.has(entry.view.id)))
    }
    setOutcome({ resumed, alreadySent: [], queued: triage.queued.map(({ file }) => file.name) })
    if (fresh.length === 0) return
    const added = fresh.map(({ file, relativePath }) => {
      draftCount.current += 1
      return prepareDraft(`draft-${draftCount.current}`, file, destinations, relativePath)
    })
    setDrafts((current) => sortDrafts([...current, ...added]))
    setUnchecked((current) => [...current, ...added.map((draft) => draft.key)])
  }

  // The drafts just added are checked against what the NAS holds, once the
  // series folders are known (the series of an episode decides its folder)
  useEffect(() => {
    if (unchecked.length === 0 || destinationsState === 'loading' || checkingPresence.current) return
    const wanted = new Set(unchecked)
    // The folders may have arrived in this very render: the series are looked for again as refreshSeries does
    const asked = refreshSeries(drafts.filter((draft) => wanted.has(draft.key)), destinations)
      .map((draft) => ({ draft, query: presenceQuery(draft) }))
      .filter((entry): entry is { draft: UploadDraft; query: PresenceQuery } => entry.query !== null)
    setUnchecked([])
    if (asked.length === 0) return
    checkingPresence.current = true
    setPresence('checking')
    void (async () => {
      let present: boolean[] = []
      let failed = false
      try {
        for (let start = 0; start < asked.length; start += PRESENCE_MAX_FILES) {
          const part = asked.slice(start, start + PRESENCE_MAX_FILES)
          const response = await sessionFetch(PRESENT_URL, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ files: part.map((entry) => entry.query) }),
          })
          const answer = response.ok ? readPresence(await response.json(), part.length) : null
          if (!answer) throw new Error(`HTTP ${response.status}`)
          present = [...present, ...answer]
        }
      } catch (error) {
        console.warn('[UPLOAD] Files already on the NAS unknown:', error)
        failed = true
      }
      checkingPresence.current = false
      if (!mounted.current) return
      setPresence(failed ? 'failed' : 'idle')
      if (failed) return
      const sent = asked.filter((_, index) => present[index]).map((entry) => entry.draft)
      if (sent.length === 0) return
      const keys = new Set(sent.map((draft) => draft.key))
      setDrafts((current) => current.filter((draft) => !keys.has(draft.key)))
      setOutcome((current) => ({ ...current, alreadySent: [...current.alreadySent, ...sent.map((draft) => draft.file.name)] }))
      manager.resolveLeftovers(sent.map((draft) => identityOf(draft.file)))
    })()
  }, [unchecked, destinationsState, drafts, destinations, presence, manager])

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
  const verifying = unchecked.length > 0 || presence === 'checking'
  const episodes = episodeCount(drafts)
  const firstEpisode = drafts.find((draft) => draft.kind === 'episode') ?? null

  function send() {
    if (blocked || verifying || prepared.length === 0) return
    // In order (series, season, episode), even after lines were edited: the queue sends them as given
    manager.add(sortDrafts(drafts).map((draft) => {
      const destination = destinationOf(draft, destinations) ?? ''
      return {
        file: draft.file,
        fileName: draft.fileName,
        target: targetOf(draft),
        destination,
        meta: metaOfDraft(draft, destination),
      }
    }))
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
    manager.adopt({ file, upload: entry.view, chunkSize, destination: destinationOfView(entry.view), meta: metaOfView(entry.view, file.name) })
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
    manager.detachUpload(id)
    setInterrupted((current) => current.filter((entry) => entry.view.id !== id))
  }

  // ─── Left behind by a reload ──────────────────────────────────────────

  const [forgetting, setForgetting] = useState(false)
  const [forgetBusy, setForgetBusy] = useState(false)
  const [forgetProblem, setForgetProblem] = useState<string | null>(null)
  const forgetButton = useRef<HTMLButtonElement>(null)
  const keepLeftovers = useRef<HTMLButtonElement>(null)
  const forgetKeys = useAdminDialog<HTMLDivElement>({
    open: forgetting,
    onClose: () => setForgetting(false),
    busy: forgetBusy,
    trapFocus: false,
    initialFocus: keepLeftovers,
    returnFocus: forgetButton,
  })
  /** The uploads of the leftovers the server still holds: « commencés », erased by « Tout oublier » */
  const startedViews = interrupted
    .map((entry) => entry.view)
    .filter((view) => leftovers.some((file) => file.uploadId === view.id))
  const startedCount = interruptedState === 'ready' ? startedViews.length : leftovers.filter((file) => file.uploadId !== null).length

  async function forgetAll() {
    setForgetBusy(true)
    setForgetProblem(null)
    // The list of the server unread: every upload id kept is tried, an upload already gone answers 404
    const ids = interruptedState === 'ready'
      ? startedViews.map((view) => view.id)
      : leftovers.map((file) => file.uploadId).filter((id): id is string => id !== null)
    const failed: string[] = []
    for (const id of ids) {
      try {
        const response = await sessionFetch(`${UPLOADS_URL}/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'include' })
        if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`)
        forgetDeviceName(id)
      } catch (error) {
        console.warn('[UPLOAD] Abandon of a started upload failed:', error)
        failed.push(id)
      }
    }
    if (!mounted.current) return
    const erased = new Set(ids.filter((id) => !failed.includes(id)))
    setInterrupted((current) => current.filter((entry) => !erased.has(entry.view.id)))
    // What could not be erased stays listed, with its file
    const kept: FileIdentity[] = leftovers.filter((file) => file.uploadId === null || !failed.includes(file.uploadId))
    manager.forgetLeftovers(kept)
    setForgetBusy(false)
    setForgetting(false)
    if (failed.length > 0) {
      setForgetProblem('Un envoi commencé n\'a pas pu être effacé du NAS : il reste dans la liste. Réessayez dans un instant.')
    }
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
      {nasOnly && <p className={styles.refusal} role="alert">{nasOnly}</p>}
      {(reading || folderNote) && (
        <p className={styles.note} role="status">{reading ? 'Lecture du dossier…' : folderNote}</p>
      )}
      {triageNotes(outcome).map((note) => (
        <p key={note} className={styles.note} role="status">{note}</p>
      ))}
      {presence === 'failed' && !nasOnly && (
        <p className={styles.note} role="status">
          Impossible de vérifier ce qui est déjà sur le NAS : un fichier déjà présent sera refusé à l&apos;envoi, sans rien écraser.
        </p>
      )}
      {destinationsState === 'failed' && !nasOnly && (
        <p className={styles.note} role="status">
          Liste des séries indisponible : un épisode ira dans la série du nom donné, créée si elle n&apos;existe pas.
        </p>
      )}

      {leftovers.length > 0 && (
        <LeftoversBlock
          leftovers={leftovers}
          started={startedCount}
          startedViews={startedViews}
          confirming={forgetting}
          busy={forgetBusy}
          problem={forgetProblem}
          dialog={forgetKeys}
          forgetButton={forgetButton}
          keepButton={keepLeftovers}
          onAsk={() => {
            setForgetProblem(null)
            setForgetting(true)
          }}
          onKeep={() => setForgetting(false)}
          onForget={() => void forgetAll()}
        />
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
                    <p className={styles.meta}>Pour reprendre, redéposez « {expectedName(view)} » (ou son dossier), ou choisissez-le à nouveau sur cet appareil.</p>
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
      {interruptedState === 'failed' && !nasOnly && (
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
            <button type="button" className={`${styles.button} ${styles.buttonFilled}`} onClick={send} disabled={blocked || verifying}>
              Envoyer
            </button>
            {verifying && <p className={styles.meta} role="status">Vérification de ce qui est déjà sur le NAS…</p>}
            {blocked && !verifying && <p className={styles.meta}>Corrigez ou retirez les fichiers signalés pour envoyer.</p>}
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

// ─── Left behind by a reload ────────────────────────────────────────────────

interface LeftoversBlockProps {
  leftovers: readonly KeptFile[]
  /** How many of them the server still holds, started */
  started: number
  startedViews: readonly UploadView[]
  confirming: boolean
  busy: boolean
  problem: string | null
  dialog: AdminDialogProps<HTMLDivElement>
  forgetButton: RefObject<HTMLButtonElement>
  keepButton: RefObject<HTMLButtonElement>
  onAsk: () => void
  onKeep: () => void
  onForget: () => void
}

/**
 * « Pas encore envoyés »: what a reload stopped, in plain words, the files
 * one by one on demand, and « Tout oublier » confirmed inside the page.
 */
function LeftoversBlock({ leftovers, started, startedViews, confirming, busy, problem, dialog, forgetButton, keepButton, onAsk, onKeep, onForget }: LeftoversBlockProps) {
  const startedIds = new Set(startedViews.map((view) => view.id))
  const confirm = forgetConfirmText(leftovers, startedViews, formatBytes)
  return (
    <section className={styles.block} aria-labelledby="upload-leftovers-title">
      <h3 id="upload-leftovers-title" className={styles.blockTitle}>Pas encore envoyés</h3>
      <p className={styles.leftovers} role="status">{leftoversText(leftovers, started)}</p>
      <p className={styles.meta}>LEON écartera ce qui est déjà sur le NAS et reprendra l&apos;envoi commencé là où il s&apos;est arrêté.</p>
      <details className={styles.details}>
        <summary className={styles.summary}>{leftovers.length === 1 ? 'Voir le fichier' : `Voir les ${leftovers.length} fichiers`}</summary>
        <ul className={styles.leftoverList}>
          {leftovers.map((file) => (
            <li key={`${file.deviceName}-${file.size}-${file.lastModified}`} className={styles.meta}>
              {file.deviceName} · {file.destination}
              {file.uploadId !== null && startedIds.has(file.uploadId) ? ' · commencé' : ''}
            </li>
          ))}
        </ul>
      </details>
      {problem && <p className={styles.refusal} role="status">{problem}</p>}
      {!confirming && (
        <div className={styles.actions}>
          <button ref={forgetButton} type="button" className={styles.textButton} onClick={onAsk}>Tout oublier</button>
        </div>
      )}
      {confirming && (
        <div
          ref={dialog.ref}
          className={styles.confirm}
          role="group"
          aria-label="Confirmer l'oubli des fichiers pas encore envoyés"
          onKeyDown={dialog.onKeyDown}
        >
          <p className={styles.confirmText}>{confirm.question}</p>
          <p className={styles.confirmDetail}>{confirm.detail}</p>
          <div className={styles.confirmActions}>
            <button type="button" className={styles.button} onClick={onForget} disabled={busy}>{confirm.action}</button>
            <button ref={keepButton} type="button" className={styles.button} onClick={onKeep} disabled={busy}>Garder</button>
          </div>
        </div>
      )}
    </section>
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
