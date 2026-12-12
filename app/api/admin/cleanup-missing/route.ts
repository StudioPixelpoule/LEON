/**
 * API Route: Nettoyer les films dont le fichier n'existe plus
 *
 * GET /api/admin/cleanup-missing : aperçu (simulation), ne supprime rien.
 *   Liste les films dont le fichier est absent, avec leur identifiant.
 * POST /api/admin/cleanup-missing, corps { ids: string[] } : retire du
 *   catalogue les films de l'aperçu, et eux seulement (ADMIN-6D) :
 *   - un identifiant absent de la liste n'est jamais touché ;
 *   - un film dont le fichier est revenu depuis l'aperçu est gardé et signalé
 *     (`status: 'kept'`, compté dans `result.kept`).
 *   Sans liste valide, rien n'est supprimé (400).
 *
 * Garde-fous, communs à l'aperçu et au retrait (lib/missing-films-guard.ts) :
 * la route refuse d'agir, sans rien supprimer, si le dossier des films est
 * illisible ou vide, ou si les films disparus dépassent une part anormale du
 * catalogue. Réponse 409 { success: false, refused: 'folder' | 'threshold', error }.
 *
 * POST ?dryRun=true reste une simulation, comme GET.
 * Un fichier est cherché sous les deux écritures possibles de ses accents.
 *
 * Outside the NAS: 503 nas-only before any work (lib/nas-only.ts),
 *   the preview (GET) included: it reads the films folder.
 *
 * ⚠️ Route admin - Authentification requise
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, authErrorResponse } from '@/lib/api-auth'
import { nasOnlyRefusal } from '@/lib/api-nas-only'
import { createSupabaseAdmin } from '@/lib/supabase'
import { invalidateMediaCaches } from '@/lib/cache-invalidation'
import {
  filmFileExists,
  folderRefusal,
  thresholdRefusal,
  type MissingFilmsRefusal,
} from '@/lib/missing-films-guard'

// Forcer le rendu dynamique
export const dynamic = 'force-dynamic'

// Taille des lots pour parallélisation
const BATCH_SIZE = 50
/** More ids than this in one removal cannot come from a preview */
const MAX_IDS = 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface FilmRow {
  id: string
  title: string
  pcloud_fileid: string | null
}

interface CleanupDetail {
  id: string
  title: string
  filepath: string
  status: 'deleted' | 'error' | 'kept'
  error?: string
}

interface CleanupResult {
  checked: number
  missing: number
  deleted: number
  /** Films of the preview whose file is back: not removed */
  kept: number
  errors: number
  details: CleanupDetail[]
}

function refusedResponse(refusal: MissingFilmsRefusal): NextResponse {
  console.warn(`[CLEANUP] Refusé (${refusal.reason}) : ${refusal.message}`)
  return NextResponse.json(
    { success: false, refused: refusal.reason, error: refusal.message },
    { status: 409 }
  )
}

/** The ids sent by the screen, null when the body does not carry a usable list */
async function requestedIds(request: NextRequest): Promise<Set<string> | null> {
  const body = (await request.json().catch(() => null)) as { ids?: unknown } | null
  const ids = body?.ids
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_IDS) return null
  if (!ids.every((id): id is string => typeof id === 'string' && UUID.test(id))) return null
  return new Set(ids)
}

/** Films among `films` whose file cannot be found, checked in parallel batches */
async function filmsWithoutFile(films: Array<FilmRow & { pcloud_fileid: string }>) {
  const missing: typeof films = []
  for (let i = 0; i < films.length; i += BATCH_SIZE) {
    const batch = films.slice(i, i + BATCH_SIZE)
    const results = await Promise.all(
      batch.map(async (film) => ({ film, exists: await filmFileExists(film.pcloud_fileid) }))
    )
    for (const { film, exists } of results) {
      if (!exists) missing.push(film)
    }
    if ((i + BATCH_SIZE) % 500 === 0 || i + BATCH_SIZE >= films.length) {
      console.log(`[CLEANUP] 📊 Vérifié ${Math.min(i + BATCH_SIZE, films.length)}/${films.length} fichiers`)
    }
  }
  return missing
}

