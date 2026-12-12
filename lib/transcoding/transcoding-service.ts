/**
 * Service de pré-transcodage automatique pour LEON
 * 
 * Orchestrateur principal — délègue aux modules spécialisés :
 * - state-manager : persistance JSON
 * - media-scanner : scan FS + vérification transcodage
 * - cleanup-service : nettoyage incomplets/interrompus
 * - db-sync : synchronisation BDD Supabase
 * - ffmpeg-executor : transcodage FFmpeg
 * - transcoded-lister : listing avec cache
 * - queue-manager : manipulation de la queue
 */

import { spawn } from 'child_process'
import { mkdir, rm, writeFile } from 'fs/promises'
import path from 'path'
import crypto from 'crypto'

import {
  TRANSCODED_DIR, MEDIA_DIR, STATE_FILE,
  MAX_CONCURRENT_TRANSCODES, AUTO_SAVE_INTERVAL,
  type TranscodeJob, type TranscodeStats, type FailedJob
} from './types'
import {
  recordFailure, removeFailures, removeFailuresForFile,
  shortFailureReason, toFailedJob
} from './failed-jobs'
import { loadQueueState, saveQueueState } from './state-manager'
import {
  scanMediaDirectory, getOutputDir, isAlreadyTranscoded,
  findCompletedTranscodedDir, findExistingTranscodedDir
} from './media-scanner'
import { cleanupInProgress } from './cleanup-service'
import { cleanupIncomplete as cleanupIncompleteService } from './cleanup-service'
import { markAsTranscoded, markAsNoLongerTranscoded, syncTranscodedStatus as syncTranscodedStatusService } from './db-sync'
import { startAvailabilityBackfill } from '../availability-backfill'
import { backgroundJobsEnabled } from '../background-jobs'
import { transcodeFile as transcodeFileService } from './ffmpeg-executor'
import { PlaybackSuspensionController } from './playback-suspension'
import { getPlaybackActivityTracker } from '../playback-activity'
import { listTranscoded as listTranscodedService, invalidateTranscodedCache } from './transcoded-lister'
import { createDiskUsageTracker } from './disk-usage'
import { importIgnoreReason } from '@/lib/watcher/import-rule'
import {
  addToQueue as addToQueueService,
  cancelJob as cancelJobService,
  moveJobToTop as moveJobToTopService,
  type QueueContext
} from './queue-manager'

// Déclaration globale pour le singleton
declare global {
  var __transcodingServiceSingleton: TranscodingService | undefined
  var __leonTranscodeExitHook: (() => void) | undefined
}

/** One run of a job. `aborted` is set when it is paused, stopped or cancelled. */
interface TranscodeRun {
  aborted: boolean
}

class TranscodingService {
  private queue: TranscodeJob[] = []
  private completedJobs: TranscodeJob[] = []
  // Definitive failures, see failed-jobs.ts. Read when a file is queued only by the admin catch-up.
  private failedJobs: FailedJob[] = []
  private activeJobs: Map<string, TranscodeJob> = new Map()
  private activeProcesses: Map<string, ReturnType<typeof spawn>> = new Map()
  private isRunning: boolean = false
  private isPaused: boolean = false
  private autoSaveInterval: NodeJS.Timeout | null = null
  private syncInterval: NodeJS.Timeout | null = null
  private readonly autoStartEnabled: boolean = true
  private initialized: boolean = false

  // Transcoded directory size: single-flight, low priority, see disk-usage.ts
  private readonly diskUsageTracker = createDiskUsageTracker({ directory: TRANSCODED_DIR })

  // Freezes FFmpeg while somebody is watching, see playback-suspension.ts
  private readonly suspension = new PlaybackSuspensionController({
    isBusy: () => getPlaybackActivityTracker().isBusy()
  })
  private readonly activeRuns: Map<string, TranscodeRun> = new Map()

