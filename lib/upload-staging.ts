/**
 * The hidden folder where files sent from the admin are assembled
 * (TÉLÉVERSEMENT, see lib/uploads/store.ts).
 *
 * It lives at the root of the films folder and of the series folder, on the
 * same mount as the final place of the file, so that a finished file is
 * moved there in one step. Nothing in it is a media file: the watcher, the
 * Médiathèque scanner and the transcoder must never pick anything from it.
 *
 * Kept apart from lib/uploads so that the watcher imports nothing else.
 */

/** Name of the staging folder, at the root of the films and series folders */
export const UPLOAD_STAGING_DIR = '.leon-uploads'

/** Whether a path is the staging folder itself or anything inside it */
export function isInUploadStaging(filepath: string): boolean {
  return filepath.split(/[\\/]/).includes(UPLOAD_STAGING_DIR)
}
