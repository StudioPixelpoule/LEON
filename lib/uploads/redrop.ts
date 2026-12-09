/**
 * Files dropped (or chosen) again after an interruption (TÉLÉVERSEMENT-4),
 * pure: what becomes of each one.
 *
 * 1. A file that is the one of an interrupted upload the server holds (same
 *    name on the device, size and date) is resumed at once, from the bytes
 *    the NAS already has: « reprendre ».
 * 2. A file already in the queue of this page is left aside: it is being
 *    taken care of.
 * 3. The others are prepared as usual; once prepared, the server is asked
 *    which ones are already on the NAS at their destination
 *    (POST /api/admin/uploads/present): those are left aside as « déjà
 *    envoyé », without an error; the rest is sent as usual.
 *
 * The server stays the judge: it still refuses at the opening a file that
 * arrived on the NAS in between.
 */

import { sameFile, identityOf, type FileIdentity } from './kept'
import { formatBytes, seasonOf, type UploadDraft, type UploadView } from './prepare'
import { UPLOAD_PRESENCE_MAX_FILES } from './limits'
import { checkFileName, checkSeriesName, episodeMarker } from './rules'

/** A file of a drop or of a chooser, with its path inside the folder it came from */
export interface DroppedFile<F> {
  file: F
  relativePath?: string
}

type DeviceFile = { name: string; size: number; lastModified: number }

/** An interrupted upload the server lists, with the name of its file on the device */
export interface InterruptedCandidate {
  view: UploadView
  /** Name kept in this browser when it was opened, else its name on the NAS */
  expectedName: string
}

export interface Triage<F> {
  /** The file of an interrupted upload: resumed from the bytes received */
  resume: Array<{ dropped: DroppedFile<F>; upload: UploadView }>
  /** Already in the queue of this page */
  queued: Array<DroppedFile<F>>
  /** To prepare as usual */
  fresh: Array<DroppedFile<F>>
}

/**
 * Sorts the files of a drop. An interrupted upload is matched once at most;
 * the same file dropped twice in one go is kept once.
 */
export function triageDropped<F extends DeviceFile>(
  files: ReadonlyArray<DroppedFile<F>>,
  context: { interrupted: readonly InterruptedCandidate[]; queued: readonly FileIdentity[] },
): Triage<F> {
  const triage: Triage<F> = { resume: [], queued: [], fresh: [] }
  const taken = new Set<string>()
  const seen: FileIdentity[] = []
  for (const dropped of files) {
    const identity = identityOf(dropped.file)
    if (seen.some((other) => sameFile(other, identity))) continue
    seen.push(identity)
    const match = context.interrupted.find((candidate) => !taken.has(candidate.view.id) && sameFile(identity, {
      deviceName: candidate.expectedName,
      size: candidate.view.size,
      lastModified: candidate.view.lastModified,
    }))
    if (match) {
      taken.add(match.view.id)
      triage.resume.push({ dropped, upload: match.view })
    } else if (context.queued.some((other) => sameFile(other, identity))) {
      triage.queued.push(dropped)
    } else {
      triage.fresh.push(dropped)
    }
  }
  return triage
}

// ─── Already on the NAS ─────────────────────────────────────────────────────

/** One file asked to POST /api/admin/uploads/present: the same fields as the opening, without size and date */
export type PresenceQuery =
  | { type: 'film'; fileName: string }
  | { type: 'episode'; fileName: string; season: number; seriesFolder: string }
  | { type: 'episode'; fileName: string; season: number; newSeriesName: string }

/** Most files asked in one request (the server refuses more) */
export const PRESENCE_MAX_FILES = UPLOAD_PRESENCE_MAX_FILES

/**
 * What to ask the server for a draft, or null when its destination cannot
 * be known yet (a name, a season or a series the server would refuse): the
 * opening will say why.
 */
export function presenceQuery(draft: Pick<UploadDraft, 'kind' | 'fileName' | 'season' | 'series'>): PresenceQuery | null {
  if (!checkFileName(draft.fileName).ok) return null
  if (draft.kind === 'film') return episodeMarker(draft.fileName) ? null : { type: 'film', fileName: draft.fileName }
  const season = seasonOf(draft)
  if (season === null) return null
  if (draft.series.mode === 'existing') return { type: 'episode', fileName: draft.fileName, season, seriesFolder: draft.series.folder }
  const name = checkSeriesName(draft.series.name)
  return name.ok ? { type: 'episode', fileName: draft.fileName, season, newSeriesName: name.value } : null
}

/** The answer of the server, read strictly: one boolean per file asked, or null */
export function readPresence(body: unknown, asked: number): boolean[] | null {
  const present = (body as { present?: unknown } | null)?.present
  if (!Array.isArray(present) || present.length !== asked || !present.every((value) => typeof value === 'boolean')) return null
  return present as boolean[]
}

// ─── Words ──────────────────────────────────────────────────────────────────

function names(list: readonly string[]): string {
  return list.map((name) => `« ${name} »`).join(', ')
}

/**
 * What the panel says of a drop once sorted, one sentence per case, in this
 * order: resumed, already sent, already in the queue. Empty when every file
 * is simply to send.
 */
export function triageNotes(outcome: {
  resumed: ReadonlyArray<{ name: string; received: number }>
  alreadySent: readonly string[]
  queued: readonly string[]
}): string[] {
  const notes: string[] = []
  const { resumed, alreadySent, queued } = outcome
  if (resumed.length === 1) {
    const [only] = resumed
    notes.push(`Envoi interrompu repris tout seul : « ${only.name} », à partir des ${formatBytes(only.received)} déjà reçus par le NAS.`)
  } else if (resumed.length > 1) {
    notes.push(`${resumed.length} envois interrompus repris tout seuls, à partir de ce que le NAS a déjà reçu : ${names(resumed.map((entry) => entry.name))}.`)
  }
  if (alreadySent.length === 1) {
    notes.push(`Déjà envoyé, écarté : ${names(alreadySent)} est déjà sur le NAS à sa destination.`)
  } else if (alreadySent.length > 1) {
    notes.push(`${alreadySent.length} fichiers déjà envoyés, écartés : ils sont déjà sur le NAS à leur destination (${names(alreadySent)}).`)
  }
  if (queued.length === 1) notes.push(`Déjà dans la file d'envoi : ${names(queued)}.`)
  else if (queued.length > 1) notes.push(`${queued.length} fichiers déjà dans la file d'envoi : ${names(queued)}.`)
  return notes
}
