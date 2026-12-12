/**
 * The one rule that says a file on disk is ignored by the import
 * (IMPORT-DÉFAUTS). A file it ignores is neither put in the catalogue nor
 * converted, by any path: the watcher, its polling, the start-up consistency
 * check, the admin catch-up, the conversion queue and its scan.
 *
 * Today one reason: an episode (a file under the series folder, or whose name
 * carries SxxEyy) that is not inside the folder of a series, i.e. out of the
 * series folder or loose at its root (PROTECTION-SÉRIES, DECISIONS.md of
 * 2026-12-09). A file inside the folder of a series is never ignored here,
 * whatever its name: the series scan imports the "E01", "1x01"… forms too.
 */

import path from 'path'
import { SERIES_DIR } from './types'
import { seriesRootOf } from '@/lib/series-safety'

export type ImportIgnoreReason = 'episode-outside-series-folder'

/** A season and episode number in a file name, as the import detects it */
const EPISODE_NAME = /S\d{1,2}E\d{1,2}/i

/** The import handles a file as an episode: under the series folder, or SxxEyy in its name */
export function isEpisodeFile(filepath: string, seriesDir: string = SERIES_DIR): boolean {
  return filepath.startsWith(seriesDir) || EPISODE_NAME.test(path.basename(filepath))
}

/** Why the import ignores this file, or null when it imports it */
export function importIgnoreReason(filepath: string, seriesDir: string = SERIES_DIR): ImportIgnoreReason | null {
  if (isEpisodeFile(filepath, seriesDir) && !seriesRootOf(path.dirname(filepath), seriesDir)) {
    return 'episode-outside-series-folder'
  }
  return null
}

/** French words for the logs and the admin */
export const IMPORT_IGNORE_MESSAGES: Record<ImportIgnoreReason, string> = {
  'episode-outside-series-folder': "épisode posé hors d'un dossier de série",
}
