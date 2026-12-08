/**
 * API Route: Gestion du transcodage
 * 
 * GET /api/transcode - Obtenir les statistiques et la queue
 *   Each finished conversion of `completed` carries `title` (ADMIN-6D): its
 *   catalogue title found by its path (film, or "Série (SxEy)"), read-only;
 *   absent when no film or episode matches, or when the database is unreachable.
 * POST /api/transcode - Actions: start, pause, resume, stop, scan
 *   'start' and 'resume' answer as soon as the service has taken the order:
 *   the queue keeps being processed in the background.
 * DELETE /api/transcode?jobId=xxx - Annuler un job
 * ⚠️ Route admin - Authentification requise pour POST et DELETE
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, authErrorResponse } from '@/lib/api-auth'
import transcodingService from '@/lib/transcoding-service'
import fileWatcher from '@/lib/file-watcher'
import { createSupabaseAdmin } from '@/lib/supabase'
import { catalogTitlesByPath, type CatalogTitlesClient } from '@/lib/catalog-titles'
import type { TranscodeJob } from '@/lib/transcoding/types'

export const dynamic = 'force-dynamic'

/** Finished conversions with their catalogue title; unchanged when it cannot be read */
async function withCatalogTitles(jobs: TranscodeJob[]): Promise<Array<TranscodeJob & { title?: string }>> {
  if (jobs.length === 0) return jobs
  try {
    const client = createSupabaseAdmin() as unknown as CatalogTitlesClient
    const titles = await catalogTitlesByPath(client, jobs.map((job) => job.filepath))
    return jobs.map((job) => {
      const title = titles.get(job.filepath)
      return title ? { ...job, title } : job
    })
  } catch (error) {
    console.warn('[TRANSCODE] Catalogue titles unavailable:', error instanceof Error ? error.message : error)
    return jobs
  }
}

