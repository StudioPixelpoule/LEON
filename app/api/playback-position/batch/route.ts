/**
 * API Route: Récupérer les positions de lecture en batch
 * GET /api/playback-position/batch?mediaIds=id1,id2,id3
 * Retourne toutes les positions en une seule requête
 *
 * Only the positions of the signed-in user: a userId in the query string is ignored.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, authErrorResponse } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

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
    // Service-role client (RLS bypassed): the user_id filter is mandatory
    const { data, error } = await createSupabaseAdmin()
      .from('playback_positions')
      .select('media_id, position, duration, updated_at')
      .in('media_id', mediaIds)
      .eq('user_id', userId)

    if (error) {
      console.error('[API] Erreur batch positions:', error)
      return NextResponse.json({ error: 'Erreur serveur' }, { status: 500 })
    }

    // Convertir en map pour accès rapide côté client
    const positions: Record<string, { currentTime: number; duration: number | null; updatedAt: string }> = {}
    for (const pos of (data || [])) {
      positions[pos.media_id] = {
        currentTime: pos.position,
        duration: pos.duration,
        updatedAt: pos.updated_at || '',
      }
    }

    return NextResponse.json({ success: true, positions })
  } catch (error) {
    console.error('[API] Erreur batch positions:', error)
    return NextResponse.json({ error: 'Erreur serveur' }, { status: 500 })
  }
}
