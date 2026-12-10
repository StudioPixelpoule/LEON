/**
 * Reads the catalogue for the Friday digest (COURRIELS-2a): films, series
 * and episodes, in pages, with the service-role key, on the server only.
 * Read only: nothing is written. The choices themselves are made by the pure
 * functions of lib/email/digest.ts and lib/email/edition.ts (COURRIELS-2b).
 * Since COURRIELS-2c it also reads what the warm layout shows: wide picture,
 * summary, length and genres. Since DISPONIBLE-1 it reads when films and
 * episodes became watchable (available_at), once the database has it.
 */

import { createSupabaseAdmin } from '@/lib/supabase'
import { isPlayable } from '@/lib/availability'
import { withAvailabilityColumn, type DatabaseError } from '@/lib/availability-store'
import type { CatalogueEpisode, CatalogueFilm, CatalogueSeries, CatalogueSnapshot } from './digest'

/** PostgREST answers at most 1,000 rows at a time: the episodes are read in pages. */
const PAGE_SIZE = 1000
/** A safety stop: 50,000 rows of one table is far beyond LEON's catalogue. */
const MAX_PAGES = 50

interface FilmRow {
  id: string
  title: string | null
  year: number | null
  poster_url: string | null
  rating: number | null
  created_at: string | null
  available_at?: string | null
  is_transcoded: boolean | null
  tmdb_id: number | null
  backdrop_url: string | null
  overview: string | null
  formatted_runtime: string | null
  genres: string[] | null
}

interface SeriesRow {
  id: string
  title: string | null
  first_air_date: string | null
  poster_url: string | null
  rating: number | null
  created_at: string | null
  tmdb_id: number | null
  backdrop_url: string | null
  overview: string | null
  genres: string[] | null
}

interface EpisodeRow {
  series_id: string | null
  season_number: number
  episode_number: number
  created_at: string | null
  available_at?: string | null
  is_transcoded: boolean | null
}

type PageQuery<T> = (from: number, to: number) => PromiseLike<{ data: T[] | null; error: DatabaseError | null }>

/** Every row of a query, page after page, in a stable order; the first error stops the reading. */
async function readPages<T>(query: PageQuery<T>): Promise<{ data: T[] | null; error: DatabaseError | null }> {
  const rows: T[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE
    const { data, error } = await query(from, from + PAGE_SIZE - 1)
    if (error || !data) return { data: null, error: error ?? { code: 'unknown' } }
    rows.push(...data)
    if (data.length < PAGE_SIZE) return { data: rows, error: null }
  }
  return { data: null, error: { code: 'too-many-rows' } }
}

/** The rows, or null (logged) when they cannot be read. */
function rowsOf<T>(table: string, { data, error }: { data: T[] | null; error: DatabaseError | null }): T[] | null {
  if (data && !error) return data
  if (error?.code === 'too-many-rows') {
    console.error(`[DB] digest: ${table} has more than ${MAX_PAGES * PAGE_SIZE} rows, read stopped`)
  } else {
    console.error(`[DB] digest: ${table} unreadable: ${error?.code ?? 'unknown'}`)
  }
  return null
}

/** Rows of a table that has available_at once migrated: read without it until then. */
async function readWithAvailability<T>(table: string, query: (withAvailability: boolean) => PageQuery<T>): Promise<T[] | null> {
  const { result } = await withAvailabilityColumn((withColumn) => readPages(query(withColumn)))
  return rowsOf(table, result)
}

function yearOf(date: string | null): number | null {
  const year = date ? Number.parseInt(date.slice(0, 4), 10) : Number.NaN
  return Number.isFinite(year) ? year : null
}

/** The whole catalogue as the digest sees it, or null when it cannot be read. */
export async function loadCatalogueSnapshot(): Promise<CatalogueSnapshot | null> {
  try {
    const supabase = createSupabaseAdmin()
    const availability = (withColumn: boolean) => (withColumn ? ', available_at' : '')
    const [films, series, episodes] = await Promise.all([
      readWithAvailability<FilmRow>('media', (withColumn) => (from, to) => supabase
        .from('media')
        .select(`id, title, year, poster_url, rating, created_at, is_transcoded, tmdb_id, backdrop_url, overview, formatted_runtime, genres${availability(withColumn)}`)
        .order('id')
        .range(from, to) as unknown as PromiseLike<{ data: FilmRow[] | null; error: DatabaseError | null }>),
      readPages<SeriesRow>((from, to) => supabase
        .from('series')
        .select('id, title, first_air_date, poster_url, rating, created_at, tmdb_id, backdrop_url, overview, genres')
        .order('id')
        .range(from, to)).then((result) => rowsOf('series', result)),
      readWithAvailability<EpisodeRow>('episodes', (withColumn) => (from, to) => supabase
        .from('episodes')
        .select(`series_id, season_number, episode_number, created_at, is_transcoded${availability(withColumn)}`)
        .order('id')
        .range(from, to) as unknown as PromiseLike<{ data: EpisodeRow[] | null; error: DatabaseError | null }>),
    ])
    if (!films || !series || !episodes) return null

    return {
      films: films.map((row): CatalogueFilm => ({
        id: row.id,
        title: row.title ?? '',
        year: row.year,
        posterUrl: row.poster_url,
        rating: row.rating,
        addedAt: row.created_at,
        ...(row.available_at !== undefined ? { availableAt: row.available_at } : {}),
        playable: isPlayable(row),
        identified: row.tmdb_id !== null,
        tmdbId: row.tmdb_id,
        backdropUrl: row.backdrop_url,
        overview: row.overview,
        runtime: row.formatted_runtime,
        genres: row.genres,
      })),
      series: series.map((row): CatalogueSeries => ({
        id: row.id,
        title: row.title ?? '',
        year: yearOf(row.first_air_date),
        posterUrl: row.poster_url,
        rating: row.rating,
        addedAt: row.created_at,
        tmdbId: row.tmdb_id,
        backdropUrl: row.backdrop_url,
        overview: row.overview,
        genres: row.genres,
      })),
      episodes: episodes
        .filter((row): row is EpisodeRow & { series_id: string } => row.series_id !== null)
        .map((row): CatalogueEpisode => ({
          seriesId: row.series_id,
          season: row.season_number,
          episode: row.episode_number,
          addedAt: row.created_at,
          ...(row.available_at !== undefined ? { availableAt: row.available_at } : {}),
          playable: isPlayable(row),
        })),
    }
  } catch (error) {
    console.error(`[DB] digest: catalogue unreadable: ${error instanceof Error ? error.name : 'unknown'}`)
    return null
  }
}