export async function GET(request: NextRequest) {
  // Admins only
  const authResult = await requireAdmin(request)
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }

  try {
    const searchParams = request.nextUrl.searchParams
    const quick = searchParams.get('quick') === 'true'
    
    // Mode rapide: stats + queue seulement (pour polling fréquent)
    const stats = await transcodingService.getStats()
    const queue = transcodingService.getQueue()
    const completed = transcodingService.getCompletedJobs()
    const watcherStats = fileWatcher.getStats()

    const response: Record<string, unknown> = {
      stats,
      queue: queue.slice(0, 50), // Limiter à 50 pour la performance
      completed: await withCatalogTitles(completed.slice(-20)), // 20 derniers terminés
      failed: transcodingService.getFailedJobs(),
      watcher: watcherStats
    }

    // Mode complet: inclure la liste des transcodés (lourd)
    if (!quick) {
      response.transcoded = await transcodingService.listTranscoded()
    }

    return NextResponse.json(response)
  } catch (error) {
    console.error('❌ Erreur GET /api/transcode:', error)
    return NextResponse.json(
      { error: 'Erreur récupération statistiques' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  // Vérification admin OBLIGATOIRE
  const { user, error: authError, status: authStatus } = await requireAdmin(request)
  if (authError || !user) {
    console.warn('[TRANSCODE] Tentative POST non autorisée')
    return authErrorResponse(authError || 'Accès refusé', authStatus ?? 403)
  }
  
  try {
    const body = await request.json()
    const { action, filepath, priority } = body
    
    console.log(`[TRANSCODE] Action "${action}" par admin: ${user.email}`)

    switch (action) {
      case 'start':
        await transcodingService.start()
        return NextResponse.json({ success: true, message: 'Transcodage démarré' })

      case 'pause':
        await transcodingService.pause()
        return NextResponse.json({ success: true, message: 'Transcodage en pause' })

      case 'resume':
        await transcodingService.resume()
        return NextResponse.json({ success: true, message: 'Transcodage repris' })

      case 'stop':
        await transcodingService.stop()
        return NextResponse.json({ success: true, message: 'Transcodage arrêté' })

      case 'scan':
        // Scan avec priorité par date (toujours derniers ajouts en premier)
        const count = await transcodingService.scanAndQueue()
        return NextResponse.json({ 
          success: true, 
          message: `${count} films ajoutés à la queue`,
          count 
        })

      case 'add':
        if (!filepath) {
          return NextResponse.json(
            { error: 'filepath requis' },
            { status: 400 }
          )
        }
        const job = await transcodingService.addToQueue(filepath, priority === 'high')
        return NextResponse.json({ 
          success: true, 
          message: 'Film ajouté à la queue',
          job 
        })

      case 'start-watcher':
        await fileWatcher.start()
        return NextResponse.json({ success: true, message: 'Watcher démarré' })

      case 'stop-watcher':
        fileWatcher.stop()
        return NextResponse.json({ success: true, message: 'Watcher arrêté' })

      case 'rescan-watcher':
        const newFiles = await fileWatcher.rescan()
        return NextResponse.json({ 
          success: true, 
          message: `${newFiles} nouveaux fichiers détectés`,
          count: newFiles
        })

      case 'set-autostart':
        const enabled = body.enabled !== false
        transcodingService.setAutoStart(enabled)
        return NextResponse.json({ 
          success: true, 
          message: `Auto-start ${enabled ? 'activé' : 'désactivé'}` 
        })

      case 'save-state':
        await transcodingService.saveState()
        return NextResponse.json({ success: true, message: 'État sauvegardé' })

      case 'cleanup-incomplete':
        const result = await transcodingService.cleanupIncomplete()
        return NextResponse.json({ 
          success: true, 
          message: `${result.cleaned.length} transcodages incomplets supprimés, ${result.kept.length} conservés`,
          cleaned: result.cleaned,
          kept: result.kept
        })

      case 'sync-transcoded':
        // Synchronise le statut is_transcoded en vérifiant les fichiers sur disque
        const fixed = await transcodingService.syncTranscodedStatus()
        return NextResponse.json({ 
          success: true, 
          message: `${fixed} média(s) synchronisé(s)`,
          fixed
        })

      default:
        return NextResponse.json(
          { error: `Action inconnue: ${action}` },
          { status: 400 }
        )
    }
  } catch (error) {
    console.error('❌ Erreur POST /api/transcode:', error)
    return NextResponse.json(
      { error: 'Erreur action transcodage' },
      { status: 500 }
    )
  }
}

export async function DELETE(request: NextRequest) {
  // Vérification admin OBLIGATOIRE
  const { user, error: authError, status: authStatus } = await requireAdmin(request)
  if (authError || !user) {
    console.warn('[TRANSCODE] Tentative DELETE non autorisée')
    return authErrorResponse(authError || 'Accès refusé', authStatus ?? 403)
  }
  
  try {
    const searchParams = request.nextUrl.searchParams
    const jobId = searchParams.get('jobId')
    const filepath = searchParams.get('filepath')
    const folder = searchParams.get('folder')
    
    console.log(`[TRANSCODE] DELETE par admin: ${user.email}`, { jobId, filepath, folder })

    if (jobId) {
      const success = await transcodingService.cancelJob(jobId)
      return NextResponse.json({ 
        success, 
        message: success ? 'Job annulé' : 'Job non trouvé' 
      })
    }

    if (filepath) {
      const success = await transcodingService.cleanupTranscoded(filepath)
      return NextResponse.json({ 
        success, 
        message: success ? 'Fichiers nettoyés' : 'Erreur nettoyage' 
      })
    }

    if (folder) {
      const success = await transcodingService.deleteTranscoded(folder)
      return NextResponse.json({ 
        success, 
        message: success ? 'Film transcodé supprimé' : 'Erreur suppression' 
      })
    }

    return NextResponse.json(
      { error: 'jobId, filepath ou folder requis' },
      { status: 400 }
    )
  } catch (error) {
    console.error('❌ Erreur DELETE /api/transcode:', error)
    return NextResponse.json(
      { error: 'Erreur suppression' },
      { status: 500 }
    )
  }
}