  // The one queue loop, run in the background; null when none is running.
  private queueLoop: Promise<void> | null = null
  // Jobs waiting for the manual pause to end before their next FFmpeg pass.
  private readonly pauseWaiters: Set<() => void> = new Set()

  // Whether this service may work by itself (SÉCURITÉ-TESTS), see lib/background-jobs.ts
  private readonly backgroundJobs: boolean

  /**
   * The service is created on the first import of lib/transcoding-service,
   * often by a mere read of the admin screens. Its background work (clean-up,
   * synchronisations, filling of available_at, resume of the queue, watcher)
   * starts only where background jobs are switched on.
   */
  constructor(options: { backgroundJobs?: boolean } = {}) {
    console.log('[TRANSCODE] Initialisation TranscodingService')
    this.backgroundJobs = options.backgroundJobs ?? backgroundJobsEnabled()
    this.registerExitHook()
    this.init()
  }

  /**
   * When the server exits, a frozen FFmpeg would stay frozen for ever: release
   * and terminate it. One listener per process, whatever the number of reloads.
   */
  private registerExitHook(): void {
    if (globalThis.__leonTranscodeExitHook) {
      process.removeListener('exit', globalThis.__leonTranscodeExitHook)
    }
    const hook = (): void => this.suspension.terminateSuspended()
    globalThis.__leonTranscodeExitHook = hook
    process.on('exit', hook)
  }

  /** Interrupt a job on purpose: its run must not start another FFmpeg nor count as a failure. */
  private abortRun(jobId: string): void {
    const run = this.activeRuns.get(jobId)
    if (run) run.aborted = true
    this.activeRuns.delete(jobId)
    // A job waiting for the end of a manual pause must notice it was aborted.
    this.wakePauseWaiters()
  }

  /**
   * The manual pause is kept in one place for the service and the freeze: a
   * paused conversion stays frozen until the pause is lifted.
   */
  private setPaused(paused: boolean): void {
    this.isPaused = paused
    this.suspension.setManualHold(paused)
    if (!paused) this.wakePauseWaiters()
  }

  private wakePauseWaiters(): void {
    const waiters = [...this.pauseWaiters]
    this.pauseWaiters.clear()
    for (const wake of waiters) wake()
  }

  /** Resolves once the manual pause is lifted, or once this run is aborted. */
  private async waitWhilePaused(run: TranscodeRun): Promise<void> {
    while (this.isPaused && !run.aborted) {
      await new Promise<void>(resolve => this.pauseWaiters.add(resolve))
    }
  }

  /**
   * Make sure the queue is being processed, without waiting for it. Only one
   * loop ever runs: a second one could start two conversions at once.
   */
  private ensureQueueProcessing(): void {
    if (this.queueLoop) return
    this.queueLoop = this.processQueue()
      .then(
        () => {
          this.queueLoop = null
          // Resumed while the previous loop was ending: it would not see the order.
          if (this.isRunning && !this.isPaused && this.queue.length > 0) this.ensureQueueProcessing()
        },
        (error: unknown) => {
          this.queueLoop = null
          console.error('[TRANSCODE] Queue processing failed:', error)
        }
      )
  }

  // ─── Initialisation ─────────────────────────────────────────────────────

