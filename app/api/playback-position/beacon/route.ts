/**
 * API Route: position save through navigator.sendBeacon()
 * POST only. sendBeacon() sends the same-origin cookies, so the session is
 * verified as usual. The body is a JSON blob.
 *
 * Kept minimal for speed: one upsert, a 204 answer.
 * The user is always the one of the session; a userId in the body is ignored.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'
import { isMediaId, isPosition, savePosition, toMediaType } from '@/lib/playback-positions'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const authResult = await requireAuth(request)
  if (!authResult.user) {
    return new NextResponse(null, { status: authResult.status ?? 401 })
  }

  try {
    const body: Record<string, unknown> = await request.json()
    const { mediaId, position, duration } = body

    if (!isMediaId(mediaId) || !isPosition(position)) {
      return new NextResponse(null, { status: 400 })
    }

    await savePosition(createSupabaseAdmin(), authResult.user.id, {
      mediaId,
      time: position,
      duration: isPosition(duration) ? duration : null,
      mediaType: toMediaType(body.media_type),
    })

    return new NextResponse(null, { status: 204 })
  } catch (error) {
    console.error('[BEACON] Erreur sauvegarde position:', error)
    return new NextResponse(null, { status: 500 })
  }
}
