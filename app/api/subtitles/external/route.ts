import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, authErrorResponse } from '@/lib/api-auth'
import { readFile } from 'fs/promises'
import path from 'path'
import { validateMediaPath } from '@/lib/path-validator'

// Forcer le rendu dynamique (évite le prerendering statique)
export const dynamic = 'force-dynamic'

/**
 * API pour charger des sous-titres SRT externes
 * Cherche un fichier .srt/.fr.srt/.en.srt à côté de la vidéo
 */
export async function GET(request: NextRequest) {
  // Signed-in users only
  const authResult = await requireAuth(request)
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }

  const searchParams = request.nextUrl.searchParams
  const filepathRaw = searchParams.get('path')
  const lang = searchParams.get('lang') || 'fr' // Langue par défaut : français

  if (!filepathRaw) {
    return NextResponse.json({ error: 'Paramètre path manquant' }, { status: 400 })
  }
  
  // Same security checks as the other media routes. No Unicode form is
  // imposed: the subtitle files are looked up under each form below.
  const pathValidation = validateMediaPath(filepathRaw, { checkDisk: false })
  if (!pathValidation.valid || !pathValidation.normalized) {
    return NextResponse.json({ error: pathValidation.error || 'Chemin invalide' }, { status: 400 })
  }
  const filepath = pathValidation.normalized
  
  try {
    // Générer les chemins possibles pour les sous-titres
    const videoDir = path.dirname(filepath)
    const videoBasename = path.basename(filepath, path.extname(filepath))
    
    // Ordre de recherche : .lang.srt, .srt
    const possiblePaths = [
      path.join(videoDir, `${videoBasename}.${lang}.srt`),
      path.join(videoDir, `${videoBasename}.srt`),
    ]
    
    console.log(`[SUBTITLES] Recherche sous-titres externes pour: ${videoBasename}`)
    console.log(`[SUBTITLES]   Chemin vidéo: ${filepath}`)
    console.log(`[SUBTITLES]   Dossier vidéo: ${videoDir}`)
    console.log(`[SUBTITLES]   Langue demandée: ${lang}`)
    
    // Chercher le premier fichier existant. Each candidate goes through the
    // path validator: security checks, then the Unicode form present on disk.
    let srtPath: string | null = null
    for (const p of possiblePaths) {
      console.log(`[SUBTITLES]   Test: ${p}`)
      const found = validateMediaPath(p, { requireExists: true })
      if (found.valid && found.normalized) {
        srtPath = found.normalized
        console.log(`[SUBTITLES] Trouvé: ${path.basename(srtPath)}`)
        break
      }
      console.log(`[SUBTITLES]   Non trouvé: ${path.basename(p)}`)
    }
    
    if (!srtPath) {
      console.warn(`⚠️ Aucun fichier SRT trouvé pour ${videoBasename}`)
      console.warn(`   Chemins testés:`, possiblePaths.map(p => path.basename(p)))
      return NextResponse.json({ 
        error: 'Aucun sous-titre externe trouvé',
        searched: possiblePaths.map(p => path.basename(p)),
        videoDir,
        videoBasename
      }, { status: 404 })
    }
    
    // Lire le fichier SRT
    const srtContent = await readFile(srtPath, 'utf-8')
    
    // Convertir SRT en WebVTT (simple)
    const vttContent = convertSRTtoWebVTT(srtContent)
    
    console.log(`[SUBTITLES] Sous-titres externes chargés: ${path.basename(srtPath)} (${vttContent.length} caractères)`)
    
    return new NextResponse(vttContent, {
      headers: {
        'Content-Type': 'text/vtt; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      }
    })
  } catch (error) {
    console.error('❌ Erreur chargement sous-titres externes:', error)
    return NextResponse.json({ 
      error: 'Erreur serveur',
      details: error instanceof Error ? error.message : 'Erreur inconnue'
    }, { status: 500 })
  }
}

/**
 * Convertir SRT en WebVTT
 */
function convertSRTtoWebVTT(srt: string): string {
  // Remplacer les timecodes SRT (00:00:00,000) par WebVTT (00:00:00.000)
  let vtt = srt.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
  
  // Ajouter l'en-tête WebVTT
  vtt = 'WEBVTT\n\n' + vtt
  
  return vtt
}

