/**
 * API Route: playback positions
 * POST   - save the position (or clear it when the media is finished)
 * GET    - read the position of one media
 * DELETE - remove the position, optionally recording it in the watch history
 *
 * A position is strictly personal: the user is ALWAYS the one of the verified
 * session. A userId sent by the client (body or query string) is ignored; old
 * clients that still send it keep working.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, authErrorResponse } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'
import {
  deletePosition,
  getPosition,
  isMediaId,
  isPosition,
  recordWatchHistory,
  resolvePositionAction,
  savePosition,
  toMediaType,
} from '@/lib/playback-positions'

export const dynamic = 'force-dynamic'

function serverError(context: string, error: unknown): NextResponse {
  const details = error instanceof Error ? error.message : 'Erreur inconnue'
  console.error(`[API] ${context}:`, error)
  return NextResponse.json({ error: 'Erreur serveur', details }, { status: 500 })
}

// ─── GET ─────────────────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  const authResult = await requireAuth(request)
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }
  const userId = authResult.user.id

  const mediaId = request.nextUrl.searchParams.get('mediaId')
  if (!isMediaId(mediaId)) {
    return NextResponse.json({ error: 'mediaId requis' }, { status: 400 })
  }

  try {
    const stored = await getPosition(createSupabaseAdmin(), userId, mediaId)
    if (!stored) {
      return NextResponse.json({ currentTime: null })
    }

    return NextResponse.json({
      currentTime: stored.position,
      duration: stored.duration,
      lastWatched: stored.updated_at,
      userId,
    })
  } catch (error: unknown) {
    return serverError('Erreur récupération position', error)
  }
}

// ─── POST ────────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  const authResult = await requireAuth(request)
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }
  const userId = authResult.user.id

  try {
    const body: Record<string, unknown> = await request.json()
    const { mediaId, currentTime, position, duration: rawDuration } = body

    // Both names are accepted
    const time = currentTime !== undefined ? currentTime : position
    const mediaType = toMediaType(body.media_type)

    if (!isMediaId(mediaId)) {
      return NextResponse.json({ error: 'mediaId requis' }, { status: 400 })
    }
    if (!isPosition(time)) {
      return NextResponse.json({ error: 'position invalide (nombre >= 0 requis)' }, { status: 400 })
    }
    const duration = isPosition(rawDuration) ? rawDuration : null

    const supabase = createSupabaseAdmin()
    const action = resolvePositionAction(time, duration)

    // Finished (> 95%): history line, then the position is cleared
    if (action === 'completed') {
      await recordWatchHistory(supabase, userId, {
        mediaId,
        mediaType,
        watchDuration: Math.round(time),
        completed: true,
      })
      await deletePosition(supabase, userId, mediaId)
      return NextResponse.json({ success: true, action: 'completed', recorded: true })
    }

    // Position 0: cleared
    if (action === 'deleted') {
      await deletePosition(supabase, userId, mediaId)
      return NextResponse.json({ success: true, action: 'deleted' })
    }

    await savePosition(supabase, userId, { mediaId, time, duration, mediaType })
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    return serverError('Erreur sauvegarde position', error)
  }
}

// ─── DELETE ──────────────────────────────────────────────────────────────────

export async function DELETE(request: NextRequest) {
  const authResult = await requireAuth(request)
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }
  const userId = authResult.user.id

  const searchParams = request.nextUrl.searchParams
  const mediaId = searchParams.get('mediaId')
  const recordHistory = searchParams.get('recordHistory') === 'true'
  const mediaType = searchParams.get('mediaType') || 'movie'

  if (!isMediaId(mediaId)) {
    return NextResponse.json({ error: 'mediaId requis' }, { status: 400 })
  }

  try {
    const supabase = createSupabaseAdmin()

    if (recordHistory) {
      const stored = await getPosition(supabase, userId, mediaId)
      if (stored) {
        await recordWatchHistory(supabase, userId, {
          mediaId,
          mediaType: stored.media_type || mediaType,
          watchDuration: stored.position ? Math.round(stored.position) : null,
          completed: stored.duration ? stored.position >= stored.duration * 0.9 : false,
        })
      }
    }

    const deleted = await deletePosition(supabase, userId, mediaId)
    return NextResponse.json({ success: true, deleted })
  } catch (error: unknown) {
    return serverError('Erreur suppression position', error)
  }
}
