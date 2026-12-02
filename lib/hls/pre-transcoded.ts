/**
 * Gestion des fichiers HLS pré-transcodés
 * Sert les playlists master, variantes et segments depuis le dossier pré-transcodé.
 * Permet le seek instantané sans transcodage temps réel.
 * 
 * Robustesse : valide l'existence des segments sur disque et tronque la playlist
 * si le pré-transcodage est incomplet, évitant les erreurs 404 côté player.
 */

import { NextResponse } from 'next/server'
import { open, readFile, writeFile } from 'fs/promises'
import type { FileHandle } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { TRANSCODED_DIR } from '@/lib/transcoding-service'

// Cache en mémoire pour les playlists validées (évite de re-vérifier à chaque requête)
const validatedPlaylistCache = new Map<string, { content: string; validatedAt: number; isIncomplete: boolean }>()

/** A segment name: letters, digits, dashes and underscores, then ".ts". Nothing else. */
const SEGMENT_NAME_PATTERN = /^[A-Za-z0-9_-]+\.ts$/
/** A variant playlist name: same rule, with the ".m3u8" extension. */
const VARIANT_NAME_PATTERN = /^[A-Za-z0-9_-]+\.m3u8$/

/** True when `name` is a plain segment file name (no folder separator, no "..", ".ts" only). */
export function isValidSegmentName(name: string): boolean {
  return SEGMENT_NAME_PATTERN.test(name)
}

/** True when `name` is a plain variant playlist file name (no folder separator, no "..", ".m3u8" only). */
export function isValidVariantName(name: string): boolean {
  return VARIANT_NAME_PATTERN.test(name)
}

/**
 * Join a validated file name to the transcoded folder, and check that the
 * result is a direct child of that folder. Second barrier behind the name
 * patterns: returns null instead of a path that would leave the folder.
 */
function resolveInside(preTranscodedDir: string, fileName: string): string | null {
  const root = path.resolve(preTranscodedDir)
  const resolved = path.resolve(root, fileName)
  return path.dirname(resolved) === root && path.basename(resolved) === fileName ? resolved : null
}

/** Quote a client-supplied value for a log line (bounded, no line break). */
function quoteForLog(value: string): string {
  return JSON.stringify(value.slice(0, 100))
}

/**
 * Transcoded folder of the media being played, keyed by source path.
 * A film is about 10,000 segment requests: the folder is looked up once
 * instead of once per segment. Only folders that exist are kept. Entries
 * expire, the map is bounded, and a missing segment drops the entry.
 */
const PRE_TRANSCODED_DIR_TTL_MS = 10 * 60 * 1000
const PRE_TRANSCODED_DIR_MAX_ENTRIES = 200
const preTranscodedDirCache = new Map<string, { dir: string; expiresAt: number }>()

/**
 * Find the transcoded folder of a media, from memory when possible.
 * Returns null when the media has no transcoded folder (not cached).
 */
function resolvePreTranscodedDir(filepath: string): string | null {
  const cached = preTranscodedDirCache.get(filepath)
  if (cached) {
    if (cached.expiresAt > Date.now()) return cached.dir
    preTranscodedDirCache.delete(filepath)
  }

  const [mainDir, seriesDir] = preTranscodedDirCandidates(filepath)
  const dir = existsSync(mainDir) ? mainDir : existsSync(seriesDir) ? seriesDir : null
  if (!dir) return null

  if (preTranscodedDirCache.size >= PRE_TRANSCODED_DIR_MAX_ENTRIES) {
    // A Map iterates in insertion order: the first key is the oldest entry
    const oldest = preTranscodedDirCache.keys().next()
    if (!oldest.done) preTranscodedDirCache.delete(oldest.value)
  }
  preTranscodedDirCache.set(filepath, { dir, expiresAt: Date.now() + PRE_TRANSCODED_DIR_TTL_MS })
  return dir
}

/** Empty the in-memory caches of this module (tests). */
export function resetPreTranscodedCaches(): void {
  preTranscodedDirCache.clear()
  validatedPlaylistCache.clear()
}

