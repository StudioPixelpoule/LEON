/**
 * FileWatcher — Orchestrateur principal.
 * Délègue la logique aux modules spécialisés :
 * - file-monitor : surveillance fs.watch + polling
 * - watcher-state : persistance fichiers connus
 * - movie-importer / episode-importer : import BDD + TMDB
 * - db-consistency : cohérence BDD / disque
 * - filename-parser : extraction infos depuis noms de fichiers
 */

import { FSWatcher } from 'fs'
import { stat } from 'fs/promises'
import path from 'path'
import {
  MEDIA_DIR,
  SERIES_DIR,
  DEBOUNCE_MS,
  ENRICHMENT_SCAN_DELAY_MS,
  POLLING_INTERVAL_MS,
  MIN_FILE_SIZE
} from './types'
import type { WatcherStats } from './types'
import { loadKnownFiles, saveKnownFiles } from './watcher-state'
import { scanDirectory, watchDirectoryRecursive, isValidFileEvent, findNewFiles } from './file-monitor'
import { importMovieToDatabase, forceMarkAsTranscoded } from './movie-importer'
import { importSeriesEpisode } from './episode-importer'
import { checkMissingInDatabase, checkSeriesNeedingEnrichment, cleanupDuplicateSeries, triggerEnrichmentScan } from './db-consistency'
import { getSeriesSafetyReport } from '../series-safety'
import { importIgnoreReason, isEpisodeFile, IMPORT_IGNORE_MESSAGES } from './import-rule'

export class FileWatcher {
  private watchers: FSWatcher[] = []
  private isWatching: boolean = false
  private pendingFiles: Map<string, NodeJS.Timeout> = new Map()
  private watchedDirs: Set<string> = new Set()
  private knownFiles: Set<string> = new Set()
  private enrichmentScanTimer: NodeJS.Timeout | null = null
  private pendingEnrichment: boolean = false
  private pollingInterval: NodeJS.Timeout | null = null

  constructor() {
    this.loadState()
  }

  // ─── Lifecycle ───────────────────────────────────────────────────────────────

  /**
   * Démarrer la surveillance du répertoire media (films + séries)
   */
  async start(): Promise<void> {
    if (this.isWatching) {
      return
    }

    try {
      // Scanner d'abord pour connaître les fichiers existants
      await this.initialScan()

      // Surveiller le dossier films
      await watchDirectoryRecursive(
        MEDIA_DIR,
        this.watchedDirs,
        this.watchers,
        (eventType, filepath) => this.handleFileEvent(eventType, filepath)
      )

      // Surveiller le dossier séries
      try {
        await stat(SERIES_DIR)
        await watchDirectoryRecursive(
          SERIES_DIR,
          this.watchedDirs,
          this.watchers,
          (eventType, filepath) => this.handleFileEvent(eventType, filepath)
        )
      } catch {
        console.warn(`[WATCHER] Dossier séries non accessible: ${SERIES_DIR}`)
      }

      this.isWatching = true
      console.log(`[WATCHER] Démarré: ${this.watchedDirs.size} dossiers surveillés, ${this.knownFiles.size} fichiers connus`)

      // Étaler les opérations lourdes pour ne pas surcharger le NAS au démarrage
      // Chaque opération attend que la précédente soit terminée ou que son délai soit écoulé

      // 1. Polling de secours pour montages NAS (léger, immédiat)
      this.startPolling()

      // 2. Nettoyage des séries fantômes (30s après stabilisation)
      setTimeout(() => {
        cleanupDuplicateSeries().catch(err => {
          console.error('[WATCHER] Erreur nettoyage séries fantômes:', err)
        })
      }, 30000)

      // 3. Vérification de cohérence BDD (2 min après boot, laisse le NAS respirer)
      setTimeout(() => {
        console.log('[WATCHER] Démarrage vérification cohérence BDD...')
        checkMissingInDatabase(
          this.knownFiles,
          (filepath) => this.processNewFile(filepath),
          () => this.saveState(),
          () => this.scheduleEnrichmentScan()
        ).catch(err => {
          console.error('[WATCHER] Erreur vérification cohérence:', err)
        })
      }, 120000)

      // 4. Vérification des séries sans métadonnées (3 min après boot)
      setTimeout(() => {
        checkSeriesNeedingEnrichment().catch(err => {
          console.error('[WATCHER] Erreur vérification enrichissement:', err)
        })
      }, 180000)

    } catch (error) {
      console.error('[WATCHER] Erreur démarrage watcher:', error)
    }
  }

