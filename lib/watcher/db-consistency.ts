/**
 * Vérifications de cohérence base de données.
 * - Détecte les fichiers sur disque absents de la BDD
 * - Vérifie les séries sans métadonnées (poster)
 * - Déclenche les scans d'enrichissement TMDB
 * - Nettoie les séries fantômes, derrière les garde-fous de PROTECTION-SÉRIES
 */

import path from 'path'
import { MEDIA_DIR, SERIES_DIR } from './types'
import { extractMovieTitle, extractEpisodeInfo } from './filename-parser'
import { invalidateMediaCaches } from '../cache-invalidation'
import { recordSeriesSafetyReport } from '../series-safety'
import { nasDisk, runGhostSeriesCleanup, supabaseGhostCleanupStore } from './ghost-series-cleanup'

/**
 * Start the enrichment scan (the series scan, in the background) directly,
 * without going through the admin-only HTTP route.
 * Skipped if a scan is already running. Never throws: a failure is only logged,
 * so neither startup nor the watcher can break because of it.
 */
export async function triggerEnrichmentScan(): Promise<void> {
  try {
    const { startBackgroundScan } = await import('../scan/scan-runner')

    if (startBackgroundScan()) {
      console.log('[WATCHER] Enrichment scan started (series scan in background)')
    } else {
      console.log('[WATCHER] Enrichment scan skipped: a series scan is already running')
    }
  } catch (error) {
    console.error('[WATCHER] Enrichment scan could not be started:', error instanceof Error ? error.message : error)
  }
}

/**
 * Vérifier au démarrage s'il y a des séries sans poster.
 * Si oui, déclencher automatiquement un scan d'enrichissement.
 */
export async function checkSeriesNeedingEnrichment(): Promise<void> {
  try {
    const supabase = (await import('../supabase')).createSupabaseAdmin()

    // Compter les séries sans poster_url
    const { data: seriesWithoutPoster, error } = await supabase
      .from('series')
      .select('id, title')
      .is('poster_url', null)

    if (error) {
      console.error('[WATCHER] Erreur vérification séries sans poster:', error.message)
      return
    }

    if (!seriesWithoutPoster || seriesWithoutPoster.length === 0) {
      return
    }

    await triggerEnrichmentScan()
  } catch (error) {
    console.error('[WATCHER] Erreur checkSeriesNeedingEnrichment:', error)
  }
}

/**
 * Clean the ghost series (duplicates created by a former parsing error) behind
 * the guards of PROTECTION-SÉRIES (lib/watcher/ghost-series-cleanup.ts): when
 * the series folder looks unmounted, wrongly set, or too much would change at
 * once, nothing is changed and the refusal is kept for the Tableau de bord.
 * Never throws: a failure is only logged, so the watcher cannot break.
 */
export async function cleanupDuplicateSeries(): Promise<void> {
  try {
    const result = await runGhostSeriesCleanup({
      store: await supabaseGhostCleanupStore(),
      disk: nasDisk,
      seriesDir: SERIES_DIR,
    })

    recordSeriesSafetyReport({
      checkedAt: new Date().toISOString(),
      refusal: result.refusal,
      ignored: result.ignored,
    })

    if (result.removedSeries > 0 || result.movedEpisodes > 0 || result.deletedDuplicates > 0) {
      invalidateMediaCaches()
      console.log(
        `[WATCHER] Ghost series cleanup done: ${result.removedSeries} series removed, ` +
        `${result.movedEpisodes} episode(s) moved, ${result.deletedDuplicates} duplicate episode(s) deleted`
      )
    }
  } catch (error) {
    console.error('[WATCHER] Ghost series cleanup failed:', error instanceof Error ? error.message : error)
  }
}

/**
 * Vérifier si des fichiers connus manquent en base de données
 * et les ajouter automatiquement (version optimisée).
 * 
 * @param knownFiles - Set des fichiers connus sur disque
 * @param processNewFile - Callback pour traiter un fichier manquant
 * @param saveState - Callback pour sauvegarder l'état après traitement
 * @param scheduleEnrichmentScan - Callback pour programmer un scan d'enrichissement
 */