/** Candidate folders for a media: root folder (films) first, then series/ (episodes). */
function preTranscodedDirCandidates(filepath: string): [string, string] {
  const filename = path.basename(filepath, path.extname(filepath))
  const safeName = filename.replace(/[^a-zA-Z0-9àâäéèêëïîôùûüç\s\-_.()[\]]/gi, '_')
  return [path.join(TRANSCODED_DIR, safeName), path.join(TRANSCODED_DIR, 'series', safeName)]
}

/**
 * Obtenir le répertoire pré-transcodé pour un fichier.
 * Vérifie à la fois le dossier racine (films) et le sous-dossier series/ (épisodes).
 */
export function getPreTranscodedDir(filepath: string): string {
  const [mainDir, seriesDir] = preTranscodedDirCandidates(filepath)

  // Vérifier d'abord dans le dossier racine (films)
  if (existsSync(mainDir)) {
    return mainDir
  }

  // Sinon vérifier dans le sous-dossier series/ (épisodes)
  if (existsSync(seriesDir)) {
    return seriesDir
  }

  // Par défaut, retourner le dossier racine
  return mainDir
}

/**
 * Vérifier si un fichier pré-transcodé est disponible.
 * Crée automatiquement .done si le transcodage est complet mais le marqueur manque.
 * Retourne aussi true pour les transcodages partiels (ils seront tronqués à la lecture).
 */
export async function hasPreTranscoded(filepath: string): Promise<boolean> {
  const preTranscodedDir = getPreTranscodedDir(filepath)
  const donePath = path.join(preTranscodedDir, '.done')
  const playlistPath = path.join(preTranscodedDir, 'playlist.m3u8')
  const videoPlaylistPath = path.join(preTranscodedDir, 'video.m3u8')
  
  // Vérifier si le dossier et le master playlist existent
  if (!existsSync(playlistPath)) {
    return false
  }
  
  // Si .done existe, c'est bon
  if (existsSync(donePath)) {
    return true
  }
  
  // Sinon, vérifier si video.m3u8 contient #EXT-X-ENDLIST (transcodage terminé)
  // et créer automatiquement .done
  if (existsSync(videoPlaylistPath)) {
    try {
      const videoContent = await readFile(videoPlaylistPath, 'utf-8')
      if (videoContent.includes('#EXT-X-ENDLIST')) {
        await writeFile(donePath, new Date().toISOString())
        console.log(`[HLS] 📝 .done créé automatiquement pour: ${preTranscodedDir}`)
        return true
      }
      // Même sans #EXT-X-ENDLIST, si le playlist contient des segments,
      // on le considère comme utilisable (sera tronqué aux segments existants)
      if (videoContent.includes('.ts')) {
        console.warn(`[HLS] ⚠️ Pré-transcodage partiel détecté: ${preTranscodedDir}`)
        return true
      }
    } catch (err) {
      console.warn(`[HLS] ⚠️ Erreur vérification video.m3u8:`, err)
    }
  }
  
  return false
}

/** Bytes read from disk per chunk while a segment is streamed. */
const SEGMENT_CHUNK_BYTES = 256 * 1024

const SEGMENT_HEADERS = {
  'Content-Type': 'video/mp2t',
  // Segments never change once written; "private" keeps them out of shared caches
  'Cache-Control': 'private, max-age=31536000, immutable',
  'X-Pre-Transcoded': 'true',
} as const

/**
 * Serve one pre-transcoded segment as a stream.
 *
 * Hot path, called about once per second and per viewer: when the transcoded
 * folder is in memory, the only disk work is open, fstat, the reads and close.
 * No look at the source file, no log line on success.
 *
 * `signal` is the request signal: when the client gives up (HLS.js cancels
 * requests on every seek), the file is closed at once.
 */