  /**
   * Arrêter la surveillance
   */
  stop(): void {
    if (!this.isWatching) return

    // Fermer tous les watchers
    for (const watcher of this.watchers) {
      try {
        watcher.close()
      } catch (error) {
        console.warn('[WATCHER] Erreur fermeture watcher:', error instanceof Error ? error.message : error)
      }
    }

    this.watchers = []
    this.isWatching = false
    this.watchedDirs.clear()

    // Annuler les timeouts en attente
    for (const timeout of this.pendingFiles.values()) {
      clearTimeout(timeout)
    }
    this.pendingFiles.clear()

    // Annuler le timer d'enrichissement
    if (this.enrichmentScanTimer) {
      clearTimeout(this.enrichmentScanTimer)
      this.enrichmentScanTimer = null
    }
    this.pendingEnrichment = false

    // Arrêter le polling de secours
    if (this.pollingInterval) {
      clearInterval(this.pollingInterval)
      this.pollingInterval = null
    }
  }

  // ─── Public API ──────────────────────────────────────────────────────────────

  /**
   * Vérifier si le watcher est actif
   */
  isActive(): boolean {
    return this.isWatching
  }

  /**
   * Obtenir les statistiques du watcher
   */
  getStats(): WatcherStats {
    return {
      isWatching: this.isWatching,
      watchedDirs: this.watchedDirs.size,
      pendingFiles: this.pendingFiles.size,
      knownFiles: this.knownFiles.size,
      pendingEnrichment: this.pendingEnrichment
    }
  }

  /**
   * Admin catch-up (lib/catch-up): import a file the catalogue lacks by the
   * path of a newly detected file (TMDB record, conversion queue).
   * Returns true when the file went to the conversion queue.
   */
  async importForgottenFile(filepath: string): Promise<boolean> {
    return this.processNewFile(filepath)
  }

  // ─── State Management ────────────────────────────────────────────────────────

  private async loadState(): Promise<void> {
    this.knownFiles = await loadKnownFiles()
  }

  private async saveState(): Promise<void> {
    await saveKnownFiles(this.knownFiles)
  }

  // ─── File Event Handling ─────────────────────────────────────────────────────

  /**
   * Gérer un événement fichier avec debounce
   */
  private handleFileEvent(_eventType: string, filepath: string, retryCount = 0): void {
    if (!isValidFileEvent(filepath, this.knownFiles)) return

    // Debounce : attendre que le fichier soit stable
    if (this.pendingFiles.has(filepath)) {
      clearTimeout(this.pendingFiles.get(filepath))
    }

    const timeout = setTimeout(async () => {
      this.pendingFiles.delete(filepath)
      try {
        await this.processNewFile(filepath, retryCount)
      } catch (error) {
        // processNewFile gère déjà ses erreurs — sécurité supplémentaire
        this.knownFiles.add(filepath)
        console.error(`[WATCHER] Erreur inattendue processNewFile (debounce):`, error instanceof Error ? error.message : error)
      }
    }, DEBOUNCE_MS)

    this.pendingFiles.set(filepath, timeout)
  }

  /**
   * Traiter un nouveau fichier détecté.
   * Garantit que le fichier est TOUJOURS ajouté à knownFiles, même en cas d'erreur.
   * Returns true when the file went to the conversion queue.
   */
  private static readonly MAX_WRITE_RETRIES = 10

