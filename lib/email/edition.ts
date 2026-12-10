/**
 * The weekly edition of the Friday digest (COURRIELS-2b): pure functions, no
 * database, no clock, no sending.
 *
 * What the digest announces is no longer « what was added this week » but
 * « what can be played and was never announced »: a film added on a Tuesday
 * and converted the next Monday is announced the Friday after. No title is
 * ever missed nor announced twice. « Watchable » and « since when » follow
 * the one rule of lib/availability.ts (DISPONIBLE-1).
 *
 * - The starting point (DIGEST_EPOCH): only titles that became watchable
 *   since Friday 4 December 2026 at 17:00, Toronto time, count, so that the
 *   first digest does not announce the whole catalogue.
 * - Each edition remembers, as marks, the films, series and episodes it
 *   announced, its « À découvrir » titles and the titles Lionel removed. A
 *   mark names a title twice: by its id in the database and by its TMDB id,
 *   so that a title recreated in the database does not come back as new.
 * - Announced and « À découvrir » marks count only while their edition is
 *   leaving or has left: the titles of a week that was not sent (suspended,
 *   missed) wait for the next week. A removal counts for good.
 * - Lionel's choices (order, added titles, « À découvrir », a word) are kept
 *   as adjustments. Without any, the edition is LEON's proposal, recomputed
 *   each time. With some, his order is kept and titles that became
 *   available since are added after it.
 * - decideTick() says what the Friday timer must do at an instant.
 * - « Le film de la semaine » (COURRIELS-2c): LEON's choice by default
 *   (lib/email/featured.ts), Lionel's when he made one, kept with his other
 *   adjustments; the frozen edition remembers the title that was put forward.
 * - Postponed titles (COURRIELS-2c): Lionel can hold a new title back for a
 *   week. It leaves this edition without being marked (announced nor
 *   removed), so it stays « to announce »; the next editions read the
 *   postponements of the editions before them and put those titles first.
 *   An edition that was suspended or not sent keeps its postponements.
 */

import {
  availableSinceOf,
  catchUpDeadline,
  latestSendAt,
  parseCatalogueDate,
  pickDiscoveries,
  DISCOVERY_COUNT,
  filmDetails,
  seriesDetails,
  type CatalogueEpisode,
  type CatalogueFilm,
  type CatalogueSeries,
  type CatalogueSnapshot,
  type DigestEntry,
  type Discovery,
  type TitleDetails,
  type TitleRef,
} from './digest'
import { featureCandidate, resolveFeaturedKey } from './featured'

/**
 * Friday 4 December 2026, 17:00 in Toronto (standard time, UTC-5): titles
 * added before it are never announced, and the edition of that Friday itself
 * is never sent.
 */
export const DIGEST_EPOCH = new Date('2026-12-04T22:00:00Z')

/** « À découvrir »: a title suggested once is not suggested again for 8 weeks. */
export const DISCOVERY_COOLDOWN_WEEKS = 8
const WEEK_MS = 7 * 24 * 3_600_000

/** A word from Lionel: plain text, 500 characters at most. */
export const MAX_EDITION_NOTE_LENGTH = 500

/** Candidates sent to the admin screen for « Autre tirage ». */
export const DISCOVERY_POOL_SIZE = 30

// ─── Editions ────────────────────────────────────────────────────────────────

export type EditionStatus = 'draft' | 'sending' | 'sent' | 'nothing_new' | 'suspended' | 'missed'

/** Statuses whose announced and « À découvrir » titles count. */
const ANNOUNCING_STATUSES: ReadonlySet<EditionStatus> = new Set(['sending', 'sent'])

/** Lionel's choices for one edition. Empty: LEON's proposal. */
export interface EditionAdjustments {
  /** Keys of the new titles in Lionel's order; null while he has not reordered nor added anything */
  order: string[] | null
  /** Keys of titles he added from the catalogue (`film:<id>`, `series:<id>`) */
  added: string[]
  /** « À découvrir » as he chose it; null: LEON's draw */
  discoveries: TitleRef[] | null
  /** Key of the entry he put forward as « Le film de la semaine »; null: LEON's choice (COURRIELS-2c) */
  featured: string | null
  /** Keys of LEON's entries he held back for next week: left out now, first next time (COURRIELS-2c) */
  postponed: string[]
}