export async function servePreTranscodedSegment(
  originalPath: string,
  segment: string,
  signal?: AbortSignal
): Promise<NextResponse> {
  if (!isValidSegmentName(segment)) {
    console.warn(`[HLS-PRE] ⚠️ Nom de segment refusé: ${quoteForLog(segment)}`)
    return NextResponse.json({ error: 'Segment invalide' }, { status: 400 })
  }

  const preTranscodedDir = resolvePreTranscodedDir(originalPath)
  if (!preTranscodedDir) {
    console.warn(`[HLS] ⚠️ Fichier non pré-transcodé: ${path.basename(originalPath)}`)
    return NextResponse.json(
      { error: 'Ce média n\'est pas encore transcodé. Il sera disponible une fois le transcodage terminé.' },
      { status: 404 }
    )
  }

  const segmentPath = resolveInside(preTranscodedDir, segment)
  if (!segmentPath) {
    console.warn(`[HLS-PRE] ⚠️ Chemin de segment refusé: ${quoteForLog(segment)}`)
    return NextResponse.json({ error: 'Segment invalide' }, { status: 400 })
  }

  let handle: FileHandle | null = null
  try {
    handle = await open(segmentPath, 'r')
    const stats = await handle.stat()
    if (!stats.isFile()) {
      throw Object.assign(new Error('Not a regular file'), { code: 'ENOENT' })
    }

    const body = createSegmentStream(handle, stats.size, segment, signal)
    handle = null // the stream owns the file from here
    return new NextResponse(body, {
      headers: { ...SEGMENT_HEADERS, 'Content-Length': stats.size.toString() },
    })
  } catch (error) {
    if (handle) {
      await handle.close().catch(() => undefined)
    }
    return segmentUnavailable(originalPath, preTranscodedDir, segment, error)
  }
}

/**
 * Answer for a segment that cannot be opened. Kept as before: 503 with
 * Retry-After instead of a blunt 404, so HLS.js treats it as retryable.
 */
function segmentUnavailable(
  originalPath: string,
  preTranscodedDir: string,
  segment: string,
  error: unknown
): NextResponse {
  const code = error instanceof Error && 'code' in error ? String(error.code) : ''
  if (code === 'ENOENT') {
    console.warn(`[HLS-PRE] ⚠️ Segment manquant: ${segment} dans ${preTranscodedDir}`)
  } else {
    console.error(`[HLS-PRE] ❌ Erreur lecture segment ${segment} dans ${preTranscodedDir}:`, error)
  }

  // The folder may have moved or been removed: look it up again next time,
  // and force the playlists to be validated again
  preTranscodedDirCache.delete(originalPath)
  invalidatePlaylistCache(preTranscodedDir)

  return new NextResponse(
    JSON.stringify({
      error: 'Segment non disponible (pré-transcodage potentiellement incomplet)',
      segment,
      retryable: true
    }), {
      status: 503,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': '3',
        'X-Pre-Transcoded': 'incomplete',
      }
    }
  )
}

/**
 * Stream `size` bytes of an open file, one chunk per pull (backpressure comes
 * from the consumer, nothing is read ahead). The file is closed exactly once:
 * at the end, on a read error, when the consumer cancels the body, or when
 * the request is aborted.
 */
function createSegmentStream(
  handle: FileHandle,
  size: number,
  segment: string,
  signal?: AbortSignal
): ReadableStream<Uint8Array> {
  let position = 0
  let released = false
  let onAbort: (() => void) | null = null

  const release = async (): Promise<void> => {
    if (released) return
    released = true
    if (onAbort) signal?.removeEventListener('abort', onAbort)
    try {
      // close() waits for a read in flight before closing the descriptor
      await handle.close()
    } catch (error) {
      console.error(`[HLS-PRE] ❌ Erreur fermeture segment ${segment}:`, error)
    }
  }

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      if (size === 0 || signal?.aborted) {
        await release()
        controller.close()
        return
      }
      onAbort = () => {
        void release()
        try {
          controller.error(new Error('Request aborted'))
        } catch {
          // The stream was already closed or cancelled: nothing left to signal
        }
      }
      signal?.addEventListener('abort', onAbort, { once: true })
    },

    async pull(controller) {
      if (released) return
      const length = Math.min(SEGMENT_CHUNK_BYTES, size - position)
      const chunk = Buffer.allocUnsafe(length)
      try {
        const { bytesRead } = await handle.read(chunk, 0, length, position)
        if (released) return
        if (bytesRead === 0) {
          throw new Error(`Segment shorter than expected (${position}/${size} bytes)`)
        }
        position += bytesRead
        controller.enqueue(bytesRead === length ? chunk : chunk.subarray(0, bytesRead))
        if (position >= size) {
          await release()
          controller.close()
        }
      } catch (error) {
        if (released) return
        console.error(`[HLS-PRE] ❌ Erreur lecture segment ${segment}:`, error)
        await release()
        controller.error(error)
      }
    },

    async cancel() {
      await release()
    },
  })
}

