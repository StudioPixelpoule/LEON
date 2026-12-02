/**
 * API Route: Récupérer les positions de lecture en batch
 * GET /api/playback-position/batch?mediaIds=id1,id2,id3
 * Retourne toutes les positions en une seule requête
 *
 * Also returns, among the requested ids, the media the signed-in user has
 * finished (a watch_history line with completed = true), with the date of the
 * last finished viewing. A finished media has no position any more: the
 * history is the only trace that it was watched.
 *
 * Only the rows of the signed-in user: a userId in the query string is ignored.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, authErrorResponse } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

/** Supabase returns at most 1000 rows by default: asked for explicitly, newest first. */
const HISTORY_ROWS_LIMIT = 1000

interface BatchPosition {
  currentTime: number
  duration: number | null
  updatedAt: string
}

interface BatchCompleted {
  /** ISO date of the last finished viewing */
  watchedAt: string
}

export async function GET(request: NextRequest) {
  const authResult = await requireAuth(request)
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }
  const userId = authResult.user.id

  const mediaIdsRaw = request.nextUrl.searchParams.get('mediaIds')

  if (!mediaIdsRaw) {
    return NextResponse.json({ error: 'mediaIds requis' }, { status: 400 })
  }

  const mediaIds = mediaIdsRaw.split(',').filter(Boolean)

  if (mediaIds.length === 0 || mediaIds.length > 50) {
    return NextResponse.json({ error: 'Entre 1 et 50 mediaIds acceptés' }, { status: 400 })
  }

  try {
    // Service-role client (RLS bypassed): the user_id filter is mandatory on both queries
    const supabase = createSupabaseAdmin()
    const [positionsResult, historyResult] = await Promise.all([
      supabase
        .from('playback_positions')
        .select('media_id, position, duration, updated_at')
        .in('media_id', mediaIds)
        .eq('user_id', userId),
      supabase
        .from('watch_history')
        .select('media_id, watched_at, created_at')
        .in('media_id', mediaIds)
        .eq('user_id', userId)
        .eq('completed', true)
        .order('watched_at', { ascending: false })
        .limit(HISTORY_ROWS_LIMIT),
    ])

    if (positionsResult.error) {
      console.error('[API] Erreur batch positions:', positionsResult.error)
      return NextResponse.json({ error: 'Erreur serveur' }, { status: 500 })
    }
    // No partial answer: without the history, the caller would take a watched
    // episode for one never started.
    if (historyResult.error) {
      console.error('[API] Erreur batch historique:', historyResult.error)
      return NextResponse.json({ error: 'Erreur serveur' }, { status: 500 })
    }

    // Convertir en map pour accès rapide côté client
    const positions: Record<string, BatchPosition> = {}
    for (const pos of (positionsResult.data || [])) {
      positions[pos.media_id] = {
        currentTime: pos.position,
        duration: pos.duration,
        updatedAt: pos.updated_at || '',
      }
    }

    // One entry per media, whatever the number of viewings: the latest one
    const completed: Record<string, BatchCompleted> = {}
    for (const line of (historyResult.data || [])) {
      const watchedAt: string = line.watched_at || line.created_at || ''
      const known = completed[line.media_id]
      // An unreadable date counts as the oldest possible
      if (!known || (Date.parse(watchedAt) || 0) > (Date.parse(known.watchedAt) || 0)) {
        completed[line.media_id] = { watchedAt }
      }
    }

    return NextResponse.json({ success: true, positions, completed })
  } catch (error) {
    console.error('[API] Erreur batch positions:', error)
    return NextResponse.json({ error: 'Erreur serveur' }, { status: 500 })
  }
}
