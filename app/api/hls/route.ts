/**
 * API Route: Streaming HLS (HTTP Live Streaming)
 * GET /api/hls?path=/chemin/vers/video.mkv
 * 
 * FONCTIONNEMENT :
 * Sert exclusivement les fichiers pré-transcodés (seek instantané).
 * Les médias non transcodés ne sont pas affichés dans l'interface (filtre is_transcoded).
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, requireAuth, authErrorResponse } from '@/lib/api-auth'
import { getPlaybackActivityTracker } from '@/lib/playback-activity'

// Forcer le rendu dynamique (évite le prerendering statique)
export const dynamic = 'force-dynamic'
import { rm } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { validateMediaPath } from '@/lib/path-validator'
import {
  getPreTranscodedDir,
  hasPreTranscoded,
  isValidSegmentName,
  isValidVariantName,
  servePreTranscodedPlaylist,
  servePreTranscodedSegment,
  servePreTranscodedVariant,
} from '@/lib/hls/pre-transcoded'

export async function GET(request: NextRequest) {
  // Signed-in users only. Media route: a verified session keeps playing
  // through the playback grace period (see lib/auth-cache.ts).
  const authResult = await requireAuth(request, { allowPlaybackGrace: true })
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }

  // Somebody is watching: the health probe reports LEON as busy.
  getPlaybackActivityTracker().markMediaServed()

  const searchParams = request.nextUrl.searchParams

  // 1. Parse the query. `segment` and `variant` are null when absent; an empty
  //    value is a (refused) name, not a request for the master playlist.
  const filepathRaw = searchParams.get('path')
  const segment = searchParams.get('segment')
  const variant = searchParams.get('variant')

  if (!filepathRaw) {
    return NextResponse.json({ error: 'Chemin manquant' }, { status: 400 })
  }

  // 2. Validate the media path (path traversal protection). The source file
  //    is never opened during playback: no disk access here. The transcoded
  //    folder is found whatever the Unicode form of the name.
  const pathValidation = validateMediaPath(filepathRaw, { checkDisk: false })
  if (!pathValidation.valid || !pathValidation.normalized) {
    console.error('[HLS] Chemin invalide:', pathValidation.error)
    return NextResponse.json({ error: pathValidation.error || 'Chemin invalide' }, { status: 400 })
  }
  const filepath = pathValidation.normalized

  // 3. Validate the requested file name before any disk access
  if (segment !== null && !isValidSegmentName(segment)) {
    console.warn(`[HLS] ⚠️ Nom de segment refusé: ${JSON.stringify(segment.slice(0, 100))}`)
    return NextResponse.json({ error: 'Segment invalide' }, { status: 400 })
  }
  if (segment === null && variant !== null && !isValidVariantName(variant)) {
    console.warn(`[HLS] ⚠️ Nom de variante refusé: ${JSON.stringify(variant.slice(0, 100))}`)
    return NextResponse.json({ error: 'Variante invalide' }, { status: 400 })
  }

  // 4. Segment: hot path (about one request per second and per viewer).
  //    No availability check, no look at the source file, no log on success.
  if (segment !== null) {
    return servePreTranscodedSegment(filepath, segment, request.signal)
  }

  // 5. Playlists: check that the pre-transcoded version is usable.
  //    The source file is never read during playback, so it is not checked.
  const timestamp = new Date().toISOString()
  if (!(await hasPreTranscoded(filepath))) {
    // Les médias non transcodés ne sont pas affichés dans l'interface (filtre is_transcoded)
    console.warn(`[${timestamp}] [HLS] ⚠️ Fichier non pré-transcodé: ${filepath.split('/').pop()}`)
    return NextResponse.json(
      { error: 'Ce média n\'est pas encore transcodé. Il sera disponible une fois le transcodage terminé.' },
      { status: 404 }
    )
  }

  const preTranscodedDir = getPreTranscodedDir(filepath)
  if (variant !== null) {
    return servePreTranscodedVariant(filepath, preTranscodedDir, variant, timestamp)
  }
  return servePreTranscodedPlaylist(filepath, preTranscodedDir, timestamp)
}

// Nettoyer les anciens fichiers HLS temporaires
export async function DELETE(request: NextRequest) {
  // Admins only
  const authResult = await requireAdmin(request)
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }

  const searchParams = request.nextUrl.searchParams
  const filepath = searchParams.get('path')

  if (!filepath) {
    return NextResponse.json({ error: 'Chemin manquant' }, { status: 400 })
  }

  // Nettoyage des fichiers temporaires (legacy, conservé pour compatibilité)
  const HLS_TEMP_DIR = '/tmp/leon-hls'
  const crypto = await import('crypto')
  const fileHash = crypto.createHash('md5').update(filepath).digest('hex')
  const sessionDir = path.join(HLS_TEMP_DIR, fileHash)

  try {
    if (existsSync(sessionDir)) {
      await rm(sessionDir, { recursive: true, force: true })
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Erreur nettoyage HLS:', error)
    return NextResponse.json({ error: 'Erreur nettoyage' }, { status: 500 })
  }
}