export const EMPTY_ADJUSTMENTS: EditionAdjustments = { order: null, added: [], discoveries: null, featured: null, postponed: [] }

/** How many earlier editions are read for their postponements: two months. */
export const POSTPONE_LOOKBACK = 8

/** An entry as kept in a frozen edition (dates as ISO strings), with its details since COURRIELS-2c. */
export interface FrozenEntry extends TitleDetails {
  kind: DigestEntry['kind']
  id: string
  title: string
  year: number | null
  posterUrl: string | null
  addedAt: string
  pick?: boolean
  seasons?: number[]
  episodeCount?: number
}

/** The content of an edition as it left: the same after a restart, and for the history. */
export interface FrozenEdition {
  entries: FrozenEntry[]
  discoveries: Discovery[]
  note: string
  /** Key of the entry put forward; null: none had a wide picture; missing: frozen before COURRIELS-2c */
  featured?: string | null
}

export interface EditionRecord {
  id: string
  /** The Friday 17:00 of the edition, ISO */
  sendAt: string
  status: EditionStatus
  adjustments: EditionAdjustments
  note: string
  frozen: FrozenEdition | null
  recipientCount: number | null
  sentCount: number
  refusedCount: number
  frozenAt: string | null
  completedAt: string | null
}

/** True when Lionel changed something in this edition. */
export function isAdjusted(adjustments: EditionAdjustments, note: string): boolean {
  return adjustments.order !== null
    || adjustments.added.length > 0
    || adjustments.discoveries !== null
    || adjustments.featured !== null
    || adjustments.postponed.length > 0
    || note.trim() !== ''
}

// ─── Marks ───────────────────────────────────────────────────────────────────

export type MarkKind = 'film' | 'series' | 'episode'
export type MarkType = 'announced' | 'discovery' | 'removed'

/** A title of the catalogue, named by its database id and, when known, its TMDB id. */
export interface TitleMark {
  kind: MarkKind
  dbKey: string
  tmdbKey: string | null
}

/** A mark as the database keeps it, with the edition it belongs to. */
export interface MarkRow extends TitleMark {
  mark: MarkType
  editionId: string
  editionStatus: EditionStatus
  editionSendAt: string
}

/** The keys a mark can be recognised by. */
function lookupKeys(mark: TitleMark): string[] {
  const keys = [`${mark.kind}|db|${mark.dbKey}`]
  if (mark.tmdbKey) keys.push(`${mark.kind}|tmdb|${mark.tmdbKey}`)
  return keys
}

/** A set of titles, recognised by either of their keys. */
export class MarkSet {
  private readonly keys = new Set<string>()

  constructor(marks: Iterable<TitleMark> = []) {
    for (const mark of Array.from(marks)) this.add(mark)
  }

  add(mark: TitleMark): void {
    for (const key of lookupKeys(mark)) this.keys.add(key)
  }

  has(mark: TitleMark): boolean {
    return lookupKeys(mark).some((key) => this.keys.has(key))
  }
}

export interface MarkSummary {
  /** Announced by an edition that left */
  announced: MarkSet
  /** Removed by Lionel, in any edition */
  removed: MarkSet
  /** Suggested under « À découvrir » by an edition that left within the last 8 weeks */
  recentDiscoveries: MarkSet
}

/**
 * What the marks mean for the edition of `sendAt`. Its own announced and
 * « À découvrir » marks never count (a sending interrupted before it began
 * writes them again); its own removals count. Pass `ignoreRemovalsOf` to
 * leave out the removals of one edition (« Revenir à la proposition »).
 */
export function summarizeMarks(rows: readonly MarkRow[], sendAt: Date, ignoreRemovalsOf?: string): MarkSummary {
  const announced = new MarkSet()
  const removed = new MarkSet()
  const recentDiscoveries = new MarkSet()
  const since = sendAt.getTime() - DISCOVERY_COOLDOWN_WEEKS * WEEK_MS
  const ownSendAt = sendAt.getTime()

  for (const row of rows) {
    if (row.mark === 'removed') {
      if (row.editionId !== ignoreRemovalsOf) removed.add(row)
      continue
    }
    const editionSendAt = new Date(row.editionSendAt).getTime()
    if (!ANNOUNCING_STATUSES.has(row.editionStatus) || editionSendAt === ownSendAt) continue
    if (row.mark === 'announced') announced.add(row)
    else if (editionSendAt >= since) recentDiscoveries.add(row)
  }
  return { announced, removed, recentDiscoveries }
}

