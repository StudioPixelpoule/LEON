/**
 * API Route: Recherche dans la bibliothèque locale
 * GET /api/admin/library-search?q=query&type=movie|series|all
 * 
 * Recherche dans les films et séries de la base de données locale
 *
 * List mode (ADMIN-4A), read-only, asked by the Médiathèque screen:
 * GET /api/admin/library-search?view=list&type=movie|series&q=…&offset=…&limit=…
 * - without `q`: the titles added most recently first; with `q`: the titles
 *   containing the text, plus the films whose director or leading cast, and
 *   the series whose creators, carry that name;
 * - `total` counts every match, `offset` and `limit` cut the slice answered;
 * - each row carries its conversion state (database flag, conversion in
 *   progress read from the transcoding service) and, for a film, the date
 *   its conversion ended when the end marker gives it.
 * Read-only additions of ADMIN-4C: `poster=missing` keeps the rows without a
 * poster (rule of the former Affiches screen, lib/admin-library.ts), and the
 * answer carries `missingPosters`, how many films (or series) of the
 * catalogue have no poster, whatever the search (null when it cannot be read).
 * Without `view=list` the answer is the former one, unchanged.
 * 
 * ⚠️ Route admin - Authentification requise
 */

import { readFile } from 'fs/promises'
import path from 'path'
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, authErrorResponse } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'
import { findTranscodedDir } from '@/lib/transcoded-dir'
import {
  MISSING_POSTER_FILTER,
  MISSING_POSTER_PARAM,
  PEOPLE_CAST_LIMIT,
  PEOPLE_MATCH_LIMIT,
  directorName,
  effectiveQuery,
  matchesPerson,
  movieConversion,
  parseSlice,
  searchFilter,
  seriesConversion,
  type LibraryListAnswer,
  type LibraryMovieAnswer,
  type LibrarySeriesAnswer,
} from '@/lib/admin-library'

export const dynamic = 'force-dynamic'

type Supabase = ReturnType<typeof createSupabaseAdmin>

/** Rows PostgREST answers at most in one request */
const DATABASE_PAGE = 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Same file whatever the Unicode form of its name */
function sameForm(filepath: string): string {
  return filepath.normalize('NFC')
}

/** Files the transcoding service is converting right now (empty when it cannot be read) */
async function convertingFilepaths(): Promise<Set<string>> {
  try {
    const { default: transcodingService } = await import('@/lib/transcoding-service')
    const stats = await transcodingService.getStats()
    const jobs = stats.activeJobs ?? (stats.currentJob ? [stats.currentJob] : [])
    return new Set(jobs.map((job) => sameForm(job.filepath)))
  } catch (error) {
    console.warn('[LIBRARY-SEARCH] Transcoding state unavailable:', error instanceof Error ? error.message : error)
    return new Set()
  }
}

/** Date written in the end marker of a film's conversion, null when there is none */
async function convertedAt(filepath: string | null): Promise<string | null> {
  if (!filepath) return null
  try {
    const dir = findTranscodedDir(filepath, { kind: 'movie', marker: '.done' })
    if (!dir) return null
    const written = (await readFile(path.join(dir, '.done'), 'utf-8')).trim()
    return Number.isNaN(Date.parse(written)) ? null : written
  } catch {
    return null
  }
}

/** Every row of a light reading, page after page */
async function readAll<T>(read: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += DATABASE_PAGE) {
    const { data, error } = await read(from, from + DATABASE_PAGE - 1)
    if (error) throw new Error(error.message)
    const page = (data ?? []) as T[]
    rows.push(...page)
    if (page.length < DATABASE_PAGE) return rows
  }
}

type MoviePeopleRow = { id: string; director: unknown } & Record<string, string | null>

/** Films whose director or one of the leading cast members carries the name */
async function moviesByPerson(supabase: Supabase, query: string): Promise<string[]> {
  const cast = Array.from({ length: PEOPLE_CAST_LIMIT }, (_, index) => `c${index}:movie_cast->${index}->>name`)
  const columns = ['id', 'director', ...cast].join(', ')
  const rows = await readAll<MoviePeopleRow>((from, to) =>
    supabase.from('media').select(columns).order('id').range(from, to)
  )
  return rows
    .filter((row) => matchesPerson(
      [directorName(row.director), ...cast.map((_, index) => row[`c${index}`])],
      query
    ))
    .map((row) => row.id)
}

