/**
 * API Route: Streaming HLS (HTTP Live Streaming)
 * GET /api/hls?path=/chemin/vers/video.mkv
 * 
 * FONCTIONNEMENT :
 * Sert exclusivement les fichiers pré-transcodés (seek instantané).
 * Les médias non transcodés ne sont pas affichés dans l'interface (filtre is_transcoded).
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, authErrorResponse } from '@/lib/api-auth'
import { getPlaybackActivityTracker } from '@/lib/playback-activity'

// Forcer le rendu dynamique (évite le prerendering statique)
export const dynamic = 'force-dynamic'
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
import { withRefusalIncidents } from '@/lib/incidents/route-refusals'

async function handleGet(request: NextRequest) {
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

// A refusal for a title of the catalogue, with a member signed in, is noted
// as an incident (playlists and segments), without delaying the answer (ALERTES-1)
export const GET = withRefusalIncidents(
  (request) => request.nextUrl.searchParams.get('segment') !== null
    ? { kind: 'segment_missing', what: '/api/hls, morceau' }
    : { kind: 'playback_start', what: '/api/hls, liste de lecture' },
  handleGet,
)
