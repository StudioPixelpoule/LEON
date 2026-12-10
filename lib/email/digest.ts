/**
 * Content of the Friday digest (COURRIELS-2a): pure functions, no database,
 * no sending. They take a snapshot of the catalogue (lib/email/digest-data.ts
 * reads it) and decide what the email says.
 *
 * - The digest covers one week: from a Friday 17:00 to the next Friday 17:00,
 *   Toronto time, whatever the season (167 or 169 hours around a change of
 *   time).
 * - What is new: films that became watchable during the week (DISPONIBLE-1:
 *   available_at, else their arrival), new series (shown like a film), and
 *   new episodes of series already there, one entry per series.
 *   Only what can be played when the digest is built counts: a film or an
 *   episode still waiting for its conversion is left out.
 * - « À découvrir »: a few titles of the whole catalogue, well rated, with a
 *   poster, drawn at random from a seed so that a test gets the same draw.
 * - No new title, no digest.
 *
 * Since COURRIELS-2b the Friday send announces « what can be played and was
 * never announced » (lib/email/edition.ts computeProposal), not « what was
 * added this week »: collectNewArrivals() only describes one week, and the
 * week arithmetic below gives the Friday 17:00 of each edition.
 *
 * Dates of the catalogue are read as UTC: media.created_at carries its
 * offset, series and episodes store a timestamp without one, written in UTC
 * by the database.
 */

import { availableSince, parseAvailabilityDate } from '@/lib/availability'

/** The digest's time zone: Lionel's, and the one of the Friday 17:00 send. */
export const DIGEST_TIME_ZONE = 'America/Toronto'
/** Friday, as numbered by Date.getUTCDay() (Sunday 0). */
const DIGEST_WEEKDAY = 5
const DIGEST_HOUR = 17

/** How many titles « À découvrir » shows. */
export const DISCOVERY_COUNT = 3
/** « Plutôt bien notés »: TMDB rating, out of 10. Lowered only when too few titles reach it. */
export const DISCOVERY_MIN_RATING = 7.5
const DISCOVERY_FALLBACK_RATING = 7

// ─── Period ──────────────────────────────────────────────────────────────────

/** A digest week: start included, end excluded. */
export interface DigestPeriod {
  start: Date
  end: Date
}

interface LocalDate {
  year: number
  /** 1 to 12 */
  month: number
  day: number
}

interface LocalParts extends LocalDate {
  hour: number
  minute: number
  second: number
}

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: DIGEST_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
})

/** Wall-clock time in Toronto at this instant. */
function localParts(at: Date): LocalParts {
  const values: Record<string, number> = {}
  for (const part of partsFormatter.formatToParts(at)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value)
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  }
}

/** Minutes Toronto is ahead of UTC at this instant (-300 in winter, -240 in summer). */
function offsetMinutes(at: Date): number {
  const local = localParts(at)
  const asUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second)
  const exact = at.getTime() - at.getUTCMilliseconds()
  return Math.round((asUtc - exact) / 60_000)
}

/**
 * The instant at which Toronto's clock shows this date at this hour. Only for
 * hours a change of time never skips nor repeats (those happen at 2:00):
 * 0:00 and 17:00 are safe.
 */
function torontoWallClock(date: LocalDate, hour: number): Date {
  const wallClock = Date.UTC(date.year, date.month - 1, date.day, hour)
  const firstGuess = wallClock - offsetMinutes(new Date(wallClock)) * 60_000
  // The offset at the guess may differ from the offset at the answer near a change of time
  return new Date(wallClock - offsetMinutes(new Date(firstGuess)) * 60_000)
}

/** The instant at which Toronto's clock shows this date at 17:00. */
function fridayAtFive(date: LocalDate): Date {
  return torontoWallClock(date, DIGEST_HOUR)
}

/** Calendar arithmetic on a local date (no time zone involved). */
function addDays(date: LocalDate, days: number): LocalDate {
  const moved = new Date(Date.UTC(date.year, date.month - 1, date.day + days))
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() }
}

/** The Friday (local date) of the latest Friday 17:00, Toronto time, at or before this instant. */
function latestFriday(at: Date): LocalDate {
  const local = localParts(at)
  const weekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay()
  const friday = addDays(local, -((weekday - DIGEST_WEEKDAY + 7) % 7))
  // On a Friday before 17:00, the latest one is a week earlier
  return fridayAtFive(friday).getTime() > at.getTime() ? addDays(friday, -7) : friday
}

/**
 * The week a digest sent at this instant covers: it ends at the latest
 * Friday 17:00 (at or before `sentAt`) and starts on the Friday before.
 * The Friday send calls this a few moments after 17:00.
 */
export function digestPeriodEndingAt(sentAt: Date): DigestPeriod {
  const friday = latestFriday(sentAt)
  return { start: fridayAtFive(addDays(friday, -7)), end: fridayAtFive(friday) }
}

