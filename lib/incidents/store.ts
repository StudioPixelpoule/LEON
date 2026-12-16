/**
 * What the incidents module reads and writes (ALERTES-1), behind a narrow
 * interface so that the tests stand in for the database.
 *
 * Read and written with the service-role key only, on the server (the table
 * is closed to everybody else, SÉCURITÉ-BASE). Nothing here throws to the
 * caller except IncidentSetupMissing, when the migration is not applied yet.
 */

import { createSupabaseAdmin } from '@/lib/supabase'
import { titleText } from '@/lib/admin-people'
import { unicodeForms } from '@/lib/unicode-forms'
import { loadDisplayName } from '@/lib/email/recipients'
import { isMissingTable } from '@/lib/email/preferences'
import type { IncidentKind, IncidentSource } from './kinds'

/** How the title concerned is named by whoever reports the incident. */
export type TitleLookup =
  | { mediaId: string }
  | { episodeId: string }
  /** The path of the video, as a playback route received it */
  | { path: string }

/** A title of the catalogue, as kept on the incident. */
export interface IncidentTitle {
  kind: 'film' | 'episode'
  mediaId: string | null
  episodeId: string | null
  /** The series of an episode: its sheet is the one the email links to */
  seriesId: string | null
  /** « Dune », « Kaamelott (S1E3) » */
  label: string
}

export interface NewIncident {
  kind: IncidentKind
  source: IncidentSource
  userId: string | null
  title: IncidentTitle | null
  detail: string | null
}

export interface RecordedIncident {
  id: number
  /** The Toronto day the database gave the row, YYYY-MM-DD */
  day: string
  occurredAt: string
}

export type ClaimResult = 'claimed' | 'taken'

export interface IncidentStore {
  findTitle(lookup: TitleLookup): Promise<IncidentTitle | null>
  insert(incident: NewIncident): Promise<RecordedIncident>
  /** True when a row of this day, kind and title already carries an email. */
  emailedToday(day: string, kind: IncidentKind, titleKey: string): Promise<boolean>
  /** Rows of this day, kind and title (this one included). */
  countToday(day: string, kind: IncidentKind, titleKey: string): Promise<number>
  /** Mark this row emailed; « taken » when another row of the day already is. */
  claimEmail(id: number): Promise<ClaimResult>
  /** Undo the mark after a failed send, so that the next incident tries again. */
  releaseEmail(id: number): Promise<void>
  personName(userId: string): Promise<string | null>
}

/** Thrown while the table does not exist (migration not applied). */
export class IncidentSetupMissing extends Error {
  constructor() {
    super('incidents table missing')
    this.name = 'IncidentSetupMissing'
  }
}

/** « film:<id> », « episode:<id> » or '' : the key of the one-email-a-day rule. */
export function titleKeyOf(title: IncidentTitle | null): string {
  if (!title) return ''
  if (title.kind === 'film' && title.mediaId) return `film:${title.mediaId.toLowerCase()}`
  if (title.kind === 'episode' && title.episodeId) return `episode:${title.episodeId.toLowerCase()}`
  return ''
}

interface DatabaseError {
  code?: string
  message?: string
}

function check(error: DatabaseError | null): void {
  if (!error) return
  if (isMissingTable(error)) throw new IncidentSetupMissing()
  throw new Error(`database error ${error.code ?? 'unknown'}`)
}

interface FilmRow {
  id: string
  title: string | null
}

interface EpisodeRow {
  id: string
  series_id: string | null
  season_number: number | null
  episode_number: number | null
  series: { title: string | null } | Array<{ title: string | null }> | null
}

function filmTitle(row: FilmRow | undefined): IncidentTitle | null {
  if (!row?.id) return null
  return { kind: 'film', mediaId: row.id, episodeId: null, seriesId: null, label: row.title?.trim() || 'Film sans titre' }
}

