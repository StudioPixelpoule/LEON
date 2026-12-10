/**
 * What the admin's Courriel screen asks of the digest (COURRIELS-2b), for the
 * routes of app/api/admin/email-digest. Server only.
 *
 * - The screen shows and edits the edition being prepared: the next Friday
 *   17:00 (Toronto time). An edition already due (leaving, sent) is never
 *   changed from here.
 * - Saving writes Lionel's choices; a title he removed is marked for good
 *   (« Revenir à la proposition de LEON » takes back the removals of this
 *   edition only). Choices equal to LEON's proposal are not kept, so the
 *   edition goes on being recomputed.
 * - The preview and « M'envoyer cet aperçu » write nothing: they show the
 *   draft as it stands on the screen, saved or not.
 * Every dependency (database, catalogue, accounts) is passed in.
 */

import { tmdbImageUrl, isTmdbImageUrl } from '@/lib/images/tmdb-image'
import type {
  DigestDraft,
  DigestScreenView,
  DiscoveryView,
  EditionEntryView,
  EditionSummaryView,
} from '@/lib/admin-email'
import {
  catchUpDeadline,
  latestSendAt,
  newEpisodesLine,
  nextSendAt,
  type CatalogueSnapshot,
  type Discovery,
  type TitleRef,
} from './digest'
import { buildDigestEmail, type DigestEmail } from './digest-email'
import { hasWidePicture } from './featured'
import type { DigestStore } from './edition-store'
import {
  ADDED_KEY_PATTERN,
  DIGEST_EPOCH,
  POSTPONE_LOOKBACK,
  carriedKeys,
  EMPTY_ADJUSTMENTS,
  ENTRY_KEY_PATTERN,
  announcedItems,
  composeEdition,
  computeProposal,
  isAdjusted,
  normalizeAdjustments,
  normalizeNote,
  summarizeMarks,
  type EditionEntry,
  type EditionRecord,
  type MarkRow,
} from './edition'

/** Small posters of the screen: TMDB's 92 px width, 2x for a 46 px thumbnail. */
const THUMBNAIL_WIDTH = 92
const HISTORY_LENGTH = 12
const MAX_KEYS = 300

export interface DigestAdminDeps {
  store: DigestStore
  loadCatalogue: () => Promise<CatalogueSnapshot | null>
  /** People the digest would reach now (recipients not unsubscribed); null when unknown */
  countRecipients: () => Promise<number | null>
}

export type AdminFailure =
  /** The draft is for a week that is no longer the one being prepared */
  | 'stale'
  /** The edition is leaving or has left: it cannot change */
  | 'frozen'
  /** The catalogue cannot be read */
  | 'unavailable'

export type AdminAnswer<T> = { ok: true; value: T } | { ok: false; failure: AdminFailure }

// ─── The draft sent by the screen ────────────────────────────────────────────

function keyList(value: unknown, pattern: RegExp): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_KEYS) return null
  if (!value.every((item) => typeof item === 'string' && pattern.test(item))) return null
  return Array.from(new Set(value as string[]))
}