async function cleanup(request: NextRequest, dryRun: boolean) {
  // Vérification admin OBLIGATOIRE
  const { user, error: authError, status: authStatus } = await requireAdmin(request)
  if (authError || !user) {
    console.warn('[CLEANUP] Tentative non autorisée')
    return authErrorResponse(authError || 'Accès refusé', authStatus ?? 403)
  }
  // The preview too: it reads the films folder of the NAS
  const offNas = nasOnlyRefusal(`${request.method} /api/admin/cleanup-missing`)
  if (offNas) return offNas

  try {
    let ids: Set<string> | null = null
    if (!dryRun) {
      ids = await requestedIds(request)
      if (!ids) {
        return NextResponse.json(
          { success: false, error: "Liste des films à retirer absente ou invalide : rien n'est retiré." },
          { status: 400 }
        )
      }
    }

    console.log(`[CLEANUP] 🧹 Démarré par admin: ${user.email} ${dryRun ? '(simulation)' : `(${ids?.size} film(s) de l'aperçu)`}`)

    const unreadable = await folderRefusal()
    if (unreadable) return refusedResponse(unreadable)

    const supabase = createSupabaseAdmin()

    // Note: pcloud_fileid contient le chemin du fichier (héritage de l'ancien système pCloud)
    const { data: allMedia, error: fetchError } = await supabase
      .from('media')
      .select('id, title, pcloud_fileid')
      .order('title')

    if (fetchError) {
      console.error('[CLEANUP] ❌ Erreur récupération médias:', fetchError)
      return NextResponse.json({ error: fetchError.message }, { status: 500 })
    }

    const films = ((allMedia ?? []) as FilmRow[])
      .filter((film): film is FilmRow & { pcloud_fileid: string } => !!film.pcloud_fileid)

    // The removal only ever looks at the films of the preview
    const candidates = ids ? films.filter((film) => ids.has(film.id)) : films
    const missingFilms = await filmsWithoutFile(candidates)

    // Measured against every film with a file, as in the preview
    const abnormal = thresholdRefusal(missingFilms.length, films.length)
    if (abnormal) return refusedResponse(abnormal)

    const result: CleanupResult = {
      checked: dryRun ? films.length : candidates.length,
      missing: missingFilms.length,
      deleted: 0,
      kept: 0,
      errors: 0,
      details: [],
    }
    console.log(`[CLEANUP] ❌ ${missingFilms.length} fichiers manquants trouvés`)

    if (dryRun) {
      for (const film of missingFilms) {
        result.details.push({ id: film.id, title: film.title, filepath: film.pcloud_fileid, status: 'deleted' })
      }
    } else {
      const stillMissing = new Set(missingFilms.map((film) => film.id))
      for (const film of candidates) {
        if (!stillMissing.has(film.id)) {
          result.kept += 1
          result.details.push({ id: film.id, title: film.title, filepath: film.pcloud_fileid, status: 'kept' })
        }
      }
      if (result.kept > 0) console.log(`[CLEANUP] ↩️ ${result.kept} film(s) revenu(s) depuis l'aperçu, gardé(s)`)

      for (let i = 0; i < missingFilms.length; i += BATCH_SIZE) {
        const batch = missingFilms.slice(i, i + BATCH_SIZE)
        const { error: deleteError } = await supabase
          .from('media')
          .delete()
          .in('id', batch.map((film) => film.id))

        if (deleteError) {
          result.errors += batch.length
          for (const film of batch) {
            result.details.push({ id: film.id, title: film.title, filepath: film.pcloud_fileid, status: 'error', error: deleteError.message })
          }
          console.error('[CLEANUP] ❌ Erreur suppression batch:', deleteError)
        } else {
          result.deleted += batch.length
          for (const film of batch) {
            result.details.push({ id: film.id, title: film.title, filepath: film.pcloud_fileid, status: 'deleted' })
          }
          console.log(`[CLEANUP] 🗑️ Supprimé ${batch.length} médias`)
        }
      }
    }

    console.log(`[CLEANUP] ✅ Terminé: ${result.missing} manquants, ${result.deleted} supprimés, ${result.kept} gardés`)
    if (result.deleted > 0) invalidateMediaCaches()

    return NextResponse.json({
      success: true,
      dryRun,
      message: dryRun
        ? `Simulation: ${result.missing} médias seraient supprimés`
        : `${result.deleted} médias orphelins supprimés`,
      result,
    })
  } catch (error) {
    console.error('[CLEANUP] ❌ Erreur:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Erreur inconnue' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  // POST ?dryRun=true stays a simulation, as before
  return cleanup(request, request.nextUrl.searchParams.get('dryRun') === 'true')
}

// GET pour avoir un aperçu sans supprimer
export async function GET(request: NextRequest) {
  return cleanup(request, true)
}