/** Servir une playlist de variante pré-transcodée (avec validation des segments) */
export async function servePreTranscodedVariant(
  originalPath: string,
  preTranscodedDir: string,
  variant: string,
  timestamp: string
): Promise<NextResponse> {
  // Security: a plain .m3u8 file name, and a path that stays inside the folder
  const variantPath = isValidVariantName(variant) ? resolveInside(preTranscodedDir, variant) : null
  if (!variantPath) {
    console.warn(`[HLS-PRE] ⚠️ Nom de variante refusé: ${quoteForLog(variant)}`)
    return NextResponse.json({ error: 'Variante invalide' }, { status: 400 })
  }
  
  if (!existsSync(variantPath)) {
    return NextResponse.json({ error: `Variante ${variant} non trouvée` }, { status: 404 })
  }
  
  try {
    // Vérifier le cache de playlist validée
    const cacheKey = `${preTranscodedDir}/${variant}`
    const cached = validatedPlaylistCache.get(cacheKey)
    const cacheMaxAge = 5 * 60 * 1000 // 5 minutes
    
    let variantContent: string
    let isIncomplete = false
    
    if (cached && (Date.now() - cached.validatedAt) < cacheMaxAge) {
      variantContent = cached.content
      isIncomplete = cached.isIncomplete
    } else {
      const rawContent = await readFile(variantPath, 'utf-8')
      const validated = validateAndTruncatePlaylist(rawContent, preTranscodedDir)
      variantContent = rewriteSegmentUrls(validated.content, originalPath)
      isIncomplete = validated.isIncomplete
      
      // Mettre en cache
      validatedPlaylistCache.set(cacheKey, {
        content: variantContent,
        validatedAt: Date.now(),
        isIncomplete
      })
      
      if (isIncomplete) {
        console.warn(`[${timestamp}] [HLS-PRE] ⚠️ Variante ${variant} tronquée: ${validated.totalSegments} → ${validated.validSegments} segments`)
      }
    }
    
    return new NextResponse(variantContent, {
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl',
        // Cache plus court si playlist tronquée (le re-transcodage pourrait compléter)
        'Cache-Control': isIncomplete ? 'no-cache' : 'private, max-age=3600',
        'X-Pre-Transcoded': isIncomplete ? 'partial' : 'true',
      }
    })
  } catch (error) {
    console.error(`[${timestamp}] [HLS-PRE] ❌ Erreur lecture variante ${variant}:`, error)
    return NextResponse.json({ error: 'Erreur lecture variante' }, { status: 500 })
  }
}

/** Servir le master playlist pré-transcodé */
export async function servePreTranscodedPlaylist(
  originalPath: string,
  preTranscodedDir: string,
  timestamp: string
): Promise<NextResponse> {
  const playlistPath = path.join(preTranscodedDir, 'playlist.m3u8')
  
  if (!existsSync(playlistPath)) {
    return NextResponse.json({ error: 'Playlist non trouvé' }, { status: 404 })
  }
  
  try {
    let playlistContent = await readFile(playlistPath, 'utf-8')
    
    const isMasterPlaylist = playlistContent.includes('#EXT-X-STREAM-INF') || 
                             playlistContent.includes('#EXT-X-MEDIA')
    
    if (isMasterPlaylist) {
      playlistContent = rewriteMasterPlaylistUrls(playlistContent, originalPath)
    } else {
      playlistContent = rewriteSegmentUrls(playlistContent, originalPath)
    }

    return new NextResponse(playlistContent, {
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Cache-Control': 'private, max-age=3600',
        'X-Pre-Transcoded': 'true',
        'X-Seek-Mode': 'instant',
      }
    })
  } catch (error) {
    console.error(`[${timestamp}] [HLS-PRE] ❌ Erreur:`, error)
    return NextResponse.json({ error: 'Erreur playlist' }, { status: 500 })
  }
}