export async function checkMissingInDatabase(
  knownFiles: Set<string>,
  processNewFile: (filepath: string) => Promise<void>,
  saveState: () => Promise<void>,
  scheduleEnrichmentScan: () => void
): Promise<void> {
  try {
    const supabase = (await import('../supabase')).createSupabaseAdmin()

    // Récupérer tous les films en BDD avec titre ET chemin fichier
    const { data: movies } = await supabase
      .from('media')
      .select('title, pcloud_fileid')

    // Créer des sets pour recherche rapide (par filepath ET par titre normalisé)
    const movieFilepaths = new Set((movies || []).map(m => m.pcloud_fileid).filter(Boolean))
    const movieTitles = new Set((movies || []).map(m => m.title?.toLowerCase()).filter(Boolean))

    // Récupérer tous les épisodes avec série, saison, numéro
    const { data: episodes } = await supabase
      .from('episodes')
      .select('filepath, series_id, season_number, episode_number, series:series_id(title)')

    // Créer un set d'épisodes par clé unique (série+saison+episode)
    const episodeFilepaths = new Set((episodes || []).map(e => e.filepath).filter(Boolean))
    const episodeKeys = new Set((episodes || []).map(e => {
      const seriesTitle = (e.series as { title?: string })?.title?.toLowerCase() || ''
      return `${seriesTitle}|s${e.season_number}e${e.episode_number}`
    }))

    // Trouver les VRAIS fichiers manquants (ni par filepath, ni par titre/clé)
    const missingFiles: string[] = []

    for (const filepath of knownFiles) {
      const filename = path.basename(filepath)

      if (filepath.startsWith(SERIES_DIR)) {
        // C'est un épisode
        if (episodeFilepaths.has(filepath)) continue

        // Vérifier par clé série+saison+episode
        const info = extractEpisodeInfo(filepath)
        if (info) {
          const key = `${info.seriesName}|s${info.season}e${info.episode}`
          if (episodeKeys.has(key)) continue
        }

        missingFiles.push(filepath)

      } else if (filepath.startsWith(MEDIA_DIR)) {
        // C'est un film
        if (movieFilepaths.has(filepath)) continue

        // Vérifier par titre normalisé
        const title = extractMovieTitle(filename)
        if (movieTitles.has(title)) continue

        missingFiles.push(filepath)
      }
    }

    if (missingFiles.length === 0) {
      return
    }

    // Séparer séries et films pour affichage
    const missingSeries = missingFiles.filter(f => f.startsWith(SERIES_DIR))
    const missingMovies = missingFiles.filter(f => f.startsWith(MEDIA_DIR))

    // Traiter les fichiers manquants (séries d'abord, puis films)
    const sortedMissing = [...missingSeries, ...missingMovies]

    console.log(`[WATCHER] Cohérence: ${missingFiles.length} fichier(s) manquant(s) en BDD (${missingMovies.length} films, ${missingSeries.length} épisodes)`)

    let processed = 0
    for (const filepath of sortedMissing) {
      try {
        // Supprimer temporairement de knownFiles pour que processNewFile le re-traite
        knownFiles.delete(filepath)
        await processNewFile(filepath)
        processed++

        // Pause courte entre chaque fichier
        await new Promise(resolve => setTimeout(resolve, 100))
      } catch (err) {
        // Re-ajouter à knownFiles même en cas d'erreur pour éviter la boucle infinie
        knownFiles.add(filepath)
        console.error(`[WATCHER] Erreur traitement ${path.basename(filepath)}:`, err instanceof Error ? err.message : err)
      }
    }

    await saveState()

    console.log(`[WATCHER] Cohérence terminée: ${processed}/${missingFiles.length} fichiers traités`)

    if (processed > 0) {
      scheduleEnrichmentScan()
    }

  } catch (error) {
    console.error('[WATCHER] Erreur vérification cohérence:', error)
  }
}