/**
 * The week under way at this instant: from the latest Friday 17:00 to the
 * next one. What the admin's « résumé de cette semaine » shows.
 */
export function currentDigestPeriod(now: Date): DigestPeriod {
  const friday = latestFriday(now)
  return { start: fridayAtFive(friday), end: fridayAtFive(addDays(friday, 7)) }
}

/** The latest Friday 17:00, Toronto time, at or before this instant: the send that is due. */
export function latestSendAt(now: Date): Date {
  return fridayAtFive(latestFriday(now))
}

/** The next Friday 17:00, Toronto time, strictly after this instant: the edition being prepared. */
export function nextSendAt(now: Date): Date {
  return fridayAtFive(addDays(latestFriday(now), 7))
}

/**
 * The end of the catch-up window of a Friday send: Sunday 0:00, Toronto
 * time. A send LEON missed at 17:00 (stopped, restarting) still leaves on
 * Friday evening or on Saturday, never later (COURRIELS-2b).
 */
export function catchUpDeadline(sendAt: Date): Date {
  return torontoWallClock(addDays(localParts(sendAt), 2), 0)
}

/**
 * A date of the catalogue, read as UTC when it carries no offset (series and
 * episodes). null when missing or unreadable.
 */
export function parseCatalogueDate(value: string | null | undefined): Date | null {
  return parseAvailabilityDate(value)
}

function within(period: DigestPeriod, date: Date | null): date is Date {
  return date !== null && date.getTime() >= period.start.getTime() && date.getTime() < period.end.getTime()
}

// ─── Catalogue snapshot ──────────────────────────────────────────────────────

/**
 * What the warm digest shows of a title besides its poster (COURRIELS-2c):
 * its wide picture, its TMDB summary, rating, length and genres. Optional
 * everywhere: an edition frozen before COURRIELS-2c carries none, and the
 * email then simply leaves them out.
 */
export interface TitleDetails {
  /** TMDB wide picture (backdrop), or null */
  backdropUrl?: string | null
  /** TMDB summary, French */
  overview?: string | null
  /** TMDB rating, out of 10 */
  rating?: number | null
  /** Length as the site shows it (« 1h 42min »); films only */
  runtime?: string | null
  /** TMDB genres, French, main one first */
  genres?: string[] | null
}

export interface CatalogueFilm {
  id: string
  title: string
  year: number | null
  /** TMDB poster, or null when the film has none */
  posterUrl: string | null
  rating: number | null
  /** media.created_at: when the file reached LEON */
  addedAt: string | null
  /** media.available_at: when it became watchable (DISPONIBLE-1); absent before the migration */
  availableAt?: string | null
  /** Watchable, by the one rule of lib/availability.ts (converted: media.is_transcoded) */
  playable: boolean
  /** Identified on TMDB: the Films page only shows these */
  identified: boolean
  /** media.tmdb_id: the same film after it was recreated in the database (COURRIELS-2b) */
  tmdbId?: number | null
  /** media.backdrop_url (COURRIELS-2c) */
  backdropUrl?: string | null
  /** media.overview (COURRIELS-2c) */
  overview?: string | null
  /** media.formatted_runtime (COURRIELS-2c) */
  runtime?: string | null
  /** media.genres (COURRIELS-2c) */
  genres?: string[] | null
}

export interface CatalogueSeries {
  id: string
  title: string
  year: number | null
  posterUrl: string | null
  rating: number | null
  /** series.created_at */
  addedAt: string | null
  /** series.tmdb_id: the same series after it was recreated in the database (COURRIELS-2b) */
  tmdbId?: number | null
  /** series.backdrop_url (COURRIELS-2c) */
  backdropUrl?: string | null
  /** series.overview (COURRIELS-2c) */
  overview?: string | null
  /** series.genres (COURRIELS-2c) */
  genres?: string[] | null
}

export interface CatalogueEpisode {
  seriesId: string
  season: number
  episode: number
  /** episodes.created_at: when the file reached LEON */
  addedAt: string | null
  /** episodes.available_at: when it became watchable (DISPONIBLE-1); absent before the migration */
  availableAt?: string | null
  /** Watchable, by the one rule of lib/availability.ts (converted: episodes.is_transcoded) */
  playable: boolean
}

export interface CatalogueSnapshot {
  films: CatalogueFilm[]
  series: CatalogueSeries[]
  episodes: CatalogueEpisode[]
}

// ─── New this week ───────────────────────────────────────────────────────────

/** A title of the catalogue, as an exclusion list names it. */
export interface TitleRef {
  kind: 'film' | 'series'
  id: string
}