export function filmMark(film: CatalogueFilm): TitleMark {
  return { kind: 'film', dbKey: film.id, tmdbKey: film.tmdbId ? String(film.tmdbId) : null }
}

export function seriesMark(series: CatalogueSeries): TitleMark {
  return { kind: 'series', dbKey: series.id, tmdbKey: series.tmdbId ? String(series.tmdbId) : null }
}

export function episodeMark(episode: CatalogueEpisode, series: CatalogueSeries | undefined): TitleMark {
  const numbers = `${episode.season}:${episode.episode}`
  return {
    kind: 'episode',
    dbKey: `${episode.seriesId}:${numbers}`,
    tmdbKey: series?.tmdbId ? `${series.tmdbId}:${numbers}` : null,
  }
}

// ─── Entries ─────────────────────────────────────────────────────────────────

/** An entry of the digest, with its key and the titles it stands for. */
export type EditionEntry = DigestEntry & {
  /** `film:<id>`, `series:<id>` (a new series) or `episodes:<seriesId>` (new episodes) */
  key: string
  /** What announcing (or removing) this entry marks */
  items: TitleMark[]
}

export const ENTRY_KEY_PATTERN = /^(film|series|episodes):[A-Za-z0-9-]{1,64}$/
/** Titles Lionel can add from the catalogue: a film or a series. */
export const ADDED_KEY_PATTERN = /^(film|series):[A-Za-z0-9-]{1,64}$/

export function entryKey(kind: DigestEntry['kind'], id: string): string {
  return `${kind}:${id}`
}

/**
 * Keys of the titles postponed by editions before `sendAt`, whatever became
 * of those editions (sent, suspended, missed, nothing new). A title announced
 * since is no longer proposed, so an old postponement does no harm.
 */
export function carriedKeys(previous: readonly Pick<EditionRecord, 'sendAt' | 'adjustments'>[], sendAt: Date): Set<string> {
  const keys = new Set<string>()
  for (const edition of previous) {
    if (new Date(edition.sendAt).getTime() >= sendAt.getTime()) continue
    for (const key of edition.adjustments.postponed) keys.add(key)
  }
  return keys
}

/** The proposal with the titles postponed before first, each group keeping its order. */
export function withCarriedFirst<T extends { key: string }>(proposal: readonly T[], carried: ReadonlySet<string>): T[] {
  return [...proposal.filter((entry) => carried.has(entry.key)), ...proposal.filter((entry) => !carried.has(entry.key))]
}

/** The catalogue title an entry stands for: `film:<id>` or `series:<id>`. */
function titleKey(entry: { kind: DigestEntry['kind']; id: string }): string {
  return entry.kind === 'film' ? `film:${entry.id}` : `series:${entry.id}`
}

function byLatestFirst(a: EditionEntry, b: EditionEntry): number {
  return b.addedAt.getTime() - a.addedAt.getTime() || a.title.localeCompare(b.title, 'fr')
}

function latest(dates: Array<Date | null>, fallback: Date): Date {
  let best: Date | null = null
  for (const date of dates) if (date && (!best || date.getTime() > best.getTime())) best = date
  return best ?? fallback
}

function onOrAfter(date: Date | null, since: Date): date is Date {
  return date !== null && date.getTime() >= since.getTime()
}

interface CatalogueIndex {
  films: Map<string, CatalogueFilm>
  series: Map<string, CatalogueSeries>
  /** Playable episodes of each series */
  playableEpisodes: Map<string, CatalogueEpisode[]>
}

function indexCatalogue(catalogue: CatalogueSnapshot): CatalogueIndex {
  const playableEpisodes = new Map<string, CatalogueEpisode[]>()
  for (const episode of catalogue.episodes) {
    if (!episode.playable) continue
    const list = playableEpisodes.get(episode.seriesId) ?? []
    list.push(episode)
    playableEpisodes.set(episode.seriesId, list)
  }
  return {
    films: new Map(catalogue.films.map((film) => [film.id, film])),
    series: new Map(catalogue.series.map((series) => [series.id, series])),
    playableEpisodes,
  }
}

