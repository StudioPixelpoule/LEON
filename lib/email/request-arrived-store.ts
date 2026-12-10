/**
 * Reads and writes of « Ta demande est arrivée » (COURRIELS-3), on the
 * server only, with the service-role key: the film requests and their email
 * columns (supabase/migrations/20261211_media_requests_notify.sql), and the
 * few rows of the catalogue a request needs.
 *
 * Every write that moves a request is conditional (« only if it is still
 * pending », « only if nothing was reserved yet »): two checks running
 * together, or Lionel acting at the same moment, can never make a request
 * send two emails.
 *
 * Until the migration is applied, the database refuses the new columns:
 * RequestSetupMissing is thrown, and the check says so once and does nothing.
 */

import { createSupabaseAdmin } from '@/lib/supabase'
import { isPlayable } from '@/lib/availability'
import type { ArrivedTitle } from './request-arrived-email'
import type { Candidates, FilmCandidate, MatchKind, RequestMediaType, SeriesCandidate, TitleMatch } from './request-arrived-match'

export type NotifyStatus = 'sending' | 'sent' | 'refused' | 'skipped'
export type RequestStatus = 'pending' | 'added' | 'rejected'

/** A film request as the check reads it. */
export interface ArrivalRequest {
  id: string
  userId: string
  tmdbId: number | null
  mediaType: RequestMediaType
  title: string
  year: number | null
  posterUrl: string | null
  comment: string | null
  status: RequestStatus
  /** The last change of status (written by the admin route and by the check) */
  updatedAt: string | null
  matchedKind: MatchKind | null
  matchedId: string | null
  notifyStatus: NotifyStatus | null
  notifyClaimedAt: string | null
}

export interface NotifyOutcome {
  status: 'sent' | 'refused' | 'skipped'
  reason: string | null
  resendId: string | null
}

/** The requests and their email columns. */
export interface ArrivalStore {
  /** Pending requests that name a TMDB title */
  listPending(): Promise<ArrivalRequest[]>
  /** Added requests whose email is not sent yet (nothing reserved, or reserved and interrupted) */
  listToNotify(): Promise<ArrivalRequest[]>
  /** pending → added, with the title found. False when the request is no longer pending. */
  markFound(id: string, match: TitleMatch, now: Date): Promise<boolean>
  /** Remember the title found for an added request (added by Lionel) */
  setMatch(id: string, match: TitleMatch): Promise<void>
  /** Reserve the email before it leaves. False when it is already reserved or done. */
  claim(id: string, now: Date): Promise<boolean>
  /** Give the reservation back: nothing left (no Resend key, an account unreadable) */
  release(id: string): Promise<void>
  finish(id: string, outcome: NotifyOutcome, now: Date): Promise<void>
}

/** The catalogue rows the check needs. null when they cannot be read. */
export interface ArrivalCatalogue {
  candidates(tmdbIds: readonly number[]): Promise<Candidates | null>
  /** The title to show; null when it is gone or not watchable any more; 'error' when unreadable */
  title(match: TitleMatch): Promise<ArrivedTitle | null | 'error'>
}

/** The migration of COURRIELS-3 is not applied: the check does nothing. */
export class RequestSetupMissing extends Error {
  constructor() {
    super('media_requests email columns are missing')
    this.name = 'RequestSetupMissing'
  }
}

/** A database failure other than the missing columns. */
export class RequestStoreError extends Error {
  constructor(action: string, code: string) {
    super(`${action} failed: ${code}`)
    this.name = 'RequestStoreError'
  }
}

interface DatabaseError {
  code?: string
  message?: string
}

const NEW_COLUMNS = ['matched_kind', 'matched_id', 'notify_status', 'notify_reason', 'notify_claimed_at', 'notified_at', 'notify_resend_id']

/** PostgreSQL « undefined column » or PostgREST « not in the schema cache », about a column of COURRIELS-3. */
export function isMissingNotifyColumn(error: DatabaseError | null | undefined): boolean {
  if (!error?.code || !['42703', 'PGRST204'].includes(error.code)) return false
  return !error.message || NEW_COLUMNS.some((column) => error.message!.includes(column))
}

function check(action: string, error: DatabaseError | null): void {
  if (!error) return
  if (isMissingNotifyColumn(error)) throw new RequestSetupMissing()
  throw new RequestStoreError(action, error.code ?? 'unknown')
}

const REQUEST_COLUMNS = 'id, user_id, tmdb_id, media_type, title, year, poster_url, comment, status, updated_at, matched_kind, matched_id, notify_status, notify_claimed_at'

interface RequestRow {
  id: string
  user_id: string
  tmdb_id: number | null
  media_type: string | null
  title: string | null
  year: number | null
  poster_url: string | null
  comment: string | null
  status: string
  updated_at: string | null
  matched_kind: string | null
  matched_id: string | null
  notify_status: string | null
  notify_claimed_at: string | null
}

