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
import { validateMediaPath } from '@/lib/path-validator'
import { withRefusalIncidents } from '@/lib/incidents/route-refusals'

export const dynamic = 'force-dynamic'

/**
 * Exact shape of the subtitle files written by
 * lib/transcoding/ffmpeg-executor.ts: sub_<language>_<index>.vtt, no folder.
 * The language comes from the stream tags (ISO 639 code, "und" when absent).
 */
const VTT_FILE_NAME = /^sub_[A-Za-z0-9_-]+_\d+\.vtt$/

async function handleGet(request: NextRequest) {
  // Signed-in users only. Media route: a verified session keeps playing
  // through the playback grace period (see lib/auth-cache.ts).
  const authResult = await requireAuth(request, { allowPlaybackGrace: true })
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }

  const searchParams = request.nextUrl.searchParams
  const filepathRaw = searchParams.get('path')
  const vttFile = searchParams.get('file') // ex: sub_fre_0.vtt
  
  if (!filepathRaw) {
    return NextResponse.json({ error: 'Chemin manquant' }, { status: 400 })
  }
  
  if (!vttFile) {
    return NextResponse.json({ error: 'Fichier VTT manquant' }, { status: 400 })
  }

  // Same path check as /api/hls: allowed roots only, no disk access (the
  // source file is never opened here).
  const pathValidation = validateMediaPath(filepathRaw, { checkDisk: false })
  if (!pathValidation.valid || !pathValidation.normalized) {
    console.error('[SUBTITLES] Invalid path:', pathValidation.error)
    return NextResponse.json({ error: pathValidation.error || 'Chemin invalide' }, { status: 400 })
  }
  const filepath = pathValidation.normalized

  // Only a file name the transcoder writes, never a path
  if (!VTT_FILE_NAME.test(vttFile)) {
    return NextResponse.json({ error: 'Fichier invalide' }, { status: 400 })
  }
  
  // Finished transcodes only, under any Unicode form of the file name
  const preTranscodedDir = findTranscodedDir(filepath, { marker: '.done' })
  
  if (!preTranscodedDir) {
    return NextResponse.json({ error: 'Fichier non pré-transcodé' }, { status: 404 })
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
        // Private like the playlists: served from a finished transcode only
        'Cache-Control': 'private, max-age=3600',
        'X-Pre-Transcoded': 'true',
      }
    })
  } catch (error) {
    console.error('[SUBTITLES] ❌ Erreur lecture VTT:', error)
    return NextResponse.json({ error: 'Erreur lecture sous-titre' }, { status: 500 })
  }
}

// A refusal for a title of the catalogue, with a member signed in, is noted
// as an incident (subtitle files), without delaying the answer (ALERTES-1)
export const GET = withRefusalIncidents(
  () => ({ kind: 'subtitles', what: '/api/hls/subtitles' }),
  handleGet,
)