/** Réécrire les URLs des segments .ts vers l'API */
function rewriteSegmentUrls(content: string, originalPath: string): string {
  const lines = content.split('\n')
  const modifiedLines = lines.map(line => {
    if (line.endsWith('.ts')) {
      const segmentName = path.basename(line)
      return `/api/hls?path=${encodeURIComponent(originalPath)}&segment=${segmentName}`
    }
    return line
  })
  return modifiedLines.join('\n')
}

/** Réécrire les URLs d'un master playlist (variantes + audio alternates) */
function rewriteMasterPlaylistUrls(content: string, originalPath: string): string {
  const lines = content.split('\n')
  const modifiedLines = lines.map(line => {
    // Références aux playlists de variantes (stream_X.m3u8)
    if (line.endsWith('.m3u8') && !line.startsWith('#')) {
      const variantFile = path.basename(line)
      return `/api/hls?path=${encodeURIComponent(originalPath)}&variant=${variantFile}`
    }
    // URI dans EXT-X-MEDIA (audio alternates)
    if (line.includes('URI="') && line.includes('.m3u8')) {
      return line.replace(/URI="([^"]+\.m3u8)"/, (_, file) => {
        const variantFile = path.basename(file)
        return `URI="/api/hls?path=${encodeURIComponent(originalPath)}&variant=${variantFile}"`
      })
    }
    return line
  })
  return modifiedLines.join('\n')
}

/**
 * Valider une playlist HLS et la tronquer aux segments réellement présents sur disque.
 * Détecte les pré-transcodages incomplets et coupe la playlist proprement.
 */
function validateAndTruncatePlaylist(
  content: string,
  preTranscodedDir: string
): { content: string; isIncomplete: boolean; totalSegments: number; validSegments: number } {
  const lines = content.split('\n')
  const resultLines: string[] = []
  let totalSegments = 0
  let validSegments = 0
  let isIncomplete = false
  let lastValidExtinf: string | null = null
  
  for (const line of lines) {
    // Compter les segments
    if (line.trim().endsWith('.ts')) {
      totalSegments++
      const segmentFile = path.basename(line.trim())
      const segmentPath = path.join(preTranscodedDir, segmentFile)
      
      if (existsSync(segmentPath)) {
        validSegments++
        // Ajouter le #EXTINF précédent s'il y en a un en attente
        if (lastValidExtinf) {
          resultLines.push(lastValidExtinf)
          lastValidExtinf = null
        }
        resultLines.push(line)
      } else {
        // Segment manquant : on tronque ici
        isIncomplete = true
        lastValidExtinf = null
        break
      }
    } else if (line.startsWith('#EXTINF:')) {
      // Garder le #EXTINF en attente (il sera ajouté si le segment existe)
      lastValidExtinf = line
    } else if (line === '#EXT-X-ENDLIST' && isIncomplete) {
      // Ne pas inclure #EXT-X-ENDLIST si on a tronqué
      // (le player comprendra que le stream est terminé avec un ENDLIST propre)
      continue
    } else {
      resultLines.push(line)
    }
  }
  
  // Ajouter #EXT-X-ENDLIST à la fin pour indiquer la fin propre du stream
  // Cela évite que HLS.js tente de recharger la playlist en boucle
  if (isIncomplete && !resultLines.includes('#EXT-X-ENDLIST')) {
    resultLines.push('#EXT-X-ENDLIST')
  }
  
  return {
    content: resultLines.join('\n'),
    isIncomplete,
    totalSegments,
    validSegments
  }
}

/** Invalider le cache de playlist pour un dossier donné */
function invalidatePlaylistCache(preTranscodedDir: string): void {
  for (const key of validatedPlaylistCache.keys()) {
    if (key.startsWith(preTranscodedDir)) {
      validatedPlaylistCache.delete(key)
    }
  }
}
