/**
 * Service de nettoyage des transcodages incomplets/interrompus
 */

import { readdir, writeFile, rm } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { TRANSCODED_DIR } from './types'
import { checkTranscodeCompleteness } from './completeness'

/**
 * Nettoyer les transcodages en cours (interrompus au démarrage)
 * Supprime les dossiers avec .transcoding
 * @returns Le nombre de transcodages nettoyés
 */
export async function cleanupInProgress(): Promise<number> {
  try {
    if (!existsSync(TRANSCODED_DIR)) return 0

    const entries = await readdir(TRANSCODED_DIR, { withFileTypes: true })
    let cleanedCount = 0

    for (const entry of entries) {
      if (!entry.isDirectory()) continue

      const dirPath = path.join(TRANSCODED_DIR, entry.name)
      const transcodingPath = path.join(dirPath, '.transcoding')

      if (existsSync(transcodingPath)) {
        console.log(`[TRANSCODE] Nettoyage transcodage interrompu: ${entry.name}`)
        await rm(dirPath, { recursive: true, force: true })
        cleanedCount++
      }
    }

    if (cleanedCount > 0) {
      console.log(`[TRANSCODE] ${cleanedCount} transcodage(s) interrompu(s) nettoyé(s)`)
    }

    return cleanedCount
  } catch (error) {
    console.error('[TRANSCODE] Erreur nettoyage en cours:', error)
    return 0
  }
}

/** Options of cleanupIncomplete. */
export interface CleanupIncompleteOptions {
  /**
   * True for the output directory of a conversion the transcoding service is
   * running or holding (frozen while somebody watches). Asked for each
   * directory at the moment it is examined, so a job started meanwhile counts.
   */
  isActiveOutputDir: (dirPath: string) => boolean
  /** Root of the transcoded files. Defaults to TRANSCODED_DIR; set by tests. */
  transcodedDir?: string
}

/**
 * Remove incomplete transcodes (admin action "cleanup-incomplete").
 *
 * For every directory of films and of series episodes:
 * - output directory of an active conversion: never touched, counted as kept;
 * - .transcoding without an active conversion (left by a crash): removed;
 * - .done: kept, its content is not read;
 * - otherwise: kept and marked .done when complete (see completeness.ts),
 *   removed when not.
 *
 * @returns names of the removed and kept directories ("series/" prefix for episodes)
 */
export async function cleanupIncomplete(
  options: CleanupIncompleteOptions
): Promise<{ cleaned: string[], kept: string[] }> {
  const { isActiveOutputDir, transcodedDir = TRANSCODED_DIR } = options
  const cleaned: string[] = []
  const kept: string[] = []

  const scanDir = async (baseDir: string, prefix: string = '') => {
    if (!existsSync(baseDir)) return

    const entries = await readdir(baseDir, { withFileTypes: true })

    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name === 'series' && prefix === '') continue

      const name = prefix + entry.name
      const dirPath = path.join(baseDir, entry.name)

      if (isActiveOutputDir(dirPath)) {
        console.log(`[TRANSCODE] Cleanup: kept ${name} (conversion in progress)`)
        kept.push(name)
        continue
      }

      if (existsSync(path.join(dirPath, '.transcoding'))) {
        console.log(`[TRANSCODE] Cleanup: removing ${name} (interrupted conversion, no active job)`)
        await rm(dirPath, { recursive: true, force: true })
        cleaned.push(name)
        continue
      }

      const donePath = path.join(dirPath, '.done')
      if (existsSync(donePath)) {
        kept.push(name)
        continue
      }

      const { complete, reason } = await checkTranscodeCompleteness(dirPath)
      if (complete) {
        console.log(`[TRANSCODE] Cleanup: marking ${name} as done (${reason})`)
        await writeFile(donePath, new Date().toISOString())
        kept.push(name)
      } else {
        console.log(`[TRANSCODE] Cleanup: removing ${name} (incomplete: ${reason})`)
        await rm(dirPath, { recursive: true, force: true })
        cleaned.push(name)
      }
    }
  }

  try {
    await scanDir(transcodedDir)
    await scanDir(path.join(transcodedDir, 'series'), 'series/')
  } catch (error) {
    console.error('[TRANSCODE] Cleanup of incomplete transcodes failed:', error)
  }

  return { cleaned, kept }
}