function isShownFilm(film: CatalogueFilm): boolean {
  return film.playable && film.identified && film.title.trim() !== ''
}

function filmEntry(film: CatalogueFilm, pick: boolean): EditionEntry {
  return {
    ...filmDetails(film),
    kind: 'film',
    key: entryKey('film', film.id),
    id: film.id,
    title: film.title,
    year: film.year,
    posterUrl: film.posterUrl,
    addedAt: availableSinceOf(film) ?? DIGEST_EPOCH,
    ...(pick ? { pick: true } : {}),
    items: [filmMark(film)],
  }
}

function seriesEntry(series: CatalogueSeries, episodes: CatalogueEpisode[], pick: boolean): EditionEntry {
  const added = parseCatalogueDate(series.addedAt) ?? DIGEST_EPOCH
  return {
    ...seriesDetails(series),
    kind: 'series',
    key: entryKey('series', series.id),
    id: series.id,
    title: series.title,
    year: series.year,
    posterUrl: series.posterUrl,
    addedAt: pick ? added : latest(episodes.map(availableSinceOf), added),
    ...(pick ? { pick: true } : {}),
    // Announcing a series announces the episodes it has now; later ones come as new episodes
    items: [seriesMark(series), ...episodes.map((episode) => episodeMark(episode, series))],
  }
}

/**
 * LEON's proposal: everything that can be played, became watchable since the
 * starting point, and was neither announced nor removed. Latest available
 * first. « Watchable since » is the availability time of DISPONIBLE-1
 * (available_at), else the arrival of the file: a film dropped before the
 * starting point but converted after it is announced.
 *
 * - A film: converted, identified on TMDB, never announced.
 * - A series added since the starting point, never announced, with at least
 *   one playable episode: one entry, which carries its playable episodes.
 * - Otherwise, the playable episodes of a series added since the starting
 *   point and never announced: one entry per series (« new episodes »).
 */
export function computeProposal(catalogue: CatalogueSnapshot, marks: MarkSummary, since: Date = DIGEST_EPOCH): EditionEntry[] {
  const index = indexCatalogue(catalogue)
  const known = (mark: TitleMark) => marks.announced.has(mark) || marks.removed.has(mark)
  const entries: EditionEntry[] = []

  for (const film of catalogue.films) {
    if (!isShownFilm(film) || !onOrAfter(availableSinceOf(film), since) || known(filmMark(film))) continue
    entries.push(filmEntry(film, false))
  }

  for (const series of catalogue.series) {
    if (!series.title.trim()) continue
    const playable = (index.playableEpisodes.get(series.id) ?? [])
      .filter((episode) => !known(episodeMark(episode, series)))
    if (playable.length === 0) continue

    const isNewSeries = onOrAfter(parseCatalogueDate(series.addedAt), since) && !known(seriesMark(series))
    if (isNewSeries) {
      entries.push(seriesEntry(series, playable, false))
      continue
    }

    const fresh = playable.filter((episode) => onOrAfter(availableSinceOf(episode), since))
    if (fresh.length === 0) continue
    entries.push({
      ...seriesDetails(series),
      kind: 'episodes',
      key: entryKey('episodes', series.id),
      id: series.id,
      title: series.title,
      year: series.year,
      posterUrl: series.posterUrl,
      addedAt: latest(fresh.map(availableSinceOf), since),
      seasons: Array.from(new Set(fresh.map((episode) => episode.season))).sort((a, b) => a - b),
      episodeCount: fresh.length,
      items: fresh.map((episode) => episodeMark(episode, series)),
    })
  }

  return entries.sort(byLatestFirst)
}

/**
 * A title Lionel added from the catalogue (`film:<id>` or `series:<id>`), as
 * an entry, or null when it cannot be shown (unknown, not playable). A series
 * carries its playable episodes not yet announced.
 */