interface EntryBase extends TitleDetails {
  id: string
  title: string
  year: number | null
  posterUrl: string | null
  /** Latest title behind this entry to become watchable (its arrival for a new series) */
  addedAt: Date
  /** Added by Lionel from the whole catalogue, not proposed as new (COURRIELS-2b) */
  pick?: boolean
}

export type DigestEntry =
  | (EntryBase & { kind: 'film' })
  /** A series added this week, shown like a film */
  | (EntryBase & { kind: 'series' })
  /** New episodes of a series that was already there, grouped */
  | (EntryBase & { kind: 'episodes'; seasons: number[]; episodeCount: number })

/** The catalogue title an entry stands for (a film, or a series). */
export function entryRef(entry: DigestEntry): TitleRef {
  return { kind: entry.kind === 'film' ? 'film' : 'series', id: entry.id }
}

function refKey(ref: TitleRef): string {
  return `${ref.kind}:${ref.id}`
}

/**
 * Since when a film or an episode can be watched (DISPONIBLE-1): its
 * availability time, else its arrival (before the migration, or not filled
 * yet). A film dropped on Monday and converted on Thursday counts from
 * Thursday.
 */
export function availableSinceOf(title: { availableAt?: string | null; addedAt: string | null }): Date | null {
  return availableSince({ available_at: title.availableAt, created_at: title.addedAt })
}

function byLatestFirst(a: DigestEntry, b: DigestEntry): number {
  return b.addedAt.getTime() - a.addedAt.getTime() || a.title.localeCompare(b.title, 'fr')
}

/** Series that can be played: at least one converted episode (as the Séries page shows them). */
function playableSeriesIds(episodes: CatalogueEpisode[]): Set<string> {
  return new Set(episodes.filter((episode) => episode.playable).map((episode) => episode.seriesId))
}

/**
 * Everything new and playable during the period, latest first:
 * - films that became watchable during the period, identified;
 * - series added during the period that have a playable episode;
 * - for each series added before the period, its new playable episodes, as
 *   one entry (the episodes of a new series do not count again).
 */
export function collectNewArrivals(catalogue: CatalogueSnapshot, period: DigestPeriod): DigestEntry[] {
  const entries: DigestEntry[] = []

  for (const film of catalogue.films) {
    const addedAt = availableSinceOf(film)
    if (!film.playable || !film.identified || !film.title.trim() || !within(period, addedAt)) continue
    entries.push({ kind: 'film', id: film.id, title: film.title, year: film.year, posterUrl: film.posterUrl, addedAt })
  }

  const playable = playableSeriesIds(catalogue.episodes)
  const seriesById = new Map(catalogue.series.map((series) => [series.id, series]))
  const newSeries = new Set<string>()

  for (const series of catalogue.series) {
    const addedAt = parseCatalogueDate(series.addedAt)
    if (!within(period, addedAt)) continue
    // Added this week: its episodes are part of it, whether playable yet or not
    newSeries.add(series.id)
    if (!playable.has(series.id) || !series.title.trim()) continue
    entries.push({ kind: 'series', id: series.id, title: series.title, year: series.year, posterUrl: series.posterUrl, addedAt })
  }

  const groups = new Map<string, { seasons: Set<number>; count: number; latest: Date }>()
  for (const episode of catalogue.episodes) {
    const addedAt = availableSinceOf(episode)
    if (!episode.playable || !within(period, addedAt) || newSeries.has(episode.seriesId)) continue
    const series = seriesById.get(episode.seriesId)
    // A series added after the period ends is not « already there »
    const seriesAddedAt = series ? parseCatalogueDate(series.addedAt) : null
    if (!series || !series.title.trim() || (seriesAddedAt && seriesAddedAt.getTime() >= period.end.getTime())) continue

    const group = groups.get(episode.seriesId) ?? { seasons: new Set<number>(), count: 0, latest: addedAt }
    group.seasons.add(episode.season)
    group.count += 1
    if (addedAt.getTime() > group.latest.getTime()) group.latest = addedAt
    groups.set(episode.seriesId, group)
  }

  for (const [seriesId, group] of Array.from(groups)) {
    const series = seriesById.get(seriesId) as CatalogueSeries
    entries.push({
      kind: 'episodes',
      id: series.id,
      title: series.title,
      year: series.year,
      posterUrl: series.posterUrl,
      addedAt: group.latest,
      seasons: Array.from(group.seasons).sort((a, b) => a - b),
      episodeCount: group.count,
    })
  }

  return entries.sort(byLatestFirst)
}

/** Send a digest only when something is new. */
export function shouldSendDigest(newArrivals: readonly DigestEntry[]): boolean {
  return newArrivals.length > 0
}