/** Series one of whose creators carries the name */
async function seriesByPerson(supabase: Supabase, query: string): Promise<string[]> {
  const rows = await readAll<{ id: string; created_by: string[] | null }>((from, to) =>
    supabase.from('series').select('id, created_by').order('id').range(from, to)
  )
  return rows.filter((row) => matchesPerson(row.created_by ?? [], query)).map((row) => row.id)
}

/** Ids found by a person's name; null when that search failed (title only then) */
async function idsByPerson(find: () => Promise<string[]>): Promise<string[] | null> {
  try {
    const ids = await find()
    return ids.filter((id) => UUID.test(id)).slice(0, PEOPLE_MATCH_LIMIT)
  } catch (error) {
    console.warn('[LIBRARY-SEARCH] People search unavailable:', error instanceof Error ? error.message : error)
    return null
  }
}

/** What a list request asks for */
interface ListRequest {
  query: string
  offset: number
  limit: number
  /** Only the rows without a poster */
  missingOnly: boolean
}

/** How many rows of a count reading match, null when it failed */
function countOf(answer: { count: number | null; error: { message: string } | null }, what: string): number | null {
  if (answer.error) {
    console.warn(`[LIBRARY-SEARCH] ${what} unavailable:`, answer.error.message)
    return null
  }
  return answer.count ?? null
}

async function listMovies(supabase: Supabase, { query, offset, limit, missingOnly }: ListRequest): Promise<LibraryListAnswer> {
  const people = query ? await idsByPerson(() => moviesByPerson(supabase, query)) : []
  let request = supabase
    .from('media')
    .select('id, title, year, poster_url, pcloud_fileid, tmdb_id, created_at, is_transcoded', { count: 'exact' })
  // Two `or` filters are both applied (PostgREST joins them with AND)
  if (missingOnly) request = request.or(MISSING_POSTER_FILTER)
  request = query
    ? request.or(searchFilter(query, people ?? [])).order('title').order('id')
    : request.order('created_at', { ascending: false, nullsFirst: false }).order('id')
  const [{ data, count, error }, missing] = await Promise.all([
    request.range(offset, offset + limit - 1),
    supabase.from('media').select('id', { count: 'exact', head: true }).or(MISSING_POSTER_FILTER),
  ])
  if (error) throw new Error(error.message)

  const converting = await convertingFilepaths()
  const movies: LibraryMovieAnswer[] = await Promise.all((data ?? []).map(async (movie) => {
    const conversion = movieConversion({
      isTranscoded: movie.is_transcoded,
      converting: !!movie.pcloud_fileid && converting.has(sameForm(movie.pcloud_fileid)),
    })
    return {
      ...movie,
      conversion,
      converted_at: conversion === 'converted' ? await convertedAt(movie.pcloud_fileid) : null,
    }
  }))

  return {
    success: true,
    results: { movies, series: [] },
    total: count ?? movies.length,
    peopleSearched: people !== null,
    missingPosters: countOf(missing, 'Films without a poster'),
  }
}

async function listSeries(supabase: Supabase, { query, offset, limit, missingOnly }: ListRequest): Promise<LibraryListAnswer> {
  const people = query ? await idsByPerson(() => seriesByPerson(supabase, query)) : []
  let request = supabase
    .from('series')
    .select('id, title, first_air_date, poster_url, tmdb_id, created_at, episodes(count)', { count: 'exact' })
  if (missingOnly) request = request.or(MISSING_POSTER_FILTER)
  request = query
    ? request.or(searchFilter(query, people ?? [])).order('title').order('id')
    : request.order('created_at', { ascending: false, nullsFirst: false }).order('id')
  const [{ data, count, error }, missing] = await Promise.all([
    request.range(offset, offset + limit - 1),
    supabase.from('series').select('id', { count: 'exact', head: true }).or(MISSING_POSTER_FILTER),
  ])
  if (error) throw new Error(error.message)

  const rows = (data ?? []) as unknown as Array<Omit<LibrarySeriesAnswer, 'episode_count' | 'converted_episodes' | 'conversion'> & { episodes: { count: number }[] | null }>

  // Episodes of these series still awaiting their conversion
  const ids = rows.map((row) => row.id)
  const pending = ids.length === 0 ? [] : await readAll<{ series_id: string | null; filepath: string | null }>((from, to) =>
    supabase
      .from('episodes')
      .select('series_id, filepath')
      .in('series_id', ids)
      .not('is_transcoded', 'is', true)
      .order('id')
      .range(from, to)
  )
  const converting = await convertingFilepaths()
  const pendingBySeries = new Map<string, { count: number; converting: boolean }>()
  for (const episode of pending) {
    if (!episode.series_id) continue
    const entry = pendingBySeries.get(episode.series_id) ?? { count: 0, converting: false }
    entry.count += 1
    if (episode.filepath && converting.has(sameForm(episode.filepath))) entry.converting = true
    pendingBySeries.set(episode.series_id, entry)
  }

  const series: LibrarySeriesAnswer[] = rows.map(({ episodes, ...row }) => {
    const episodeCount = episodes?.[0]?.count ?? 0
    const awaiting = pendingBySeries.get(row.id) ?? { count: 0, converting: false }
    return {
      ...row,
      episode_count: episodeCount,
      converted_episodes: Math.max(0, episodeCount - awaiting.count),
      conversion: seriesConversion({ episodes: episodeCount, pendingEpisodes: awaiting.count, converting: awaiting.converting }),
    }
  })

  return {
    success: true,
    results: { movies: [], series },
    total: count ?? series.length,
    peopleSearched: people !== null,
    missingPosters: countOf(missing, 'Series without a poster'),
  }
}