function episodeTitle(row: EpisodeRow | undefined): IncidentTitle | null {
  if (!row?.id) return null
  const series = Array.isArray(row.series) ? row.series[0] : row.series
  const seriesName = series?.title?.trim() || 'Série sans titre'
  const numbered = typeof row.season_number === 'number' && typeof row.episode_number === 'number'
  return {
    kind: 'episode',
    mediaId: null,
    episodeId: row.id,
    seriesId: row.series_id,
    label: titleText({ title: seriesName, episode: numbered ? `S${row.season_number}E${row.episode_number}` : null }),
  }
}

const EPISODE_COLUMNS = 'id, series_id, season_number, episode_number, series:series_id(title)'
/** A path longer than this is no path of the catalogue: not looked up. */
const MAX_PATH_LENGTH = 1024

/** The store on LEON's database, with the service-role key. */
export function createSupabaseIncidentStore(): IncidentStore {
  const db = () => createSupabaseAdmin()

  return {
    async findTitle(lookup) {
      if ('mediaId' in lookup) {
        const { data, error } = await db().from('media').select('id, title').eq('id', lookup.mediaId).limit(1)
        if (error) throw new Error(`database error ${error.code ?? 'unknown'}`)
        return filmTitle((data ?? [])[0] as FilmRow | undefined)
      }
      if ('episodeId' in lookup) {
        const { data, error } = await db().from('episodes').select(EPISODE_COLUMNS).eq('id', lookup.episodeId).limit(1)
        if (error) throw new Error(`database error ${error.code ?? 'unknown'}`)
        return episodeTitle((data ?? [])[0] as unknown as EpisodeRow | undefined)
      }
      if (!lookup.path || lookup.path.length > MAX_PATH_LENGTH) return null
      // The stored path may be in another Unicode form than the one received
      const forms = unicodeForms(lookup.path)
      const [films, episodes] = await Promise.all([
        db().from('media').select('id, title').in('pcloud_fileid', forms).limit(1),
        db().from('episodes').select(EPISODE_COLUMNS).in('filepath', forms).limit(1),
      ])
      if (films.error) throw new Error(`database error ${films.error.code ?? 'unknown'}`)
      if (episodes.error) throw new Error(`database error ${episodes.error.code ?? 'unknown'}`)
      return filmTitle((films.data ?? [])[0] as FilmRow | undefined)
        ?? episodeTitle((episodes.data ?? [])[0] as unknown as EpisodeRow | undefined)
    },

    async insert(incident) {
      const { data, error } = await db()
        .from('incidents')
        .insert({
          kind: incident.kind,
          source: incident.source,
          user_id: incident.userId,
          media_id: incident.title?.mediaId ?? null,
          episode_id: incident.title?.episodeId ?? null,
          series_id: incident.title?.seriesId ?? null,
          title_label: incident.title?.label.slice(0, 300) ?? null,
          title_key: titleKeyOf(incident.title),
          detail: incident.detail,
        })
        .select('id, day, occurred_at')
        .single()
      check(error)
      const row = data as { id: number; day: string; occurred_at: string }
      return { id: row.id, day: row.day, occurredAt: row.occurred_at }
    },

    async emailedToday(day, kind, titleKey) {
      const { data, error } = await db()
        .from('incidents')
        .select('id')
        .eq('day', day)
        .eq('kind', kind)
        .eq('title_key', titleKey)
        .not('emailed_at', 'is', null)
        .limit(1)
      check(error)
      return (data ?? []).length > 0
    },

    async countToday(day, kind, titleKey) {
      const { count, error } = await db()
        .from('incidents')
        .select('id', { count: 'exact', head: true })
        .eq('day', day)
        .eq('kind', kind)
        .eq('title_key', titleKey)
      check(error)
      return count ?? 1
    },

    async claimEmail(id) {
      const { error } = await db().from('incidents').update({ emailed_at: new Date().toISOString() }).eq('id', id)
      // The partial unique index refuses a second emailed row of the day
      if (error?.code === '23505') return 'taken'
      check(error)
      return 'claimed'
    },

    async releaseEmail(id) {
      const { error } = await db().from('incidents').update({ emailed_at: null }).eq('id', id)
      check(error)
    },

    personName(userId) {
      return loadDisplayName(userId)
    },
  }
}