export function resolveAddedTitle(catalogue: CatalogueSnapshot, key: string, marks: MarkSummary): EditionEntry | null {
  if (!ADDED_KEY_PATTERN.test(key)) return null
  const index = indexCatalogue(catalogue)
  const [kind, id] = key.split(':') as ['film' | 'series', string]

  if (kind === 'film') {
    const film = index.films.get(id)
    return film && isShownFilm(film) ? filmEntry(film, true) : null
  }

  const series = index.series.get(id)
  const playable = index.playableEpisodes.get(id) ?? []
  if (!series || !series.title.trim() || playable.length === 0) return null
  const unannounced = playable.filter((episode) => !marks.announced.has(episodeMark(episode, series)))
  return seriesEntry(series, unannounced, true)
}

/**
 * Lionel's choices over LEON's proposal:
 * - untouched (no order, nothing added): the proposal itself;
 * - otherwise his order first, each key read again (an entry of the proposal
 *   with its current content, an added title from the catalogue), entries
 *   that are no longer there dropped; then the entries of the proposal he has
 *   not seen yet, latest first: titles that became available since.
 * The same title never appears twice (an added series already in the
 * proposal stays as the proposal shows it).
 */
export function mergeEntries(
  proposal: readonly EditionEntry[],
  adjustments: EditionAdjustments,
  resolveAdded: (key: string) => EditionEntry | null
): EditionEntry[] {
  if (adjustments.order === null && adjustments.added.length === 0) return [...proposal]

  const byKey = new Map(proposal.map((entry) => [entry.key, entry]))
  const byTitle = new Map(proposal.map((entry) => [titleKey(entry), entry]))
  const added = new Set(adjustments.added)
  const seenTitles = new Set<string>()
  const result: EditionEntry[] = []

  const push = (entry: EditionEntry) => {
    const title = titleKey(entry)
    if (seenTitles.has(title)) return
    seenTitles.add(title)
    result.push(entry)
  }

  const order = adjustments.order ?? []
  // Added titles missing from the order (an order saved before) go after it
  const wanted = [...order, ...adjustments.added.filter((key) => !order.includes(key))]
  for (const key of wanted) {
    const proposed = byKey.get(key)
    if (proposed) {
      push(proposed)
      continue
    }
    if (!added.has(key)) continue
    // A title Lionel added that LEON proposes as well (new episodes of that
    // series): the proposal's entry, in Lionel's place
    const alsoProposed = byTitle.get(key)
    const resolved = alsoProposed ?? resolveAdded(key)
    if (resolved) push(resolved)
  }
  for (const entry of proposal) if (!seenTitles.has(titleKey(entry))) push(entry)
  return result
}

// ─── À découvrir ─────────────────────────────────────────────────────────────

/** Every title that can be suggested, with a poster (rating may be missing for Lionel's own picks). */
function discoveryCandidates(catalogue: CatalogueSnapshot): Array<{ discovery: Discovery; mark: TitleMark }> {
  const index = indexCatalogue(catalogue)
  const candidates: Array<{ discovery: Discovery; mark: TitleMark }> = []
  for (const film of catalogue.films) {
    if (!isShownFilm(film) || !film.posterUrl) continue
    candidates.push({
      discovery: { ...filmDetails(film), kind: 'film', id: film.id, title: film.title, year: film.year, posterUrl: film.posterUrl, rating: film.rating ?? 0 },
      mark: filmMark(film),
    })
  }
  for (const series of catalogue.series) {
    if (!series.title.trim() || !series.posterUrl || !index.playableEpisodes.has(series.id)) continue
    candidates.push({
      discovery: { ...seriesDetails(series), kind: 'series', id: series.id, title: series.title, year: series.year, posterUrl: series.posterUrl, rating: series.rating ?? 0 },
      mark: seriesMark(series),
    })
  }
  return candidates
}

function refKey(ref: TitleRef): string {
  return `${ref.kind}:${ref.id}`
}

export interface DiscoveryChoice {
  /** The three titles of the edition */
  discoveries: Discovery[]
  /** LEON's draw, longer, for « Autre tirage » on the admin screen */
  pool: Discovery[]
  /** What LEON would show without Lionel's choice */
  proposed: Discovery[]
}

/** Titles the draw leaves out. */
export interface MarkLookup {
  has(mark: TitleMark): boolean
}

/**
 * « À découvrir » of an edition: Lionel's choice when he made one (titles
 * still in the catalogue and not among the new ones), completed by LEON's
 * draw; otherwise LEON's draw. The draw leaves out the new titles and
 * `avoid` (what was suggested in the last 8 weeks, what Lionel removed), and
 * is the same for the same week.
 */