export async function GET(request: NextRequest) {
  // Vérification admin OBLIGATOIRE
  const { user, error: authError, status: authStatus } = await requireAdmin(request)
  if (authError || !user) {
    return authErrorResponse(authError || 'Accès refusé', authStatus ?? 403)
  }

  try {
    const { searchParams } = new URL(request.url)

    if (searchParams.get('view') === 'list') {
      const { offset, limit } = parseSlice(searchParams.get('offset'), searchParams.get('limit'))
      const listRequest: ListRequest = {
        query: effectiveQuery(searchParams.get('q') ?? ''),
        offset,
        limit,
        missingOnly: searchParams.get('poster') === MISSING_POSTER_PARAM,
      }
      const listSupabase = createSupabaseAdmin()
      const answer = searchParams.get('type') === 'series'
        ? await listSeries(listSupabase, listRequest)
        : await listMovies(listSupabase, listRequest)
      return NextResponse.json(answer, { headers: { 'Cache-Control': 'no-store' } })
    }

    const query = searchParams.get('q')
    const type = searchParams.get('type') || 'all' // movie, series, all
    const limit = parseInt(searchParams.get('limit') || '20', 10)

    if (!query || query.length < 2) {
      return NextResponse.json({
        success: true,
        results: { movies: [], series: [] }
      })
    }

    const supabase = createSupabaseAdmin()
    const searchPattern = `%${query}%`
    
    const results: {
      movies: any[]
      series: any[]
    } = {
      movies: [],
      series: []
    }

    // Recherche dans les films (titre localisé OU titre original)
    if (type === 'all' || type === 'movie') {
      const { data: movies, error: moviesError } = await supabase
        .from('media')
        .select('id, title, year, poster_url, pcloud_fileid')
        .or(`title.ilike.${searchPattern},original_title.ilike.${searchPattern}`)
        .order('title')
        .limit(limit)

      if (moviesError) {
        console.error('[LIBRARY-SEARCH] Erreur films:', moviesError)
      } else {
        results.movies = movies || []
      }
    }

    // Recherche dans les séries — titre localisé OU titre original, episodes via JOIN
    if (type === 'all' || type === 'series') {
      const { data: series, error: seriesError } = await supabase
        .from('series')
        .select('id, title, first_air_date, poster_url, episodes(count)')
        .or(`title.ilike.${searchPattern},original_title.ilike.${searchPattern}`)
        .order('title')
        .limit(limit)

      if (seriesError) {
        console.error('[LIBRARY-SEARCH] Erreur séries:', seriesError)
      } else {
        results.series = (series || []).map((s) => {
          const { episodes, ...rest } = s as typeof s & { episodes: { count: number }[] }
          return {
            ...rest,
            episode_count: episodes?.[0]?.count ?? 0
          }
        })
      }
    }

    console.log(`[LIBRARY-SEARCH] Query "${query}" - ${results.movies.length} films, ${results.series.length} séries`)

    return NextResponse.json({
      success: true,
      results
    })

  } catch (error) {
    console.error('[LIBRARY-SEARCH] ❌ Erreur:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erreur inconnue' },
      { status: 500 }
    )
  }
}
