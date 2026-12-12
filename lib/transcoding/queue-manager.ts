/**
 * Gestion de la queue de transcodage
 * Ajout, suppression, réordonnancement, gestion des doublons
 */

import { stat } from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import type { TranscodeJob } from './types'
import { getOutputDir, findCompletedTranscodedDir } from './media-scanner'
import { importIgnoreReason, IMPORT_IGNORE_MESSAGES } from '@/lib/watcher/import-rule'

/** Contexte partagé de la queue (état mutable du service) */
export interface QueueContext {
  queue: TranscodeJob[]
  activeJobs: Map<string, TranscodeJob>
  completedJobs: TranscodeJob[]
  saveState: () => Promise<void>
}

/**
 * Ajouter un fichier à la queue avec gestion ultra-stricte des doublons
 */
export async function addToQueue(
  ctx: QueueContext,
  filepath: string,
  highPriority: boolean = false
): Promise<TranscodeJob | null> {
  const normalizedPath = path.normalize(filepath)
  const filename = path.basename(filepath)
  const normalizedFilename = filename.toLowerCase().trim()

  // A file the import ignores is never converted, whoever asks (lib/watcher/import-rule.ts)
  const ignored = importIgnoreReason(filepath)
  if (ignored) {
    console.warn(`[TRANSCODE] Not queued, ignored by the import (${IMPORT_IGNORE_MESSAGES[ignored]}): ${filename}`)
    return null
  }

  // Vérification par filename (insensible à la casse)
  const existingByFilename = ctx.queue.find(j => j.filename.toLowerCase().trim() === normalizedFilename)
  if (existingByFilename) {
    console.log(`[TRANSCODE] [DOUBLON] Fichier déjà dans la queue: ${filename}`)
    if (highPriority) {
      existingByFilename.priority = Date.now()
      ctx.queue.sort((a, b) => b.priority - a.priority)
      await ctx.saveState()
    }
    return existingByFilename
  }

  // Vérification par chemin complet
  const existingByPath = ctx.queue.find(j => path.normalize(j.filepath) === normalizedPath)
  if (existingByPath) {
    console.log(`[TRANSCODE] [DOUBLON] Chemin déjà dans la queue: ${filename}`)
    if (highPriority) {
      existingByPath.priority = Date.now()
      ctx.queue.sort((a, b) => b.priority - a.priority)
      await ctx.saveState()
    }
    return existingByPath
  }

  // Vérification jobs en cours
  for (const [, activeJob] of ctx.activeJobs) {
    if (activeJob.filename.toLowerCase().trim() === normalizedFilename ||
        path.normalize(activeJob.filepath) === normalizedPath) {
      console.log(`[TRANSCODE] [DOUBLON] Fichier en cours de transcodage: ${filename}`)
      return activeJob
    }
  }

  // Vérification jobs récemment complétés
  const recentlyCompleted = ctx.completedJobs.find(j =>
    j.filename.toLowerCase().trim() === normalizedFilename ||
    path.normalize(j.filepath) === normalizedPath
  )
  if (recentlyCompleted) {
    console.log(`[TRANSCODE] [DOUBLON] Fichier déjà transcodé: ${filename}`)
    return null
  }

  // Finished transcode on disk, whatever the Unicode form of its folder name
  const existingDir = await findCompletedTranscodedDir(filepath)
  if (existingDir) {
    console.log(`[TRANSCODE] Already transcoded (on disk): ${filename} → ${existingDir}`)
    return null
  }

  // A new transcode always writes where getOutputDir says
  const outputDir = getOutputDir(filepath)

  // Obtenir les stats du fichier
  let fileSize = 0
  let mtime = new Date().toISOString()
  try {
    const stats = await stat(filepath)
    fileSize = stats.size
    mtime = stats.mtime.toISOString()
  } catch (error) {
    console.warn('[TRANSCODE] Impossible d\'obtenir stats fichier:', error instanceof Error ? error.message : error)
  }

  const job: TranscodeJob = {
    id: crypto.randomUUID(),
    filepath,
    filename,
    outputDir,
    status: 'pending',
    progress: 0,
    priority: highPriority ? Date.now() : 0,
    fileSize,
    mtime
  }

  if (highPriority) {
    ctx.queue.unshift(job)
  } else {
    ctx.queue.push(job)
  }

  await ctx.saveState()
  console.log(`[TRANSCODE] Ajouté à la queue: ${filename} (priorité: ${highPriority ? 'haute' : 'normale'})`)
  return job
}

/**
 * Annuler un job (actif ou en queue)
 */
export async function cancelJob(
  ctx: QueueContext,
  jobId: string,
  activeProcesses: Map<string, { kill: (signal?: number | NodeJS.Signals) => boolean }>
): Promise<boolean> {
  const activeJob = ctx.activeJobs.get(jobId)
  if (activeJob) {
    const process = activeProcesses.get(jobId)
    if (process) {
      process.kill('SIGTERM')
    }
    activeJob.status = 'cancelled'
    ctx.activeJobs.delete(jobId)
    activeProcesses.delete(jobId)
    await ctx.saveState()
    return true
  }

  const index = ctx.queue.findIndex(j => j.id === jobId)
  if (index !== -1) {
    ctx.queue[index].status = 'cancelled'
    ctx.queue.splice(index, 1)
    await ctx.saveState()
    return true
  }

  return false
}

/** Déplacer un job en première position */
export async function moveJobToTop(ctx: QueueContext, jobId: string): Promise<boolean> {
  const index = ctx.queue.findIndex(j => j.id === jobId)
  if (index <= 0) return false

  const job = ctx.queue.splice(index, 1)[0]
  ctx.queue.unshift(job)

  await ctx.saveState()
  console.log(`[TRANSCODE] Job en tête: ${job.filename}`)
  return true
}