  private async init(): Promise<void> {
    if (this.initialized) return
    this.initialized = true

    if (!this.backgroundJobs) {
      // Background jobs off: the saved queue is only read, so the admin screens
      // show it; nothing is cleaned, synchronised, saved, resumed or watched.
      try {
        await this.loadState()
      } catch (error) {
        console.warn('[TRANSCODE] Saved queue not read:', error instanceof Error ? error.message : error)
      }
      return
    }

    try {
      await mkdir(TRANSCODED_DIR, { recursive: true })
      console.log(`[TRANSCODE] Répertoire transcodé: ${TRANSCODED_DIR}`)

      const cleanedCount = await cleanupInProgress()
      await this.loadState()

      if (cleanedCount > 0) {
        console.log('[TRANSCODE] Re-scan après nettoyage pour remettre les films en queue...')
        await this.scanAndQueue()
      }

      this.startAutoSave()

      console.log('[TRANSCODE] Synchronisation is_transcoded au boot...')
      await syncTranscodedStatusService()
      // Times of the titles already watchable (DISPONIBLE-1): in the background, never awaited
      void startAvailabilityBackfill()

      // Cycle périodique de sync BDD (filet de sécurité toutes les 5 min)
      if (!this.syncInterval) {
        const SYNC_INTERVAL = 5 * 60 * 1000 // 5 minutes
        this.syncInterval = setInterval(async () => {
          try {
            const fixed = await syncTranscodedStatusService()
            if (fixed > 0) {
              console.log(`[TRANSCODE] Sync périodique: ${fixed} média(s) corrigé(s)`)
            }
            // Picks up the migration applied while LEON runs; two short reads otherwise
            void startAvailabilityBackfill()
          } catch (error) {
            console.warn('[TRANSCODE] Erreur sync périodique:', error instanceof Error ? error.message : error)
          }
        }, SYNC_INTERVAL)
        console.log('[TRANSCODE] Sync périodique activée (toutes les 5 min)')
      }

      if (this.queue.length > 0 && !this.isPaused && this.autoStartEnabled) {
        console.log('[TRANSCODE] Reprise automatique du transcodage...')
        setTimeout(() => this.start(), 5000)
      }

      setTimeout(() => this.startWatcher(), 10000)
      console.log('[TRANSCODE] Service de transcodage initialisé')
    } catch (error) {
      console.error('[TRANSCODE] Erreur initialisation:', error)
    }
  }

  private async loadState(): Promise<void> {
    const loaded = await loadQueueState(STATE_FILE)
    if (loaded) {
      // A file the import ignores, queued before the rule held, is left out
      this.queue = loaded.queue.filter(job => !importIgnoreReason(job.filepath))
      const left = loaded.queue.length - this.queue.length
      if (left > 0) console.warn(`[TRANSCODE] ${left} saved job(s) left out: file(s) ignored by the import`)
      this.completedJobs = loaded.completedJobs
      this.failedJobs = loaded.failedJobs
      // Still paused after a restart; the interrupted job restarts from zero on resume.
      this.setPaused(loaded.isPaused)
    }
  }

  async saveState(): Promise<void> {
    await saveQueueState(
      STATE_FILE, this.queue, this.completedJobs,
      this.activeJobs, this.isRunning, this.isPaused, this.failedJobs
    )
  }

  private startAutoSave(): void {
    if (this.autoSaveInterval) return
    this.autoSaveInterval = setInterval(() => { this.saveState() }, AUTO_SAVE_INTERVAL)
    console.log(`[TRANSCODE] Auto-save activé (${AUTO_SAVE_INTERVAL / 1000}s)`)
  }

  private async startWatcher(): Promise<void> {
    try {
      const fileWatcherModule = await import('../file-watcher')
      const fileWatcher = fileWatcherModule.default
      if (!fileWatcher.isActive()) {
        await fileWatcher.start()
        console.log('[TRANSCODE] Watcher démarré automatiquement')
      }
    } catch (error) {
      console.error('[TRANSCODE] Erreur démarrage watcher:', error)
    }
  }

  // ─── Scan et queue ──────────────────────────────────────────────────────

