/**
 * API temporaire pour nettoyer les séries dupliquées
 * DELETE /api/admin/cleanup-duplicate?seriesId=xxx
 *
 * Supprime la série et tous ses épisodes. Garde-fou (PROTECTION-SÉRIES,
 * lib/series-safety.ts) : refus sans rien supprimer (409) si le dossier des
 * séries est illisible ou vide, signe d'un NAS mal monté ou d'un réglage faux.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, authErrorResponse } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'
import { invalidateMediaCaches } from '@/lib/cache-invalidation'
import { seriesFolderRefusal } from '@/lib/series-safety'
import { SERIES_DIR } from '@/lib/watcher/types'

export const dynamic = 'force-dynamic'

export async function DELETE(request: NextRequest) {
  // Vérification admin OBLIGATOIRE
  const { user, error: authError } = await requireAdmin(request)
  if (authError || !user) {
    return authErrorResponse(authError || 'Accès refusé', 403)
  }

  const seriesId = request.nextUrl.searchParams.get('seriesId')
  
  if (!seriesId) {
    return NextResponse.json({ error: 'seriesId requis' }, { status: 400 })
  }
  
  // The series to delete exists in the database: an empty folder cannot be trusted
  const refusal = await seriesFolderRefusal(SERIES_DIR, 1)
  if (refusal) {
    console.warn(`[API] cleanup-duplicate refused (${refusal.reason}): ${refusal.message}`)
    return NextResponse.json({ success: false, refused: refusal.reason, error: refusal.message }, { status: 409 })
  }

  try {
    const supabase = createSupabaseAdmin()
    
    // Supprimer les épisodes d'abord
    const { error: delEpError } = await supabase
      .from('episodes')
      .delete()
      .eq('series_id', seriesId)
    
    if (delEpError) {
      console.error('Erreur suppression épisodes:', delEpError)
    }
    
    // Puis supprimer la série
    const { error: delSeriesError } = await supabase
      .from('series')
      .delete()
      .eq('id', seriesId)
    
    if (delSeriesError) {
      return NextResponse.json({ error: delSeriesError.message }, { status: 500 })
    }
    
    invalidateMediaCaches()
    return NextResponse.json({ success: true, message: 'Série et épisodes supprimés' })
  } catch (error) {
    console.error('Erreur:', error)
    return NextResponse.json({ error: 'Erreur serveur' }, { status: 500 })
  }
}
