/**
 * Scanner de répertoires media pour le transcodage
 * Scan films + séries, vérification de transcodage existant
 */

import { readdir, stat, writeFile, access } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { TRANSCODED_DIR, MEDIA_DIR, SERIES_DIR, VIDEO_EXTENSIONS } from './types'
import type { ScannedMediaFile } from './types'
import { checkTranscodeCompleteness } from './completeness'
import { transcodedDirName, findTranscodedDirs, type TranscodedKind } from '@/lib/transcoded-dir'

/**
 * Where the transcoder stores a media: an episode (SxxExx in its name, or a
 * file under SERIES_DIR) goes to series/, anything else to the root.
 */
export function transcodedKindOf(filepath: string): TranscodedKind {
  const filename = path.basename(filepath, path.extname(filepath))
  const isSeriesEpisode = /S\d{1,2}E\d{1,2}/i.test(filename)
  return isSeriesEpisode || filepath.includes(SERIES_DIR) ? 'episode' : 'movie'
}

/**
 * Folder a NEW transcode of this file writes to: named after the path as
 * received (see lib/transcoded-dir.ts for the rule), in series/ for an
 * episode. To find the folder of a media that is already transcoded, use
 * findCompletedTranscodedDir or findExistingTranscodedDir instead.
 */
export function getOutputDir(filepath: string): string {
  const safeName = transcodedDirName(filepath)

  if (transcodedKindOf(filepath) === 'episode') {
    return path.join(TRANSCODED_DIR, 'series', safeName)
  }

  return path.join(TRANSCODED_DIR, safeName)
}

/**
 * First existing transcoded folder of a media, under any Unicode form of its
 * name, in the location getOutputDir uses for it. null when there is none.
 */
export function findExistingTranscodedDir(filepath: string): string | null {
  return findTranscodedDirs(filepath, { kind: transcodedKindOf(filepath) })[0] ?? null
}

/**
 * Finished transcoded folder of a media, under any Unicode form of its name,
 * in the location getOutputDir uses for it. Each existing folder is judged by
 * isAlreadyTranscoded, unchanged. null when none is finished.
 */
export async function findCompletedTranscodedDir(filepath: string): Promise<string | null> {
  for (const dir of findTranscodedDirs(filepath, { kind: transcodedKindOf(filepath) })) {
    if (await isAlreadyTranscoded(dir)) return dir
  }
  return null
}

/**
 * Vérifier si un fichier est déjà transcodé
 * Supporte l'ancien format (playlist.m3u8) et le nouveau format (stream_0.m3u8 + master.m3u8)
 * Retourne false si .transcoding existe (transcodage interrompu)
 * Without .done, the directory is judged by checkTranscodeCompleteness.
 */
export async function isAlreadyTranscoded(outputDir: string): Promise<boolean> {
  const donePath = path.join(outputDir, '.done')
  const transcodingPath = path.join(outputDir, '.transcoding')

  // Si .transcoding existe, c'est un transcodage interrompu
  if (existsSync(transcodingPath)) {
    return false
  }

  // Vérification rapide : fichier .done existe
  if (existsSync(donePath)) {
    return true
  }

  // No marker: a finished conversion (playlists ended, every segment on
  // disk) gets its .done, whatever the number or the duration of its segments.
  const { complete, reason } = await checkTranscodeCompleteness(outputDir)
  if (!complete) return false

  try {
    await writeFile(donePath, new Date().toISOString())
    console.log(`[TRANSCODE] .done created for ${outputDir} (${reason})`)
  } catch (error) {
    console.error(`[TRANSCODE] Could not create .done for ${outputDir}:`, error)
  }
  return true
}

/**
 * Scanner le répertoire media (films + séries)
 * Mélange : alterne films et séries pour une queue équilibrée
 */
export async function scanMediaDirectory(): Promise<ScannedMediaFile[]> {
  const films: ScannedMediaFile[] = []
  const series: ScannedMediaFile[] = []

  const scanDir = async (dir: string, targetArray: ScannedMediaFile[]) => {
    try {
      const entries = await readdir(dir, { withFileTypes: true })

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name)

        if (entry.isDirectory()) {
          await scanDir(fullPath, targetArray)
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase()
          if (VIDEO_EXTENSIONS.includes(ext)) {
            const stats = await stat(fullPath)
            targetArray.push({
              filepath: fullPath,
              filename: entry.name,
              mtime: stats.mtime,
              size: stats.size
            })
          }
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error(`[TRANSCODE] Erreur scan ${dir}:`, error)
      }
    }
  }

  // Scanner les films
  await scanDir(MEDIA_DIR, films)
  console.log(`[TRANSCODE] ${films.length} films trouvés`)

  // Scanner les séries (si le dossier existe)
  try {
    await access(SERIES_DIR)
    await scanDir(SERIES_DIR, series)
    console.log(`[TRANSCODE] ${series.length} épisodes de séries trouvés`)
  } catch {
    // Le dossier series n'existe pas encore
  }

  // Trier chaque catégorie par date (plus récent en premier)
  films.sort((a, b) => b.mtime.getTime() - a.mtime.getTime())
  series.sort((a, b) => b.mtime.getTime() - a.mtime.getTime())

  // Mélanger : alterner films et séries
  const mixed: ScannedMediaFile[] = []
  const maxLength = Math.max(films.length, series.length)

  for (let i = 0; i < maxLength; i++) {
    if (i < films.length) mixed.push(films[i])
    if (i < series.length) mixed.push(series[i])
  }

  console.log(`[TRANSCODE] Queue mélangée: ${mixed.length} fichiers (alternance films/séries)`)
  return mixed
}