function refList(value: unknown): TitleRef[] | null {
  if (!Array.isArray(value) || value.length > 3) return null
  const refs: TitleRef[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') return null
    const { kind, id } = item as { kind?: unknown; id?: unknown }
    if ((kind !== 'film' && kind !== 'series') || typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return null
    refs.push({ kind, id })
  }
  return refs
}

/** The draft of the screen, checked; null when anything is malformed (the note over 500 characters included). */
export function parseDraft(body: unknown): DigestDraft | null {
  if (!body || typeof body !== 'object') return null
  const raw = body as Record<string, unknown>
  if (typeof raw.sendAt !== 'string' || Number.isNaN(new Date(raw.sendAt).getTime())) return null
  const order = keyList(raw.order, ENTRY_KEY_PATTERN)
  const removed = keyList(raw.removed ?? [], ENTRY_KEY_PATTERN)
  // Titles held back for next week (COURRIELS-2c)
  const postponed = keyList(raw.postponed ?? [], ENTRY_KEY_PATTERN)
  const added = keyList(raw.added ?? [], ADDED_KEY_PATTERN)
  const discoveries = refList(raw.discoveries ?? [])
  const note = normalizeNote(raw.note)
  // « Le film de la semaine » (COURRIELS-2c): null or missing is LEON's choice
  const featured = raw.featured === undefined || raw.featured === null
    ? null
    : typeof raw.featured === 'string' && ENTRY_KEY_PATTERN.test(raw.featured) ? raw.featured : undefined
  if (!order || !removed || !postponed || !added || !discoveries || note === null || featured === undefined) return null
  return { sendAt: new Date(raw.sendAt).toISOString(), order, removed, added, discoveries, note, featured, postponed }
}

// ─── Views ───────────────────────────────────────────────────────────────────

function thumbnail(url: string | null): string | null {
  return url && isTmdbImageUrl(url) ? tmdbImageUrl(url, 'poster', THUMBNAIL_WIDTH) : null
}

function entryDetail(entry: EditionEntry): string | null {
  if (entry.kind === 'episodes') return newEpisodesLine(entry.seasons, entry.episodeCount)
  if (entry.kind === 'series') return entry.pick ? 'Série' : 'Nouvelle série'
  return null
}

function entryView(entry: EditionEntry, carried: ReadonlySet<string> = new Set()): EditionEntryView {
  return {
    key: entry.key,
    kind: entry.kind,
    id: entry.id,
    title: entry.title,
    year: entry.year,
    posterUrl: thumbnail(entry.posterUrl),
    detail: entryDetail(entry),
    pick: entry.pick === true,
    rating: typeof entry.rating === 'number' ? entry.rating : null,
    wide: hasWidePicture(entry.backdropUrl),
    ...(carried.has(entry.key) ? { carried: true } : {}),
  }
}

/** Titles postponed by the editions before `sendAt`, which come first in it. */
async function carriedFor(store: DigestStore, sendAt: Date): Promise<Set<string>> {
  return carriedKeys(await store.listEditions(new Date(sendAt.getTime() - 1), POSTPONE_LOOKBACK), sendAt)
}

function discoveryView(discovery: Discovery): DiscoveryView {
  return {
    kind: discovery.kind,
    id: discovery.id,
    title: discovery.title,
    year: discovery.year,
    posterUrl: thumbnail(discovery.posterUrl),
  }
}

function summaryView(edition: EditionRecord): EditionSummaryView {
  return {
    sendAt: edition.sendAt,
    status: edition.status,
    completedAt: edition.completedAt,
    titles: edition.frozen?.entries.length ?? 0,
    recipients: edition.recipientCount,
    sent: edition.sentCount,
    refused: edition.refusedCount,
  }
}

/** An edition without a row yet: LEON's proposal, nothing chosen. */
function blankEdition(sendAt: Date): EditionRecord {
  return {
    id: '',
    sendAt: sendAt.toISOString(),
    status: 'draft',
    adjustments: EMPTY_ADJUSTMENTS,
    note: '',
    frozen: null,
    recipientCount: null,
    sentCount: 0,
    refusedCount: 0,
    frozenAt: null,
    completedAt: null,
  }
}

/** Titles removed in this edition: one per film, one per series (its episodes together). */
export function removedTitleCount(rows: readonly MarkRow[], editionId: string): number {
  const titles = new Set<string>()
  for (const row of rows) {
    if (row.mark !== 'removed' || row.editionId !== editionId) continue
    titles.add(row.kind === 'film' ? `film:${row.dbKey}` : `series:${row.dbKey.split(':')[0]}`)
  }
  return titles.size
}

/** Everything the screen shows. */
export async function getDigestScreen(now: Date, deps: DigestAdminDeps): Promise<AdminAnswer<DigestScreenView>> {
  const { store } = deps
  const upcomingAt = nextSendAt(now)
  const [catalogue, rows, stored, recipients, history] = await Promise.all([
    deps.loadCatalogue(),
    store.listMarks(),
    store.getEdition(upcomingAt),
    deps.countRecipients(),
    store.listEditions(now, HISTORY_LENGTH),
  ])
  if (!catalogue) return { ok: false, failure: 'unavailable' }

  const edition = stored ?? blankEdition(upcomingAt)
  const marks = summarizeMarks(rows, upcomingAt)
  const carried = carriedKeys(history, upcomingAt)
  const composed = composeEdition(catalogue, marks, edition.adjustments, upcomingAt, new Set(), carried)
  const removedCount = stored ? removedTitleCount(rows, stored.id) : 0

  const latest = latestSendAt(now)
  let recent: EditionSummaryView | null = null
  if (latest.getTime() > DIGEST_EPOCH.getTime() && now.getTime() < catchUpDeadline(latest).getTime()) {
    const due = history.find((item) => item.sendAt === latest.toISOString())
    recent = due ? summaryView(due) : summaryView(blankEdition(latest))
  }

  return {
    ok: true,
    value: {
      setup: 'ready',
      now: now.toISOString(),
      edition: {
        sendAt: edition.sendAt,
        status: edition.status,
        adjusted: isAdjusted(edition.adjustments, edition.note) || removedCount > 0,
        note: edition.note,
        entries: composed.entries.map((entry) => entryView(entry, carried)),
        discoveries: composed.discoveries.map(discoveryView),
        removedCount,
        recipients,
        featured: edition.adjustments.featured,
        postponed: composed.postponed.map((entry) => entryView(entry, carried)),
      },
      recent,
      pool: composed.pool.map(discoveryView),
      history: history.filter((item) => item.status !== 'draft').map(summaryView),
    },
  }
}

// ─── Changes ─────────────────────────────────────────────────────────────────

/** The edition being prepared, when the draft names it and it can still change. */
async function editableEdition(now: Date, sendAt: string, store: DigestStore): Promise<AdminAnswer<EditionRecord>> {
  const upcomingAt = nextSendAt(now)
  if (sendAt !== upcomingAt.toISOString()) return { ok: false, failure: 'stale' }
  const edition = await store.ensureEdition(upcomingAt)
  if (edition.status !== 'draft' && edition.status !== 'suspended') return { ok: false, failure: 'frozen' }
  return { ok: true, value: edition }
}

/** « Enregistrer »: removals marked for good, then the choices kept. */
export async function saveDigestDraft(now: Date, draft: DigestDraft, deps: DigestAdminDeps): Promise<AdminAnswer<null>> {
  const { store } = deps
  const editable = await editableEdition(now, draft.sendAt, store)
  if (!editable.ok) return editable
  const edition = editable.value
  const sendAt = new Date(edition.sendAt)

  const catalogue = await deps.loadCatalogue()
  if (!catalogue) return { ok: false, failure: 'unavailable' }

  if (draft.removed.length > 0) {
    const proposal = computeProposal(catalogue, summarizeMarks(await store.listMarks(), sendAt))
    const removed = proposal.filter((entry) => draft.removed.includes(entry.key))
    await store.addMarks(edition.id, 'removed', announcedItems(removed))
  }

  const marks = summarizeMarks(await store.listMarks(), sendAt)
  const adjustments = normalizeAdjustments(catalogue, marks, {
    order: draft.order.filter((key) => !draft.removed.includes(key)),
    added: draft.added,
    discoveries: draft.discoveries,
    featured: draft.featured,
    postponed: draft.postponed.filter((key) => !draft.removed.includes(key)),
  }, sendAt, await carriedFor(store, sendAt))
  await store.saveChoices(edition.id, adjustments, draft.note)
  console.log(
    `[EMAIL] digest choices saved: edition=${edition.sendAt} removed=${draft.removed.length} `
    + `added=${adjustments.added.length} postponed=${adjustments.postponed.length} featured=${adjustments.featured ? 'chosen' : 'leon'}`
  )
  return { ok: true, value: null }
}

/** « Revenir à la proposition de LEON »: no choice, no word, removals of this edition taken back. */
export async function resetDigestDraft(now: Date, sendAt: string, deps: DigestAdminDeps): Promise<AdminAnswer<null>> {
  const editable = await editableEdition(now, sendAt, deps.store)
  if (!editable.ok) return editable
  await deps.store.saveChoices(editable.value.id, EMPTY_ADJUSTMENTS, '')
  await deps.store.deleteMarks(editable.value.id, 'removed')
  console.log(`[EMAIL] digest choices reset: edition=${editable.value.sendAt}`)
  return { ok: true, value: null }
}

/** « Suspendre cette semaine » / « Reprendre ». */
export async function setDigestSuspended(now: Date, sendAt: string, suspended: boolean, deps: DigestAdminDeps): Promise<AdminAnswer<null>> {
  const editable = await editableEdition(now, sendAt, deps.store)
  if (!editable.ok) return editable
  const edition = editable.value
  if (suspended) await deps.store.setStatus(edition.id, ['draft'], 'suspended')
  else await deps.store.setStatus(edition.id, ['suspended'], 'draft')
  console.log(`[EMAIL] digest ${suspended ? 'suspended' : 'resumed'}: edition=${edition.sendAt}`)
  return { ok: true, value: null }
}

// ─── Preview ─────────────────────────────────────────────────────────────────

export type DraftEmail = { empty: true } | { empty: false; email: DigestEmail; titles: number }

/**
 * The email of the draft as the screen shows it, saved or not. Nothing is
 * written. `unsubscribeToken`: an inert one for the preview, the
 * administrator's own for « M'envoyer cet aperçu ». `displayName`: the
 * administrator's, so the preview greets them as the digest will.
 */
export async function buildDraftEmail(
  now: Date,
  draft: DigestDraft,
  unsubscribeToken: string,
  deps: DigestAdminDeps,
  displayName: string | null = null
): Promise<AdminAnswer<DraftEmail>> {
  const upcomingAt = nextSendAt(now)
  if (draft.sendAt !== upcomingAt.toISOString()) return { ok: false, failure: 'stale' }

  const [catalogue, rows, carried] = await Promise.all([deps.loadCatalogue(), deps.store.listMarks(), carriedFor(deps.store, upcomingAt)])
  if (!catalogue) return { ok: false, failure: 'unavailable' }

  const composed = composeEdition(
    catalogue,
    summarizeMarks(rows, upcomingAt),
    { order: draft.order, added: draft.added, discoveries: draft.discoveries, featured: draft.featured, postponed: draft.postponed },
    upcomingAt,
    new Set(draft.removed),
    carried
  )
  if (composed.entries.length === 0) return { ok: true, value: { empty: true } }
  return {
    ok: true,
    value: {
      empty: false,
      titles: composed.entries.length,
      email: buildDigestEmail({
        newArrivals: composed.entries,
        discoveries: composed.discoveries,
        note: draft.note,
        featured: composed.featured,
        sendAt: upcomingAt,
        displayName,
        unsubscribeToken,
      }),
    },
  }
}