export function chooseDiscoveries(
  catalogue: CatalogueSnapshot,
  entries: readonly EditionEntry[],
  chosen: readonly TitleRef[] | null,
  avoid: MarkLookup,
  seed: string
): DiscoveryChoice {
  const candidates = discoveryCandidates(catalogue)
  const recent = candidates.filter((candidate) => avoid.has(candidate.mark)).map((candidate) => candidate.discovery)
  const entryTitles = new Set(entries.map(titleKey))

  const pool = pickDiscoveries(catalogue, {
    newArrivals: entries,
    exclude: recent,
    seed,
    count: DISCOVERY_POOL_SIZE,
  })
  const proposed = pool.slice(0, DISCOVERY_COUNT)
  if (chosen === null) return { discoveries: proposed, pool, proposed }

  const byKey = new Map(candidates.map((candidate) => [refKey(candidate.discovery), candidate.discovery]))
  const discoveries: Discovery[] = []
  const used = new Set<string>()
  for (const ref of chosen.slice(0, DISCOVERY_COUNT)) {
    const key = refKey(ref)
    const discovery = byKey.get(key)
    if (!discovery || used.has(key) || entryTitles.has(key)) continue
    used.add(key)
    discoveries.push(discovery)
  }
  // A chosen title gone from the catalogue (or now new) is replaced by the draw
  for (const discovery of pool) {
    if (discoveries.length >= DISCOVERY_COUNT) break
    if (used.has(refKey(discovery))) continue
    used.add(refKey(discovery))
    discoveries.push(discovery)
  }
  return { discoveries, pool, proposed }
}

/** The marks of « À découvrir » titles, to remember them. */
export function discoveryMarks(catalogue: CatalogueSnapshot, discoveries: readonly Discovery[]): TitleMark[] {
  const index = indexCatalogue(catalogue)
  const marks: TitleMark[] = []
  for (const discovery of discoveries) {
    if (discovery.kind === 'film') {
      const film = index.films.get(discovery.id)
      if (film) marks.push(filmMark(film))
    } else {
      const series = index.series.get(discovery.id)
      if (series) marks.push(seriesMark(series))
    }
  }
  return marks
}

// ─── The whole edition ───────────────────────────────────────────────────────

export interface ComposedEdition {
  /** LEON's proposal, without Lionel's choices (titles postponed before first, this week's postponed left out) */
  proposal: EditionEntry[]
  /** Entries Lionel held back for next week */
  postponed: EditionEntry[]
  /** Keys of the titles postponed by an earlier edition */
  carried: ReadonlySet<string>
  /** What the email will announce, in order */
  entries: EditionEntry[]
  discoveries: Discovery[]
  pool: Discovery[]
  /** Key of the entry put forward as « Le film de la semaine », null when none has a wide picture */
  featured: string | null
  /** True when the edition, as composed, equals LEON's proposal */
  matchesProposal: boolean
}

/** The entry put forward among these: Lionel's choice when it can be shown, else LEON's. */
export function featuredEntryKey(entries: readonly DigestEntry[], chosen: string | null): string | null {
  return resolveFeaturedKey(entries.map(featureCandidate), chosen)
}

/** What « À découvrir » never draws: suggested in the last 8 weeks, or removed by Lionel. */
function avoidInDraw(marks: MarkSummary, unsaved: MarkSet = new MarkSet()): MarkLookup {
  return { has: (mark) => marks.recentDiscoveries.has(mark) || marks.removed.has(mark) || unsaved.has(mark) }
}

/** The seed of an edition's « À découvrir » draw: the same for the admin's preview and the Friday send. */
export function editionSeed(sendAt: Date): string {
  return `digest:${sendAt.toISOString()}`
}

/** What is left out of an edition: removed on the screen and not saved yet, or postponed. */
function leftOut(everything: readonly EditionEntry[], excludeKeys: ReadonlySet<string>, postponed: ReadonlySet<string>) {
  const out = (entry: EditionEntry) => excludeKeys.has(entry.key) || postponed.has(entry.key)
  return {
    proposal: everything.filter((entry) => !out(entry)),
    postponed: everything.filter((entry) => postponed.has(entry.key) && !excludeKeys.has(entry.key)),
    // Left out of « À découvrir » too: they are new titles, announced later or never
    unsaved: new MarkSet(everything.filter(out).flatMap((entry) => entry.items)),
  }
}