  /**
   * Queue every media file on disk that has no finished conversion, is
   * neither queued nor converting, and is not ignored by the import
   * (lib/watcher/import-rule.ts). `skip` leaves out more files: the admin
   * catch-up (lib/catch-up) leaves out the failures and the files outside the
   * catalogue. Returns how many files were queued.
   */
  async scanAndQueue(skip: (filepath: string) => boolean = () => false): Promise<number> {
    console.log('[TRANSCODE] Scan des films (priorité: alternance films/séries)...')

    const files = await scanMediaDirectory()
    let addedCount = 0
    const maxPriority = Date.now()
    const converting = Array.from(this.activeJobs.values())

    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      // Ignored by the import (lib/watcher/import-rule.ts): never converted
      if (importIgnoreReason(file.filepath)) continue
      if (skip(file.filepath)) continue
      // Finished under any Unicode form of its name: not queued again
      if (await findCompletedTranscodedDir(file.filepath)) continue
      if (this.queue.some(j => j.filepath === file.filepath)) continue
      if (converting.some(j => j.filepath === file.filepath)) continue

      // A new transcode always writes where getOutputDir says
      const outputDir = getOutputDir(file.filepath)

      const job: TranscodeJob = {
        id: crypto.randomUUID(),
        filepath: file.filepath,
        filename: file.filename,
        outputDir,
        status: 'pending',
        progress: 0,
        priority: maxPriority - i,
        fileSize: file.size,
        mtime: file.mtime.toISOString()
      }

      this.queue.push(job)
      addedCount++
    }

    this.queue.sort((a, b) => b.priority - a.priority)
    await this.saveState()

    console.log(`[TRANSCODE] ${addedCount} films ajoutés à la queue (${this.queue.length} total)`)

    if (this.queue.length > 0) {
      console.log('[TRANSCODE] Prochains films à transcoder:')
      this.queue.slice(0, 5).forEach((job, i) => {
        const date = job.mtime ? new Date(job.mtime).toLocaleDateString('fr-FR') : 'N/A'
        console.log(`[TRANSCODE] ${i + 1}. ${job.filename} (ajouté le ${date})`)
      })
    }