function toRequest(row: RequestRow): ArrivalRequest {
  return {
    id: row.id,
    userId: row.user_id,
    tmdbId: row.tmdb_id,
    mediaType: row.media_type === 'movie' || row.media_type === 'tv' ? row.media_type : null,
    title: row.title ?? '',
    year: row.year,
    posterUrl: row.poster_url,
    comment: row.comment,
    status: row.status as RequestStatus,
    updatedAt: row.updated_at,
    matchedKind: row.matched_kind === 'film' || row.matched_kind === 'series' ? row.matched_kind : null,
    matchedId: row.matched_id,
    notifyStatus: (row.notify_status as NotifyStatus | null) ?? null,
    notifyClaimedAt: row.notify_claimed_at,
  }
}

export function createSupabaseArrivalStore(): ArrivalStore {
  const supabase = createSupabaseAdmin()
  const table = () => supabase.from('media_requests')

  return {
    async listPending() {
      const { data, error } = await table()
        .select(REQUEST_COLUMNS)
        .eq('status', 'pending')
        .not('tmdb_id', 'is', null)
        .order('created_at')
      check('list pending', error)
      return ((data ?? []) as RequestRow[]).map(toRequest)
    },

    async listToNotify() {
      const { data, error } = await table()
        .select(REQUEST_COLUMNS)
        .eq('status', 'added')
        .or('notify_status.is.null,notify_status.eq.sending')
        .order('updated_at')
      check('list to notify', error)
      return ((data ?? []) as RequestRow[]).map(toRequest)
    },

    async markFound(id, match, now) {
      const { data, error } = await table()
        .update({ status: 'added', updated_at: now.toISOString(), matched_kind: match.kind, matched_id: match.id })
        .eq('id', id)
        .eq('status', 'pending')
        .select('id')
      check('mark found', error)
      return (data ?? []).length > 0
    },

    async setMatch(id, match) {
      const { error } = await table()
        .update({ matched_kind: match.kind, matched_id: match.id })
        .eq('id', id)
      check('set match', error)
    },

    async claim(id, now) {
      const { data, error } = await table()
        .update({ notify_status: 'sending', notify_claimed_at: now.toISOString() })
        .eq('id', id)
        .eq('status', 'added')
        .is('notify_status', null)
        .select('id')
      check('claim', error)
      return (data ?? []).length > 0
    },

    async release(id) {
      const { error } = await table()
        .update({ notify_status: null, notify_claimed_at: null })
        .eq('id', id)
        .eq('notify_status', 'sending')
      check('release', error)
    },

    async finish(id, outcome, now) {
      const { error } = await table()
        .update({
          notify_status: outcome.status,
          notify_reason: outcome.reason,
          notify_resend_id: outcome.resendId,
          notified_at: outcome.status === 'sent' ? now.toISOString() : null,
        })
        .eq('id', id)
      check('finish', error)
    },
  }
}

// ─── Catalogue ───────────────────────────────────────────────────────────────

/** `.in()` lists are cut in pieces of this size. */
const IDS_PER_REQUEST = 100

function yearOf(date: string | null | undefined): number | null {
  const year = date ? Number.parseInt(date.slice(0, 4), 10) : Number.NaN
  return Number.isFinite(year) ? year : null
}

function chunks<T>(items: readonly T[]): T[][] {
  const result: T[][] = []
  for (let start = 0; start < items.length; start += IDS_PER_REQUEST) result.push(items.slice(start, start + IDS_PER_REQUEST))
  return result
}

interface EpisodeRow {
  series_id: string | null
  season_number: number
}