/**
 * LEON's proposal and Lionel's choices, put together: what the email of
 * `sendAt` says. `excludeKeys`: entries of the proposal Lionel removed and
 * has not saved yet (the admin's preview). `carried`: titles postponed by
 * earlier editions (carriedKeys), put first.
 */
export function composeEdition(
  catalogue: CatalogueSnapshot,
  marks: MarkSummary,
  adjustments: EditionAdjustments,
  sendAt: Date,
  excludeKeys: ReadonlySet<string> = new Set(),
  carried: ReadonlySet<string> = new Set()
): ComposedEdition {
  const everything = withCarriedFirst(computeProposal(catalogue, marks), carried)
  const { proposal, postponed, unsaved } = leftOut(everything, excludeKeys, new Set(adjustments.postponed))
  const entries = mergeEntries(proposal, adjustments, (key) => resolveAddedTitle(catalogue, key, marks))
  const choice = chooseDiscoveries(catalogue, entries, adjustments.discoveries, avoidInDraw(marks, unsaved), editionSeed(sendAt))
  const sameEntries = entries.length === proposal.length && entries.every((entry, i) => entry.key === proposal[i].key)
  const sameDiscoveries = adjustments.discoveries === null
  return {
    proposal,
    postponed,
    carried,
    entries,
    discoveries: choice.discoveries,
    pool: choice.pool,
    // A postponed title is not among the entries: it cannot be put forward this week
    featured: featuredEntryKey(entries, adjustments.featured),
    matchesProposal: sameEntries && sameDiscoveries && adjustments.featured === null && postponed.length === 0,
  }
}

/**
 * Lionel's choices as they should be stored: an order equal to the proposal
 * and nothing added is no adjustment (the edition stays recomputed), and
 * « À découvrir » equal to LEON's draw neither. « Le film de la semaine » is
 * kept only when it names one of the new titles, with a wide picture, other
 * than the one LEON would put forward. A postponement is kept only for an
 * entry LEON proposes.
 */
export function normalizeAdjustments(
  catalogue: CatalogueSnapshot,
  marks: MarkSummary,
  wanted: EditionAdjustments,
  sendAt: Date,
  carried: ReadonlySet<string> = new Set()
): EditionAdjustments {
  const everything = withCarriedFirst(computeProposal(catalogue, marks), carried)
  const knownKeys = new Set(everything.map((entry) => entry.key))
  const postponed = Array.from(new Set(wanted.postponed.filter((key) => ENTRY_KEY_PATTERN.test(key) && knownKeys.has(key))))
  const { proposal, unsaved } = leftOut(everything, new Set(), new Set(postponed))
  const added = Array.from(new Set(wanted.added.filter((key) => ADDED_KEY_PATTERN.test(key))))
  let order = wanted.order === null
    ? null
    : Array.from(new Set(wanted.order.filter((key) => ENTRY_KEY_PATTERN.test(key) && !postponed.includes(key))))
  if (order !== null && added.length === 0) {
    const proposedKeys = proposal.map((entry) => entry.key)
    const inProposal = order.filter((key) => proposedKeys.includes(key))
    if (inProposal.length === proposedKeys.length && inProposal.every((key, i) => key === proposedKeys[i])) order = null
  }

  const entries = mergeEntries(proposal, { ...EMPTY_ADJUSTMENTS, order, added }, (key) => resolveAddedTitle(catalogue, key, marks))

  let featured = wanted.featured !== null && ENTRY_KEY_PATTERN.test(wanted.featured) ? wanted.featured : null
  if (featured !== null) {
    const candidates = entries.map(featureCandidate)
    const shown = candidates.some((candidate) => candidate.key === featured && candidate.wide)
    if (!shown || resolveFeaturedKey(candidates, null) === featured) featured = null
  }

  let discoveries = wanted.discoveries
  if (discoveries !== null) {
    const draw = chooseDiscoveries(catalogue, entries, null, avoidInDraw(marks, unsaved), editionSeed(sendAt)).proposed
    const same = draw.length === discoveries.length && draw.every((d, i) => refKey(d) === refKey(discoveries![i]))
    if (same) discoveries = null
  }
  return { order, added, discoveries, featured, postponed }
}

