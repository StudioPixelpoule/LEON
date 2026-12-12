/**
 * Second step of the admin catch-up: a new TMDB search for the films without
 * a poster, by the rule of the Médiathèque's "Sans affiche" list
 * (MISSING_POSTER_FILTER, lib/admin-library.ts).
 *
 * Only fills: a value already in the record (a title or a poster chosen by an
 * admin, for instance) is never replaced, and nothing is ever removed.
 */

import path from 'path'
import { MISSING_POSTER_FILTER } from '@/lib/admin-library'
import { getTMDBImageUrl, getYearFromDate, type TMDBMovie } from '@/lib/tmdb'
import { sanitizeFilename } from '@/lib/media-recognition/filenameSanitizer'

/** Fields taken from TMDB when the record has none */
const FILLED_FIELDS = [
  'original_title', 'year', 'duration', 'formatted_runtime', 'backdrop_url', 'overview', 'genres',
  'movie_cast', 'release_date', 'rating', 'vote_count', 'tagline', 'director', 'trailer_url',
] as const

type FilledField = (typeof FILLED_FIELDS)[number]

/** A film of the catalogue without a poster, as this step reads it */
export interface PosterlessFilm extends Partial<Record<FilledField, unknown>> {
  id: string
  title: string | null
  pcloud_fileid: string | null
  tmdb_id: number | null
  poster_url: string | null
}

/** What this step writes on a film: only fields that were empty */
export type FilmPatch = Partial<Record<FilledField | 'poster_url' | 'tmdb_id', unknown>>

/** The part of the database this step uses (narrow, so tests can stand in for it) */
export interface PosterStore {
  /** Every film without a poster, read in full before anything is written */
  listFilmsWithoutPoster(): Promise<PosterlessFilm[]>
  /** Write the patch on the film; never removes anything */
  fillFilm(id: string, patch: FilmPatch): Promise<void>
}

/** The part of TMDB this step uses */
export interface PosterTmdb {
  details(tmdbId: number): Promise<TMDBMovie | null>
  search(title: string, year?: number): Promise<TMDBMovie[]>
}

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)
}

function lacksRealPoster(posterUrl: string | null): boolean {
  return !posterUrl || posterUrl.includes('placeholder')
}

/** What TMDB knows of a film, in the columns of the catalogue (as the automatic import writes them) */
function tmdbFields(details: TMDBMovie): Record<FilledField, unknown> {
  const runtime = details.runtime
  const trailer = details.videos?.results?.find(v => v.type === 'Trailer' && v.site === 'YouTube')
  return {
    original_title: details.original_title || null,
    year: details.release_date ? getYearFromDate(details.release_date) : null,
    duration: runtime || null,
    formatted_runtime: runtime ? `${Math.floor(runtime / 60)}h ${runtime % 60}min` : null,
    backdrop_url: getTMDBImageUrl(details.backdrop_path || null, 'original'),
    overview: details.overview || null,
    genres: details.genres?.map(g => g.name) || null,
    movie_cast: details.credits?.cast || null,
    release_date: details.release_date || null,
    rating: details.vote_average || null,
    vote_count: details.vote_count || null,
    tagline: details.tagline || null,
    director: details.credits?.crew?.find(c => c.job === 'Director')?.name || null,
    trailer_url: trailer?.key ? `https://www.youtube.com/watch?v=${trailer.key}` : null,
  }
}

/**
 * What to write on a film from what TMDB found: only its empty fields, the
 * poster only when it has no real one. null when there is nothing to write.
 */
export function posterPatch(film: PosterlessFilm, details: TMDBMovie): FilmPatch | null {
  const patch: FilmPatch = {}
  const poster = getTMDBImageUrl(details.poster_path || null, 'w500')
  if (poster && lacksRealPoster(film.poster_url)) patch.poster_url = poster
  if (!film.tmdb_id) patch.tmdb_id = details.id

  const found = tmdbFields(details)
  for (const field of FILLED_FIELDS) {
    if (isEmpty(film[field]) && !isEmpty(found[field])) patch[field] = found[field]
  }
  return Object.keys(patch).length > 0 ? patch : null
}

/** The film on TMDB: by its TMDB id when it has one, else by the name of its file */
async function findOnTmdb(film: PosterlessFilm, tmdb: PosterTmdb): Promise<TMDBMovie | null> {
  if (film.tmdb_id) return tmdb.details(film.tmdb_id)
  const name = film.pcloud_fileid ? path.basename(film.pcloud_fileid) : film.title
  if (!name) return null
  const { cleanName, year } = sanitizeFilename(name)
  const results = await tmdb.search(cleanName, year ?? undefined)
  return results.length > 0 ? tmdb.details(results[0].id) : null
}

/**
 * Search TMDB again for every film without a poster. A film that fails is
 * logged and skipped. Returns how many films got a poster.
 */
export async function searchMissingPosters(store: PosterStore, tmdb: PosterTmdb): Promise<number> {
  const films = await store.listFilmsWithoutPoster()
  let postersFound = 0

  for (const film of films) {
    try {
      const details = await findOnTmdb(film, tmdb)
      const patch = details ? posterPatch(film, details) : null
      if (!patch) continue
      await store.fillFilm(film.id, patch)
      if (patch.poster_url) postersFound++
    } catch (error) {
      console.warn(`[CATCH-UP] TMDB search failed for "${film.title ?? film.id}":`, error instanceof Error ? error.message : error)
    }
  }

  console.log(`[CATCH-UP] Posters: ${postersFound} found for ${films.length} film(s) without one`)
  return postersFound
}

/** Read page by page: the database answers at most 1000 rows at once */
const PAGE_SIZE = 1000

interface SupabaseLike {
  from(table: 'media'): {
    select(columns: string): {
      or(filter: string): {
        order(column: string): {
          range(from: number, to: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>
        }
      }
    }
    update(values: FilmPatch): {
      eq(column: string, value: string): PromiseLike<{ error: { message: string } | null }>
    }
  }
}

/** The store of this step on the catalogue's database */
export function supabasePosterStore(client: SupabaseLike): PosterStore {
  const columns = ['id', 'title', 'pcloud_fileid', 'tmdb_id', 'poster_url', ...FILLED_FIELDS].join(', ')
  return {
    async listFilmsWithoutPoster() {
      const films: PosterlessFilm[] = []
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await client.from('media').select(columns).or(MISSING_POSTER_FILTER)
          .order('id').range(from, from + PAGE_SIZE - 1)
        if (error) throw new Error(error.message)
        films.push(...((data ?? []) as PosterlessFilm[]))
        if (!data || data.length < PAGE_SIZE) return films
      }
    },
    async fillFilm(id, patch) {
      const { error } = await client.from('media').update(patch).eq('id', id)
      if (error) throw new Error(error.message)
    },
  }
}