export function createSupabaseArrivalCatalogue(): ArrivalCatalogue {
  const supabase = createSupabaseAdmin()

  /** Watchable episodes of these series, by series. null when unreadable. */
  async function playableEpisodes(seriesIds: readonly string[]): Promise<Map<string, EpisodeRow[]> | null> {
    const bySeries = new Map<string, EpisodeRow[]>()
    for (const ids of chunks(seriesIds)) {
      const { data, error } = await supabase
        .from('episodes')
        .select('series_id, season_number, is_transcoded')
        .in('series_id', ids)
        .eq('is_transcoded', true)
      if (error) {
        console.error(`[DB] request arrived: episodes unreadable: ${error.code ?? 'unknown'}`)
        return null
      }
      for (const row of (data ?? []) as Array<EpisodeRow & { is_transcoded: boolean | null }>) {
        if (!row.series_id || !isPlayable(row)) continue
        bySeries.set(row.series_id, [...(bySeries.get(row.series_id) ?? []), row])
      }
    }
    return bySeries
  }

  return {
    async candidates(tmdbIds) {
      if (tmdbIds.length === 0) return { films: [], series: [] }
      try {
        const films: FilmCandidate[] = []
        const series: SeriesCandidate[] = []
        for (const ids of chunks([...new Set(tmdbIds)])) {
          const [filmAnswer, seriesAnswer] = await Promise.all([
            supabase.from('media').select('id, tmdb_id, title, original_title, year, is_transcoded').in('tmdb_id', ids).order('created_at'),
            supabase.from('series').select('id, tmdb_id, title, original_title, first_air_date').in('tmdb_id', ids).order('created_at'),
          ])
          if (filmAnswer.error || seriesAnswer.error) {
            console.error(`[DB] request arrived: catalogue unreadable: ${(filmAnswer.error ?? seriesAnswer.error)?.code ?? 'unknown'}`)
            return null
          }
          for (const row of (filmAnswer.data ?? []) as Array<{ id: string; tmdb_id: number | null; title: string | null; original_title: string | null; year: number | null; is_transcoded: boolean | null }>) {
            films.push({ id: row.id, tmdbId: row.tmdb_id, title: row.title ?? '', originalTitle: row.original_title, year: row.year, playable: isPlayable(row) })
          }
          const seriesRows = (seriesAnswer.data ?? []) as Array<{ id: string; tmdb_id: number | null; title: string | null; original_title: string | null; first_air_date: string | null }>
          const episodes = await playableEpisodes(seriesRows.map((row) => row.id))
          if (!episodes) return null
          for (const row of seriesRows) {
            series.push({
              id: row.id,
              tmdbId: row.tmdb_id,
              title: row.title ?? '',
              originalTitle: row.original_title,
              year: yearOf(row.first_air_date),
              playableEpisodes: episodes.get(row.id)?.length ?? 0,
            })
          }
        }
        return { films, series }
      } catch (error) {
        console.error(`[DB] request arrived: catalogue unreadable: ${error instanceof Error ? error.name : 'unknown'}`)
        return null
      }
    },

    async title(match) {
      try {
        if (match.kind === 'film') {
          const { data, error } = await supabase
            .from('media')
            .select('id, title, year, poster_url, backdrop_url, overview, rating, formatted_runtime, is_transcoded')
            .eq('id', match.id)
            .maybeSingle()
          if (error) {
            console.error(`[DB] request arrived: film unreadable: ${error.code ?? 'unknown'}`)
            return 'error'
          }
          if (!data || !isPlayable(data)) return null
          return {
            kind: 'film',
            id: data.id,
            title: data.title ?? '',
            year: data.year,
            posterUrl: data.poster_url,
            backdropUrl: data.backdrop_url,
            overview: data.overview,
            rating: data.rating,
            runtime: data.formatted_runtime,
            seasons: null,
          }
        }

        const { data, error } = await supabase
          .from('series')
          .select('id, title, first_air_date, poster_url, backdrop_url, overview, rating')
          .eq('id', match.id)
          .maybeSingle()
        if (error) {
          console.error(`[DB] request arrived: series unreadable: ${error.code ?? 'unknown'}`)
          return 'error'
        }
        if (!data) return null
        const episodes = await playableEpisodes([data.id])
        if (!episodes) return 'error'
        const rows = episodes.get(data.id) ?? []
        if (rows.length === 0) return null
        return {
          kind: 'series',
          id: data.id,
          title: data.title ?? '',
          year: yearOf(data.first_air_date),
          posterUrl: data.poster_url,
          backdropUrl: data.backdrop_url,
          overview: data.overview,
          rating: data.rating,
          runtime: null,
          seasons: new Set(rows.map((row) => row.season_number)).size,
        }
      } catch (error) {
        console.error(`[DB] request arrived: title unreadable: ${error instanceof Error ? error.name : 'unknown'}`)
        return 'error'
      }
    },
  }
}

/**
 * A real title of the catalogue for the admin's sample email: one of the
 * latest watchable films and series that have a wide picture, drawn at
 * random so that two samples may differ. null when none can be read.
 */
export async function sampleArrivedTitle(random: () => number = Math.random): Promise<ArrivedTitle | null> {
  const supabase = createSupabaseAdmin()
  const catalogue = createSupabaseArrivalCatalogue()
  try {
    const [films, series] = await Promise.all([
      supabase.from('media').select('id').eq('is_transcoded', true)
        .like('backdrop_url', 'https://image.tmdb.org/%')
        .order('created_at', { ascending: false }).limit(4),
      supabase.from('series').select('id')
        .like('backdrop_url', 'https://image.tmdb.org/%')
        .order('created_at', { ascending: false }).limit(4),
    ])
    const matches: TitleMatch[] = [
      ...((films.data ?? []) as Array<{ id: string }>).map((row) => ({ kind: 'film' as const, id: row.id })),
      ...((series.data ?? []) as Array<{ id: string }>).map((row) => ({ kind: 'series' as const, id: row.id })),
    ]
    // Drawn without replacement until one is watchable (a series may have no watchable episode)
    while (matches.length > 0) {
      const [match] = matches.splice(Math.floor(random() * matches.length), 1)
      const title = await catalogue.title(match)
      if (title && title !== 'error') return title
    }
    return null
  } catch (error) {
    console.error(`[DB] request arrived sample: catalogue unreadable: ${error instanceof Error ? error.name : 'unknown'}`)
    return null
  }
}