/** The details an entry carries, as kept in a frozen edition. */
function detailsOf(entry: TitleDetails): TitleDetails {
  return {
    backdropUrl: entry.backdropUrl ?? null,
    overview: entry.overview ?? null,
    rating: entry.rating ?? null,
    runtime: entry.runtime ?? null,
    genres: entry.genres ?? null,
  }
}

/** The entry as kept in a frozen edition. */
export function freezeEntry(entry: EditionEntry): FrozenEntry {
  return {
    ...detailsOf(entry),
    kind: entry.kind,
    id: entry.id,
    title: entry.title,
    year: entry.year,
    posterUrl: entry.posterUrl,
    addedAt: entry.addedAt.toISOString(),
    ...(entry.pick ? { pick: true } : {}),
    ...(entry.kind === 'episodes' ? { seasons: entry.seasons, episodeCount: entry.episodeCount } : {}),
  }
}

/** A frozen entry back to an entry of the email. */
export function thawEntry(entry: FrozenEntry): DigestEntry {
  const base = {
    ...detailsOf(entry),
    id: entry.id,
    title: entry.title,
    year: entry.year,
    posterUrl: entry.posterUrl,
    addedAt: new Date(entry.addedAt),
    ...(entry.pick ? { pick: true } : {}),
  }
  if (entry.kind === 'episodes') {
    return { ...base, kind: 'episodes', seasons: entry.seasons ?? [], episodeCount: entry.episodeCount ?? 0 }
  }
  return { ...base, kind: entry.kind }
}

/** Every title the entries stand for, once. */
export function announcedItems(entries: readonly EditionEntry[]): TitleMark[] {
  const seen = new Set<string>()
  const items: TitleMark[] = []
  for (const entry of entries) {
    for (const item of entry.items) {
      const key = `${item.kind}|${item.dbKey}`
      if (seen.has(key)) continue
      seen.add(key)
      items.push(item)
    }
  }
  return items
}

// ─── A word from Lionel ──────────────────────────────────────────────────────

/**
 * The note as it is kept: plain text, line breaks as \n, no other control
 * character, trimmed. null when longer than 500 characters.
 */
export function normalizeNote(value: unknown): string | null {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return null
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim()
  return Array.from(text).length <= MAX_EDITION_NOTE_LENGTH ? text : null
}

// ─── The Friday timer ────────────────────────────────────────────────────────

export type TickAction =
  /** Nothing to do */
  | { kind: 'idle' }
  /** The edition is due and not frozen yet: freeze it, then send it */
  | { kind: 'freeze'; sendAt: Date }
  /** The edition was leaving when LEON stopped: go on */
  | { kind: 'resume'; sendAt: Date }
  /** The edition was leaving and its window is over: close it with what left */
  | { kind: 'close'; sendAt: Date }
  /** The edition was never sent and its window is over: mark it missed */
  | { kind: 'miss'; sendAt: Date }

/**
 * What the timer must do at `now`, given the edition of the latest Friday
 * 17:00 (null when it has no row yet).
 *
 * - Before 17:00 on a Friday, the latest Friday is the week before: idle.
 * - From 17:00 the edition is due. If LEON was off at 17:00, it leaves when
 *   LEON restarts, on Friday evening or on Saturday; from Sunday 0:00 it is
 *   missed, and its titles wait for the next week.
 * - The edition of the starting Friday (4 December 2026) is never sent.
 */
export function decideTick(now: Date, edition: Pick<EditionRecord, 'status'> | null): TickAction {
  const sendAt = latestSendAt(now)
  if (sendAt.getTime() <= DIGEST_EPOCH.getTime()) return { kind: 'idle' }
  const open = now.getTime() < catchUpDeadline(sendAt).getTime()
  const status = edition?.status ?? 'draft'

  if (status === 'draft') return open ? { kind: 'freeze', sendAt } : { kind: 'miss', sendAt }
  if (status === 'sending') return open ? { kind: 'resume', sendAt } : { kind: 'close', sendAt }
  return { kind: 'idle' }
}
