/**
 * API Route: Sous-titres VTT pré-transcodés
 * GET /api/hls/subtitles?path=/chemin/vers/video.mkv&file=sub_fre_0.vtt
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, authErrorResponse } from '@/lib/api-auth'
import { readFile } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { findTranscodedDir } from '@/lib/transcoded-dir'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  // Signed-in users only. Media route: a verified session keeps playing
  // through the playback grace period (see lib/auth-cache.ts).
  const authResult = await requireAuth(request, { allowPlaybackGrace: true })
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }

  const searchParams = request.nextUrl.searchParams
  const filepath = searchParams.get('path')
  const vttFile = searchParams.get('file') // ex: sub_fre_0.vtt
  
  if (!filepath) {
    return NextResponse.json({ error: 'Chemin manquant' }, { status: 400 })
  }
  
  if (!vttFile) {
    return NextResponse.json({ error: 'Fichier VTT manquant' }, { status: 400 })
  }
  
  // Finished transcodes only, under any Unicode form of the file name
  const preTranscodedDir = findTranscodedDir(filepath, { marker: '.done' })
  
  if (!preTranscodedDir) {
    return NextResponse.json({ error: 'Fichier non pré-transcodé' }, { status: 404 })
  }
  
  // Sécurité : s'assurer que le fichier est bien un .vtt et pas un chemin malicieux
  if (!vttFile.endsWith('.vtt') || vttFile.includes('..') || vttFile.includes('/')) {
    return NextResponse.json({ error: 'Fichier invalide' }, { status: 400 })
  }
  
  const vttPath = path.join(preTranscodedDir, vttFile)
  
  if (!existsSync(vttPath)) {
    console.log(`[SUBTITLES] ❌ Fichier VTT non trouvé: ${vttPath}`)
    return NextResponse.json({ error: 'Sous-titre non trouvé' }, { status: 404 })
  }
  
  try {
    const vttContent = await readFile(vttPath, 'utf-8')
    console.log(`[SUBTITLES] ✅ VTT servi: ${vttFile}`)
    
    return new NextResponse(vttContent, {
      headers: {
        'Content-Type': 'text/vtt; charset=utf-8',
        'Cache-Control': 'public, max-age=31536000', // Cache long car fichier statique
        'X-Pre-Transcoded': 'true',
      }
    })
  } catch (error) {
    console.error('[SUBTITLES] ❌ Erreur lecture VTT:', error)
    return NextResponse.json({ error: 'Erreur lecture sous-titre' }, { status: 500 })
  }
}