    return addedCount
  }

  // ─── Délégations directes ───────────────────────────────────────────────

  getOutputDir(filepath: string): string {
    return getOutputDir(filepath)
  }

  async isAlreadyTranscoded(outputDir: string): Promise<boolean> {
    return isAlreadyTranscoded(outputDir)
  }

  async getTranscodedPath(originalPath: string): Promise<string | null> {
    const outputDir = await findCompletedTranscodedDir(originalPath)
    return outputDir ? path.join(outputDir, 'playlist.m3u8') : null
  }

  /** Remove incomplete transcodes, never the directory of an active conversion. */
  async cleanupIncomplete(): Promise<{ cleaned: string[], kept: string[] }> {
    return cleanupIncompleteService({
      // Read live: a job that starts during the cleanup is protected too.
      isActiveOutputDir: (dirPath) => {
        const target = path.resolve(dirPath)
        for (const job of this.activeJobs.values()) {
          if (path.resolve(job.outputDir) === target) return true
        }
        return false
      }
    })
  }

  async syncTranscodedStatus(): Promise<number> {
    return syncTranscodedStatusService()
  }

  async listTranscoded() {
    return listTranscodedService()
  }

  invalidateTranscodedCache(): void {
    invalidateTranscodedCache()
  }

  // ─── Contrôle du service ────────────────────────────────────────────────

  /**
   * Start processing the queue. Returns once the order is taken into account:
   * the queue keeps being processed in the background. Lifts a manual pause.
   */
  async start(): Promise<void> {
    if (this.isRunning && !this.isPaused) {
      console.log('[TRANSCODE] Service déjà en cours')
      return
    }
    this.isRunning = true
    this.setPaused(false)
    console.log('[TRANSCODE] Démarrage du service de transcodage')
    await this.saveState()
    this.ensureQueueProcessing()
  }

  /**
   * Manual pause: the running conversion is frozen where it is (neither killed
   * nor queued again), a job still being analysed starts no FFmpeg, and no new
   * conversion starts. Only resume() or start() lifts it.
   */
  async pause(): Promise<void> {
    this.setPaused(true)
    console.log('[TRANSCODE] Transcodage en pause')
    await this.saveState()
  }

  /**
   * Lift the manual pause: the frozen conversion carries on exactly where it
   * was, unless somebody is watching, in which case it stays frozen until the
   * playback ends. Returns without waiting for the queue.
   */
  async resume(): Promise<void> {
    if (!this.isPaused) return
    this.setPaused(false)
    // After a restart the service is not running yet: resuming means running.
    this.isRunning = true
    if (this.suspension.isHoldingForPlayback()) {
      console.log('[TRANSCODE] Reprise du transcodage: conversion still suspended, playback in progress')
    } else {
      console.log('[TRANSCODE] Reprise du transcodage')
    }
    await this.saveState()
    this.ensureQueueProcessing()
  }

  async stop(): Promise<void> {
    this.isRunning = false

    for (const [jobId, job] of this.activeJobs) {
      const transcodingLockPath = path.join(job.outputDir, '.transcoding')
      try { await rm(transcodingLockPath, { force: true }) } catch (error) {
        console.warn('[TRANSCODE] Erreur suppression lock stop:', error instanceof Error ? error.message : error)
      }
      this.abortRun(jobId)
      const process = this.activeProcesses.get(jobId)
      if (process) {
        // Released first, so that no frozen process is left behind.
        this.suspension.release(jobId)
        process.kill('SIGKILL')
      }
      job.status = 'pending'
      this.queue.unshift(job)
    }

    this.activeJobs.clear()
    this.activeProcesses.clear()
    // Lifted only once every process is killed: nothing is released for nothing.
    this.setPaused(false)
    await this.saveState()
    console.log('[TRANSCODE] Service de transcodage arrêté')
  }

  // ─── Traitement de la queue ─────────────────────────────────────────────

  private async processQueue(): Promise<void> {
    const startWorker = async (workerId: number): Promise<void> => {
      while (this.isRunning && !this.isPaused) {
        if (this.activeJobs.size >= MAX_CONCURRENT_TRANSCODES) {
          await new Promise(resolve => setTimeout(resolve, 1000))
          continue
        }

        if (this.queue.length === 0) break

        // No conversion starts while somebody is watching.
        const clear = await this.suspension.waitForClearance(() => this.isRunning && !this.isPaused)
        if (!clear) break

        const job = this.queue.shift()
        if (!job) break

        const run: TranscodeRun = { aborted: false }
        this.activeRuns.set(job.id, run)
        this.activeJobs.set(job.id, job)
        job.status = 'transcoding'
        job.startedAt = new Date().toISOString()

        console.log(`[TRANSCODE] [Worker ${workerId}] Transcodage: ${job.filename} (${this.activeJobs.size}/${MAX_CONCURRENT_TRANSCODES} actifs)`)
        await this.saveState()

        try {
          await transcodeFileService(job, {
            setActiveProcess: (jobId, process) => {
              this.activeProcesses.set(jobId, process)
              this.suspension.track(jobId, process)
            },
            isAborted: () => run.aborted,
            getSuspendedMs: () => this.suspension.getSuspendedMs(job.id),
            waitWhilePaused: () => this.waitWhilePaused(run)
          })

          if (!run.aborted) {
            job.status = 'completed'
            job.completedAt = new Date().toISOString()
            job.progress = 100

            this.completedJobs.push(job)
            if (this.completedJobs.length > 200) {
              this.completedJobs = this.completedJobs.slice(-100)
            }
            // A file that failed earlier and now converts is no longer a failure.
            removeFailuresForFile(this.failedJobs, job.filepath)
            console.log(`[TRANSCODE] [Worker ${workerId}] Terminé: ${job.filename}`)
          }
        } catch (error) {
          // Paused, stopped or cancelled on purpose: neither a failure nor a retry.
          if (run.aborted) continue

          job.status = 'failed'
          job.error = error instanceof Error ? error.message : String(error)
          job.completedAt = new Date().toISOString()

          const retryCount = (job.retryCount || 0) + 1
          const MAX_RETRIES = 3

          const isFatalError = job.error.includes('SIGKILL') ||
                              job.error.includes('SIGTERM') ||
                              job.error.includes('corrompu') ||
                              job.error.includes('Invalid data')

          if (!isFatalError && retryCount < MAX_RETRIES) {
            job.status = 'pending'
            job.retryCount = retryCount
            job.priority = 0
            this.queue.push(job)
            console.log(`[TRANSCODE] [Worker ${workerId}] Retry ${retryCount}/${MAX_RETRIES} pour: ${job.filename}`)
          } else {
            const reason = isFatalError ? 'erreur fatale' : `${MAX_RETRIES} tentatives échouées`
            console.log(`[TRANSCODE] [Worker ${workerId}] Fichier ignoré définitivement (${reason}): ${job.filename}`)
            recordFailure(this.failedJobs, toFailedJob(job, shortFailureReason(error), job.completedAt ?? new Date().toISOString()))
          }

          console.error(`[TRANSCODE] [Worker ${workerId}] Échec: ${job.filename}`, error)
        }

        // An aborted run was already removed, and the job may have restarted since.
        if (this.activeRuns.get(job.id) === run) {
          this.activeRuns.delete(job.id)
          this.activeJobs.delete(job.id)
          this.activeProcesses.delete(job.id)
        }
        await this.saveState()
      }
    }

    const workers: Promise<void>[] = []
    for (let i = 0; i < MAX_CONCURRENT_TRANSCODES; i++) {
      workers.push(startWorker(i + 1))
    }
    await Promise.all(workers)

    if (this.queue.length === 0 && this.activeJobs.size === 0 && this.isRunning) {
      console.log('[TRANSCODE] Queue de transcodage terminée!')
      this.isRunning = false
      await this.saveState()
    }
  }

  // ─── Queue management (délégation) ──────────────────────────────────────

  private get queueContext(): QueueContext {
    return {
      queue: this.queue,
      activeJobs: this.activeJobs,
      completedJobs: this.completedJobs,
      saveState: () => this.saveState()
    }
  }

  async addToQueue(filepath: string, highPriority: boolean = false): Promise<TranscodeJob | null> {
    return addToQueueService(this.queueContext, filepath, highPriority)
  }

  async cancelJob(jobId: string): Promise<boolean> {
    this.abortRun(jobId)
    // A frozen process ignores SIGTERM: it is released before being killed.
    this.suspension.release(jobId)
    return cancelJobService(this.queueContext, jobId, this.activeProcesses)
  }

  async moveJobToTop(jobId: string): Promise<boolean> {
    return moveJobToTopService(this.queueContext, jobId)
  }

  /**
   * Remove one failure (by id), or every failure (no id), from the list of
   * failures. Files and queue are left untouched. Returns how many entries
   * were removed.
   */
  async dismissFailed(jobId?: string): Promise<number> {
    const removed = removeFailures(this.failedJobs, jobId)
    if (removed > 0) {
      console.log(`[TRANSCODE] ${removed} failed job(s) dismissed`)
      await this.saveState()
    }
    return removed
  }

  /**
   * Queue a failed file again, through the usual add, and take it off the list
   * of failures (a new failure puts it back). Returns false for an unknown id.
   */
  async retryFailed(jobId: string): Promise<{ found: boolean; job: TranscodeJob | null }> {
    const entry = this.failedJobs.find(failed => failed.id === jobId)
    if (!entry) return { found: false, job: null }

    const job = await this.addToQueue(entry.filepath)
    removeFailures(this.failedJobs, jobId)
    console.log(`[TRANSCODE] Failed job queued again: ${entry.filename}`)
    await this.saveState()
    // A running service picks it up; a stopped or paused one is left as it is.
    if (this.isRunning && !this.isPaused) this.ensureQueueProcessing()
    return { found: true, job }
  }

  // ─── Stats ──────────────────────────────────────────────────────────────

  async getStats(): Promise<TranscodeStats> {
    // Never waits: returns the last known value and refreshes in the background.
    const diskUsage = this.diskUsageTracker.getDiskUsage()

    let estimatedTimeRemaining: number | undefined
    const activeJobsArray = Array.from(this.activeJobs.values())
    const firstActiveJob = activeJobsArray[0]

    if (firstActiveJob?.speed && firstActiveJob?.estimatedDuration && firstActiveJob?.currentTime) {
      estimatedTimeRemaining = 0

      for (const activeJob of activeJobsArray) {
        if (activeJob.estimatedDuration && activeJob.currentTime) {
          const remaining = activeJob.estimatedDuration - activeJob.currentTime
          estimatedTimeRemaining += remaining / (activeJob.speed || firstActiveJob.speed || 1)
        }
      }

      for (const job of this.queue) {
        if (job.estimatedDuration) {
          estimatedTimeRemaining += job.estimatedDuration / (firstActiveJob.speed || 1) / MAX_CONCURRENT_TRANSCODES
        } else {
          estimatedTimeRemaining += 7200 / MAX_CONCURRENT_TRANSCODES
        }
      }
    }

    let watcherActive = false
    try {
      const fileWatcherModule = await import('../file-watcher')
      watcherActive = fileWatcherModule.default.isActive()
    } catch (error) {
      console.warn('[TRANSCODE] Erreur vérification watcher:', error instanceof Error ? error.message : error)
    }

    const suspendedForPlayback = !this.isPaused && this.suspension.isHoldingForPlayback()

    return {
      totalFiles: this.queue.length + this.completedJobs.length + this.activeJobs.size,
      completedFiles: this.completedJobs.length,
      pendingFiles: this.queue.length,
      failedFiles: this.failedJobs.length,
      currentJob: firstActiveJob || undefined,
      activeJobs: activeJobsArray,
      activeCount: this.activeJobs.size,
      maxConcurrent: MAX_CONCURRENT_TRANSCODES,
      isRunning: this.isRunning,
      isPaused: this.isPaused,
      suspendedForPlayback,
      pauseReason: this.isPaused ? 'manual' : suspendedForPlayback ? 'playback' : null,
      estimatedTimeRemaining,
      diskUsage,
      autoStartEnabled: this.autoStartEnabled,
      watcherActive
    }
  }

  getQueue(): TranscodeJob[] { return [...this.queue] }
  getCompletedJobs(): TranscodeJob[] { return [...this.completedJobs] }
  /** Definitive failures, oldest first. */
  getFailedJobs(): FailedJob[] { return this.failedJobs.map(entry => ({ ...entry })) }

  // ─── Nettoyage fichiers transcodés ──────────────────────────────────────

  /**
   * Remove the transcoded folder of a media, found under any Unicode form of
   * its name. Only that folder is removed; nothing happens when there is none.
   * Without a finished folder left, the media stops being watchable and loses
   * its availability time (DISPONIBLE-1).
   */
  async cleanupTranscoded(filepath: string): Promise<boolean> {
    const outputDir = findExistingTranscodedDir(filepath)
    if (!outputDir) {
      console.log(`[TRANSCODE] No transcoded folder to clean up for: ${path.basename(filepath)}`)
      return true
    }
    try {
      await rm(outputDir, { recursive: true, force: true })
      invalidateTranscodedCache()
      console.log(`[TRANSCODE] Nettoyé: ${outputDir}`)
      await markAsNoLongerTranscoded(filepath)
      return true
    } catch (error) {
      console.error(`[TRANSCODE] Erreur nettoyage ${outputDir}:`, error)
      return false
    }
  }

  async deleteTranscoded(folderName: string): Promise<boolean> {
    const outputDir = path.join(TRANSCODED_DIR, folderName)
    try {
      await rm(outputDir, { recursive: true, force: true })
      invalidateTranscodedCache()
      console.log(`[TRANSCODE] Supprimé: ${outputDir}`)
      return true
    } catch (error) {
      console.error(`[TRANSCODE] Erreur suppression ${outputDir}:`, error)
      return false
    }
  }
}

export { TranscodingService }
export default TranscodingService
