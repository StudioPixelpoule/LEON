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
import { importIgnoreReason } from './import-rule'
import { unicodeForms } from '../unicode-forms'
import type { createSupabaseAdmin } from '../supabase'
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

/** A film of the catalogue, as the consistency check reads it */
export interface CatalogueMovie {
  title: string | null
  pcloud_fileid: string | null
}

/** An episode of the catalogue, as the consistency check reads it */
export interface CatalogueEpisode {
  filepath: string | null
  season_number: number | null
  episode_number: number | null
  series: { title?: string | null } | Array<{ title?: string | null }> | null
}

/** What the catalogue holds, to tell whether a file on disk is in it */
export interface CatalogueIndex {
  movieFilepaths: Set<string>
  movieTitles: Set<string>
  episodeFilepaths: Set<string>
  episodeKeys: Set<string>
}

/**
 * Index of the catalogue. `pathForms` gives the forms under which a stored
 * path is recorded: the path alone by default; the admin catch-up adds its
 * other Unicode forms (lib/unicode-forms.ts).
 */
export function catalogueIndex(
  movies: CatalogueMovie[],
  episodes: CatalogueEpisode[],
  pathForms: (filepath: string) => string[] = (filepath) => [filepath]
): CatalogueIndex {
  const formsOf = (filepath: string | null) => (filepath ? pathForms(filepath) : [])
  return {
    movieFilepaths: new Set(movies.flatMap(m => formsOf(m.pcloud_fileid))),
    movieTitles: new Set(movies.map(m => m.title?.toLowerCase()).filter((title): title is string => Boolean(title))),
    episodeFilepaths: new Set(episodes.flatMap(e => formsOf(e.filepath))),
    episodeKeys: new Set(episodes.map(e => {
      const series = Array.isArray(e.series) ? e.series[0] : e.series
      const seriesTitle = series?.title?.toLowerCase() || ''
      return `${seriesTitle}|s${e.season_number}e${e.episode_number}`
    })),
  }
}

/** Read page by page: the database answers at most 1000 rows at once */
export const CATALOGUE_PAGE_SIZE = 1000

type CatalogueClient = ReturnType<typeof createSupabaseAdmin>

type PageReader = (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>

/** Every row a query gives, page after page. A refusal of the database throws. */
export async function readAllPages<T>(page: PageReader): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += CATALOGUE_PAGE_SIZE) {
    const { data, error } = await page(from, from + CATALOGUE_PAGE_SIZE - 1)
    if (error) throw new Error(error.message)
    rows.push(...((data ?? []) as T[]))
    if (!data || data.length < CATALOGUE_PAGE_SIZE) return rows
  }
}

/**
 * Every film and episode of the catalogue, with what tells whether a file is
 * in it. Shared by the start-up consistency check and the admin catch-up.
 */
export async function readCatalogue(client: CatalogueClient): Promise<{ movies: CatalogueMovie[]; episodes: CatalogueEpisode[] }> {
  const [movies, episodes] = await Promise.all([
    readAllPages<CatalogueMovie>((from, to) => client.from('media').select('title, pcloud_fileid').order('id').range(from, to)),
    readAllPages<CatalogueEpisode>((from, to) => client.from('episodes')
      .select('filepath, season_number, episode_number, series:series_id(title)').order('id').range(from, to)),
  ])
  return { movies, episodes }
}

/**
 * Files on disk that are not in the catalogue, neither by their path nor by
 * their title (film) or series and number (episode). Episodes first, then
 * films, each in the order received. A file the import ignores
 * (lib/watcher/import-rule.ts) is never missing: it is not to be imported.
 */
export function filesMissingFromCatalogue(files: Iterable<string>, index: CatalogueIndex): string[] {
  const missingSeries: string[] = []
  const missingMovies: string[] = []

  for (const filepath of files) {
    if (importIgnoreReason(filepath)) continue
    if (filepath.startsWith(SERIES_DIR)) {
      if (index.episodeFilepaths.has(filepath)) continue
      const info = extractEpisodeInfo(filepath)
      if (info && index.episodeKeys.has(`${info.seriesName}|s${info.season}e${info.episode}`)) continue
      missingSeries.push(filepath)
    } else if (filepath.startsWith(MEDIA_DIR)) {
      if (index.movieFilepaths.has(filepath)) continue
      if (index.movieTitles.has(extractMovieTitle(path.basename(filepath)))) continue
      missingMovies.push(filepath)
    }
  }

  return [...missingSeries, ...missingMovies]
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
  processNewFile: (filepath: string) => Promise<unknown>,
  saveState: () => Promise<void>,
  scheduleEnrichmentScan: () => void
): Promise<void> {
  try {
    const supabase = (await import('../supabase')).createSupabaseAdmin()

    // Every film and episode, page by page, and under both forms of the
    // accents, as the admin catch-up reads them. A refusal of the database
    // stops the check here (caught below): nothing is taken for missing.
    const { movies, episodes } = await readCatalogue(supabase)

    // Trouver les VRAIS fichiers manquants (ni par filepath, ni par titre/clé), séries d'abord
    const index = catalogueIndex(movies, episodes, unicodeForms)
    const sortedMissing = filesMissingFromCatalogue(knownFiles, index)

    if (sortedMissing.length === 0) {
      return
    }

    const missingSeriesCount = sortedMissing.filter(f => f.startsWith(SERIES_DIR)).length
    const missingMoviesCount = sortedMissing.length - missingSeriesCount

    console.log(`[WATCHER] Cohérence: ${sortedMissing.length} fichier(s) manquant(s) en BDD (${missingMoviesCount} films, ${missingSeriesCount} épisodes)`)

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

    console.log(`[WATCHER] Cohérence terminée: ${processed}/${sortedMissing.length} fichiers traités`)

    if (processed > 0) {
      scheduleEnrichmentScan()
    }

  } catch (error) {
    console.error('[WATCHER] Erreur vérification cohérence:', error)
  }
}
