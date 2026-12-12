/**
 * API: Gestion de la queue de transcodage
 * 
 * GET  /api/admin/transcode-queue - Liste la queue
 * POST /api/admin/transcode-queue - Actions of the Transcodage screen on the queue
 *   - action: 'move-to-top' | 'remove' | 'dismiss-failed' | 'retry-failed'
 *   - jobId: string (pour move-to-top, remove, retry-failed ;
 *            facultatif pour dismiss-failed : sans jobId, tous les échecs sont effacés)
 * Outside the NAS: 503 nas-only before any work (lib/nas-only.ts),
 *   for POST; GET stays readable everywhere.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, authErrorResponse } from '@/lib/api-auth'
import { nasOnlyRefusal } from '@/lib/api-nas-only'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  // Vérification admin OBLIGATOIRE
  const { user, error: authError, status: authStatus } = await requireAdmin(request)
  if (authError || !user) {
    return authErrorResponse(authError || 'Accès refusé', authStatus ?? 403)
  }

  try {
    const transcodingServiceModule = await import('@/lib/transcoding-service')
    const transcodingService = transcodingServiceModule.default
    
    const queue = transcodingService.getQueue()
    const stats = await transcodingService.getStats()
    
    return NextResponse.json({
      success: true,
      failedJobs: transcodingService.getFailedJobs(),
      queue: queue.map(job => ({
        id: job.id,
        filename: job.filename,
        filepath: job.filepath,
        status: job.status,
        progress: job.progress,
        priority: job.priority,
        fileSize: job.fileSize,
        mtime: job.mtime,
        startedAt: job.startedAt,
        error: job.error
      })),
      currentJob: stats.currentJob ? {
        id: stats.currentJob.id,
        filename: stats.currentJob.filename,
        progress: stats.currentJob.progress,
        speed: stats.currentJob.speed,
        startedAt: stats.currentJob.startedAt
      } : null,
      stats: {
        totalPending: queue.length,
        isRunning: stats.isRunning,
        isPaused: stats.isPaused,
        suspendedForPlayback: stats.suspendedForPlayback,
        pauseReason: stats.pauseReason,
        estimatedTimeRemaining: stats.estimatedTimeRemaining
      }
    })
  } catch (error) {
    console.error('Erreur lecture queue:', error)
    return NextResponse.json(
      { error: 'Erreur lecture queue' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  // Vérification admin OBLIGATOIRE
  const { user, error: authError, status: authStatus } = await requireAdmin(request)
  if (authError || !user) {
    return authErrorResponse(authError || 'Accès refusé', authStatus ?? 403)
  }
  const offNas = nasOnlyRefusal('POST /api/admin/transcode-queue')
  if (offNas) return offNas

  try {
    const body = await request.json()
    const { action, jobId } = body
    
    const transcodingServiceModule = await import('@/lib/transcoding-service')
    const transcodingService = transcodingServiceModule.default
    
    let success = false
    let message = ''
    
    switch (action) {
      case 'move-to-top':
        if (!jobId) {
          return NextResponse.json({ error: 'jobId requis' }, { status: 400 })
        }
        success = await transcodingService.moveJobToTop(jobId)
        message = success ? 'Job placé en tête de queue' : 'Impossible de déplacer le job'
        break
        
      case 'remove':
        if (!jobId) {
          return NextResponse.json({ error: 'jobId requis' }, { status: 400 })
        }
        success = await transcodingService.cancelJob(jobId)
        message = success ? 'Job supprimé' : 'Job non trouvé'
        break
        
      case 'dismiss-failed': {
        if (jobId !== undefined && typeof jobId !== 'string') {
          return NextResponse.json({ error: 'jobId doit être une chaîne' }, { status: 400 })
        }
        const dismissed = await transcodingService.dismissFailed(jobId)
        // Without an id, an empty list of failures is not an error.
        success = jobId === undefined || dismissed > 0
        message = jobId === undefined
          ? `${dismissed} échec(s) effacé(s)`
          : success ? 'Échec effacé' : 'Échec non trouvé'
        break
      }

      case 'retry-failed': {
        if (typeof jobId !== 'string' || !jobId) {
          return NextResponse.json({ error: 'jobId requis' }, { status: 400 })
        }
        const retried = await transcodingService.retryFailed(jobId)
        success = retried.found
        message = retried.found ? 'Fichier remis en file' : 'Échec non trouvé'
        break
      }

      default:
        return NextResponse.json(
          { error: `Action inconnue: ${action}` },
          { status: 400 }
        )
    }
    
    // Retourner la queue mise à jour
    const queue = transcodingService.getQueue()
    const stats = await transcodingService.getStats()
    
    return NextResponse.json({
      success,
      message,
      queue: queue.map(job => ({
        id: job.id,
        filename: job.filename,
        status: job.status,
        progress: job.progress
      })),
      stats: {
        totalPending: queue.length,
        isRunning: stats.isRunning,
        isPaused: stats.isPaused,
        suspendedForPlayback: stats.suspendedForPlayback,
        pauseReason: stats.pauseReason,
        failedFiles: stats.failedFiles
      }
    })
    
  } catch (error) {
    console.error('Erreur action queue:', error)
    return NextResponse.json(
      { error: 'Erreur lors de l\'action' },
      { status: 500 }
    )
  }
}