  private async processNewFile(filepath: string, retryCount = 0): Promise<boolean> {
    const filename = path.basename(filepath)

    // Ignored by the import (lib/watcher/import-rule.ts): neither imported nor
    // converted, and known from now on so that it is not looked at again
    if (this.skipIgnoredFile(filepath)) return false

    try {
      // Vérifier que le fichier existe et est complet
      const stats = await stat(filepath).catch(() => null)
      if (!stats) {
        this.knownFiles.add(filepath)
        return false
      }

      // Ignorer les fichiers trop petits (probablement incomplets)
      if (stats.size < MIN_FILE_SIZE) {
        this.knownFiles.add(filepath)
        return false
      }

      // Attendre un peu et vérifier que la taille n'a pas changé (copie en cours)
      await new Promise(resolve => setTimeout(resolve, 5000))
      const stats2 = await stat(filepath).catch(() => null)
      if (!stats2) {
        this.knownFiles.add(filepath)
        return false
      }

      if (stats2.size !== stats.size) {
        if (retryCount >= FileWatcher.MAX_WRITE_RETRIES) {
          console.warn(`[WATCHER] Fichier instable après ${FileWatcher.MAX_WRITE_RETRIES} tentatives, abandon: ${filename}`)
          this.knownFiles.add(filepath)
          return false
        }
        console.log(`[WATCHER] Fichier en cours d'écriture: ${filename} (retry ${retryCount + 1}/${FileWatcher.MAX_WRITE_RETRIES})`)
        this.handleFileEvent('change', filepath, retryCount + 1)
        return false
      }

      // Marquer comme connu AVANT le traitement (évite les boucles infinies)
      this.knownFiles.add(filepath)
      await this.saveState()

      const fileSize = (stats.size / (1024*1024*1024)).toFixed(2)
      console.log(`[WATCHER] Nouveau fichier détecté: ${filename} (${fileSize} Go)`)

      if (isEpisodeFile(filepath)) {
        await importSeriesEpisode(filepath, () => this.scheduleEnrichmentScan())
      } else {
        await importMovieToDatabase(filepath, stats.size)
      }

      // Ajouter à la queue de transcodage (films et séries)
      try {
        const transcodingServiceModule = await import('../transcoding-service')
        const transcodingService = transcodingServiceModule.default

        const job = await transcodingService.addToQueue(filepath, true)

        if (job) {
          console.log(`[WATCHER] Ajouté à la queue de transcodage: ${filename}`)
          // Si le service n'est pas en cours, le démarrer
          const serviceStats = await transcodingService.getStats()
          if (!serviceStats.isRunning && !serviceStats.isPaused) {
            console.log(`[WATCHER] Démarrage automatique du transcodage`)
            transcodingService.start()
          }
          return true
        } else {
          // addToQueue retourne null = déjà transcodé sur disque
          console.log(`[WATCHER] Fichier déjà transcodé, mise à jour BDD: ${filename}`)
          await forceMarkAsTranscoded(filepath)
        }
      } catch (transcodeError) {
        console.error(`[WATCHER] Erreur ajout queue transcodage ${filename}:`, transcodeError instanceof Error ? transcodeError.message : transcodeError)
      }
      return false
    } catch (error) {
      // Marquer comme connu même en cas d'erreur pour éviter les boucles
      this.knownFiles.add(filepath)
      console.error(`[WATCHER] Erreur traitement ${filename}:`, error instanceof Error ? error.message : error)
      return false
    }
  }

  /**
   * A file the import ignores (lib/watcher/import-rule.ts) is marked known and
   * left alone: no catalogue record, no conversion. Returns true when ignored.
   */
  private skipIgnoredFile(filepath: string): boolean {
    const reason = importIgnoreReason(filepath)
    if (!reason) return false
    this.knownFiles.add(filepath)
    console.warn(`[WATCHER] File ignored (${IMPORT_IGNORE_MESSAGES[reason]}), neither imported nor converted: ${path.basename(filepath)}`)
    return true
  }

  // ─── Scanning & Polling ──────────────────────────────────────────────────────

  /**
   * Scan initial pour connaître les fichiers existants (films + séries)
   */
  private async initialScan(): Promise<void> {
    const previousCount = this.knownFiles.size

    // Scanner les films
    const movieFiles = await scanDirectory(MEDIA_DIR)
    for (const file of movieFiles) {
      this.knownFiles.add(file)
    }

    // Scanner les séries (si le dossier existe)
    try {
      await stat(SERIES_DIR)
      const seriesFiles = await scanDirectory(SERIES_DIR)
      for (const file of seriesFiles) {
        this.knownFiles.add(file)
      }
    } catch {
      // Le dossier séries n'existe pas encore
    }

    const newFound = this.knownFiles.size - previousCount
    if (newFound > 0) {
      console.log(`[WATCHER] Scan initial: ${newFound} nouveau(x) fichier(s) trouvé(s) (total: ${this.knownFiles.size})`)
    }

    await this.saveState()
  }

