/**
 * GET /api/admin/email-digest/search?q=… — titles of the catalogue to add to
 * the digest or to put under « À découvrir » (COURRIELS-2b). Admin only.
 * Read only: films converted and identified on TMDB, series with at least
 * one converted episode, whose title contains the words typed (2 characters
 * at least). Eight of each at most. Each says whether it has a wide picture,
 * so that once added it can be « Le film de la semaine » (COURRIELS-2c).
 */

import { NextRequest, NextResponse } from 'next/server'
import { authErrorResponse, requireAdmin } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'
import { tmdbImageUrl, isTmdbImageUrl } from '@/lib/images/tmdb-image'
import { hasWidePicture } from '@/lib/email/featured'
import type { CatalogueTitleView } from '@/lib/admin-email'

export const dynamic = 'force-dynamic'

const LIMIT = 8

interface FilmRow {
  id: string
  title: string | null
  year: number | null
  poster_url: string | null
  backdrop_url: string | null
  rating: number | null
}

interface SeriesRow {
  id: string
  title: string | null
  first_air_date: string | null
  poster_url: string | null
  backdrop_url: string | null
  rating: number | null
}
const MAX_QUERY_LENGTH = 80

function thumbnail(url: string | null): string | null {
  return url && isTmdbImageUrl(url) ? tmdbImageUrl(url, 'poster', 92) : null
}

/** The words typed, safe inside an ILIKE pattern. */
function likePattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, (character) => `\\${character}`)}%`
}

export async function GET(request: NextRequest) {
  const { user, error, status } = await requireAdmin(request)
  if (error || !user) return authErrorResponse(error || 'Accès refusé', status ?? 403)

  const query = (request.nextUrl.searchParams.get('q') ?? '').trim().slice(0, MAX_QUERY_LENGTH)
  if (query.length < 2) return NextResponse.json({ success: true, titles: [] })

  try {
    const supabase = createSupabaseAdmin()
    const pattern = likePattern(query)
    const [films, series] = await Promise.all([
      supabase
        .from('media')
        .select('id, title, year, poster_url, backdrop_url, rating')
        .ilike('title', pattern)
        .eq('is_transcoded', true)
        .not('tmdb_id', 'is', null)
        .order('title')
        .limit(LIMIT),
      supabase
        .from('series')
        .select('id, title, first_air_date, poster_url, backdrop_url, rating')
        .ilike('title', pattern)
        .order('title')
        .limit(LIMIT * 2),
    ])
    if (films.error || series.error) {
      console.error(`[API] email-digest/search: catalogue unreadable: ${films.error?.code ?? series.error?.code ?? 'unknown'}`)
      return NextResponse.json({ success: false, message: 'La recherche est indisponible pour le moment.' }, { status: 503 })
    }

    // Only series with a converted episode can be played
    const seriesRows = (series.data ?? []) as Array<SeriesRow>
    let playable = new Set<string>()
    if (seriesRows.length > 0) {
      const { data, error: episodesError } = await supabase
        .from('episodes')
        .select('series_id')
        .in('series_id', seriesRows.map((row) => row.id))
        .eq('is_transcoded', true)
      if (episodesError) {
        console.error(`[API] email-digest/search: episodes unreadable: ${episodesError.code ?? 'unknown'}`)
        return NextResponse.json({ success: false, message: 'La recherche est indisponible pour le moment.' }, { status: 503 })
      }
      playable = new Set(((data ?? []) as Array<{ series_id: string }>).map((row) => row.series_id))
    }

    const titles: CatalogueTitleView[] = [
      ...((films.data ?? []) as Array<FilmRow>)
        .filter((row) => row.title)
        .map((row) => ({
          kind: 'film' as const,
          id: row.id,
          title: row.title as string,
          year: row.year,
          posterUrl: thumbnail(row.poster_url),
          rating: row.rating,
          wide: hasWidePicture(row.backdrop_url),
        })),
      ...seriesRows
        .filter((row) => row.title && playable.has(row.id))
        .slice(0, LIMIT)
        .map((row) => ({
          kind: 'series' as const,
          id: row.id,
          title: row.title as string,
          year: row.first_air_date ? Number.parseInt(row.first_air_date.slice(0, 4), 10) || null : null,
          posterUrl: thumbnail(row.poster_url),
          rating: row.rating,
          wide: hasWidePicture(row.backdrop_url),
        })),
    ]
    return NextResponse.json({ success: true, titles }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (failure) {
    console.error(`[API] email-digest/search: ${failure instanceof Error ? failure.name : 'unknown'}`)
    return NextResponse.json({ success: false, message: 'La recherche est indisponible pour le moment.' }, { status: 503 })
  }
}