/** « 1, 2 et 3 » */
export function joinFrench(items: readonly string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`
}

/**
 * The line of a group of new episodes: « Saison 1 : 8 nouveaux épisodes »,
 * « Saisons 1 et 2 : 12 nouveaux épisodes », « Saison 3 : 1 nouvel épisode ».
 */
export function newEpisodesLine(seasons: readonly number[], episodeCount: number): string {
  const sorted = Array.from(new Set(seasons)).sort((a, b) => a - b)
  const label = sorted.length > 1 ? 'Saisons' : 'Saison'
  const episodes = episodeCount === 1 ? '1 nouvel épisode' : `${episodeCount} nouveaux épisodes`
  return `${label} ${joinFrench(sorted.map(String))} : ${episodes}`
}

/** The same, after the series' title: « OVNIs, saison 1 : 8 nouveaux épisodes ». */
export function newEpisodesSentence(title: string, seasons: readonly number[], episodeCount: number): string {
  const line = newEpisodesLine(seasons, episodeCount)
  return `${title}, ${line.charAt(0).toLowerCase()}${line.slice(1)}`
}

// ─── À découvrir ─────────────────────────────────────────────────────────────

export interface Discovery extends TitleDetails {
  kind: 'film' | 'series'
  id: string
  title: string
  year: number | null
  posterUrl: string
  rating: number
}

/** The details of a film, as an entry or a suggestion carries them (COURRIELS-2c). */
export function filmDetails(film: CatalogueFilm): TitleDetails {
  return {
    backdropUrl: film.backdropUrl ?? null,
    overview: film.overview ?? null,
    rating: film.rating,
    runtime: film.runtime ?? null,
    genres: film.genres ?? null,
  }
}

/** The details of a series (no length: it has episodes). */
export function seriesDetails(series: CatalogueSeries): TitleDetails {
  return {
    backdropUrl: series.backdropUrl ?? null,
    overview: series.overview ?? null,
    rating: series.rating,
    runtime: null,
    genres: series.genres ?? null,
  }
}

export interface DiscoveryOptions {
  /** Titles already in the digest (its new arrivals) */
  newArrivals: readonly DigestEntry[]
  /** Titles never to suggest, such as recent suggestions (COURRIELS-2b) */
  exclude?: readonly TitleRef[]
  /** Same seed, same catalogue: same draw */
  seed: string
  count?: number
}

/** 32-bit FNV-1a hash of a string: turns a seed into a number. */
function hashSeed(seed: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < seed.length; index++) {
    hash ^= seed.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** Mulberry32: a small seeded generator of numbers in [0, 1). */
function seededRandom(seed: string): () => number {
  let state = hashSeed(seed)
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const copy = [...items]
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1))
    ;[copy[index], copy[other]] = [copy[other], copy[index]]
  }
  return copy
}

/** The seed of a week's draw: the same for the admin's test and the Friday send. */
export function discoverySeed(period: DigestPeriod): string {
  return `digest:${period.end.toISOString()}`
}

/**
 * Titles to suggest under « À découvrir », drawn from the whole catalogue
 * (films and series that can be played): with a poster, not new this week,
 * not excluded, rated at least 7.5 on TMDB. When fewer than `count` titles
 * reach 7.5, the draw goes on among those rated at least 7. The order is the
 * draw's.
 */
export function pickDiscoveries(catalogue: CatalogueSnapshot, options: DiscoveryOptions): Discovery[] {
  const count = options.count ?? DISCOVERY_COUNT
  const left = new Set<string>([
    ...options.newArrivals.map((entry) => refKey(entryRef(entry))),
    ...(options.exclude ?? []).map(refKey),
  ])
  const playable = playableSeriesIds(catalogue.episodes)

  const candidates: Discovery[] = []
  for (const film of catalogue.films) {
    if (!film.playable || !film.identified || !film.posterUrl || film.rating === null || !film.title.trim()) continue
    candidates.push({ ...filmDetails(film), kind: 'film', id: film.id, title: film.title, year: film.year, posterUrl: film.posterUrl, rating: film.rating })
  }
  for (const series of catalogue.series) {
    if (!playable.has(series.id) || !series.posterUrl || series.rating === null || !series.title.trim()) continue
    candidates.push({ ...seriesDetails(series), kind: 'series', id: series.id, title: series.title, year: series.year, posterUrl: series.posterUrl, rating: series.rating })
  }

  // Sorted first, so that the draw does not depend on the order the database returned
  const eligible = candidates
    .filter((candidate) => !left.has(refKey(candidate)))
    .sort((a, b) => refKey(a).localeCompare(refKey(b)))

  const random = seededRandom(options.seed)
  const best = shuffled(eligible.filter((candidate) => candidate.rating >= DISCOVERY_MIN_RATING), random)
  const good = shuffled(
    eligible.filter((candidate) => candidate.rating >= DISCOVERY_FALLBACK_RATING && candidate.rating < DISCOVERY_MIN_RATING),
    random
  )
  return [...best, ...good].slice(0, Math.max(0, count))
}