  /**
   * Démarrer le polling de secours (toutes les 5 minutes).
   * fs.watch() ne fonctionne pas toujours sur les montages NAS (NFS/SMB).
   */
  private startPolling(): void {
    if (this.pollingInterval) return

    this.pollingInterval = setInterval(async () => {
      try {
        await this.pollForNewFiles()

        // A ghost series cleanup blocked by a safety guard (NAS not mounted,
        // wrong setting) is tried again until the guard lets it through, so
        // the Tableau de bord stops showing it once the NAS is back
        if (getSeriesSafetyReport()?.refusal) {
          await cleanupDuplicateSeries()
        }

        // Synchroniser les statuts is_transcoded (rattrapage continu)
        try {
          const transcodingServiceModule = await import('../transcoding-service')
          const transcodingService = transcodingServiceModule.default
          await transcodingService.syncTranscodedStatus()
        } catch {
          // Silencieux — la sync est un bonus, pas critique
        }
      } catch (error) {
        console.error('[WATCHER] Erreur polling:', error)
      }
    }, POLLING_INTERVAL_MS)

    console.log('[WATCHER] Polling de secours activé (toutes les 5 min)')
  }

  /**
   * Scanner les dossiers pour trouver des fichiers non encore connus.
   * Léger : compare les noms de fichiers avec le Set knownFiles en mémoire.
   */
  private async pollForNewFiles(): Promise<void> {
    const newFiles = await findNewFiles(this.knownFiles)

    if (newFiles.length === 0) return

    console.log(`[WATCHER] Polling: ${newFiles.length} nouveau(x) fichier(s) détecté(s)`)

    for (const filepath of newFiles) {
      try {
        // Vérifier la taille (ignorer < 50MB)
        const stats = await stat(filepath)
        if (stats.size < MIN_FILE_SIZE) {
          this.knownFiles.add(filepath)
          continue
        }

        // Ignored by the import: neither imported nor converted (known from now on)
        if (this.skipIgnoredFile(filepath)) continue

        // Marquer comme connu AVANT le traitement pour éviter la boucle infinie
        this.knownFiles.add(filepath)

        const filename = path.basename(filepath)
        const fileSize = (stats.size / (1024 * 1024 * 1024)).toFixed(2)
        console.log(`[WATCHER] Polling: nouveau fichier ${filename} (${fileSize} Go)`)

        if (isEpisodeFile(filepath)) {
          await importSeriesEpisode(filepath, () => this.scheduleEnrichmentScan())
        } else {
          await importMovieToDatabase(filepath, stats.size)
        }

        // Ajouter à la queue de transcodage
        const transcodingServiceModule = await import('../transcoding-service')
        const transcodingService = transcodingServiceModule.default

        const job = await transcodingService.addToQueue(filepath, true)
        if (job) {
          const serviceStats = await transcodingService.getStats()
          if (!serviceStats.isRunning && !serviceStats.isPaused) {
            transcodingService.start()
          }
        }
      } catch (error) {
        // Marquer quand même comme connu pour ne pas boucler
        this.knownFiles.add(filepath)
        console.error(`[WATCHER] Polling: erreur traitement ${path.basename(filepath)}:`, error instanceof Error ? error.message : error)
      }
    }

    // Sauvegarder l'état après le batch
    await this.saveState()
  }

  // ─── Enrichment ──────────────────────────────────────────────────────────────

  /**
   * Programmer un scan d'enrichissement différé.
   * Se déclenche après 10 minutes sans nouveaux fichiers.
   */
  private scheduleEnrichmentScan(): void {
    // Annuler le timer précédent
    if (this.enrichmentScanTimer) {
      clearTimeout(this.enrichmentScanTimer)
    }

    this.pendingEnrichment = true

    this.enrichmentScanTimer = setTimeout(async () => {
      this.enrichmentScanTimer = null
      this.pendingEnrichment = false
      await triggerEnrichmentScan()
    }, ENRICHMENT_SCAN_DELAY_MS)
  }
}
