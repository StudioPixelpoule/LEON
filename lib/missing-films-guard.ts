/**
 * Safety checks of the removal of films whose file disappeared
 * (/api/admin/cleanup-missing, ADMIN-6D).
 *
 * A film looks "missing" whenever its file cannot be reached. When the films
 * folder of the NAS is not mounted, or only partly readable, every film looks
 * missing at once: removing them would empty the catalogue. So the route
 * refuses to act, and removes nothing, when the folder cannot be read or is
 * empty, or when the films reported missing are an abnormal share of the
 * catalogue. The preview (GET) applies the same checks as the removal (POST).
 */

import {
  MASS_REMOVAL_LIMIT,
  exceedsMassLimit,
  fileExistsUnderAnyForm,
  readFolderState,
} from '@/lib/mass-removal-guard'

/** Folder of the films on the NAS, as the scan and import routes read it */
export const FILMS_DIR = process.env.PCLOUD_LOCAL_PATH || '/leon/media/films'

/**
 * Above either bound, the films reported missing are taken for a NAS that is
 * not mounted properly rather than for films really deleted: nothing is
 * removed. Shared with the series (lib/mass-removal-guard.ts): 10 % of 522
 * films is 52, so with today's catalogue the count (25) is the bound that
 * applies; the share protects a small catalogue.
 */
export const MISSING_FILMS_LIMIT = MASS_REMOVAL_LIMIT

export type MissingFilmsRefusalReason = 'folder' | 'threshold'

export interface MissingFilmsRefusal {
  reason: MissingFilmsRefusalReason
  /** French sentence shown as is by the Médiathèque */
  message: string
}

const CHECK_NAS = 'Vérifiez que le dossier des films est bien accessible sur le NAS, puis réessayez.'

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** Refusal when the films reported missing exceed the limit, null otherwise */
export function thresholdRefusal(missing: number, checked: number): MissingFilmsRefusal | null {
  if (!exceedsMassLimit(missing, checked)) return null
  return {
    reason: 'threshold',
    message:
      `${plural(missing, 'film semble disparu', 'films semblent disparus')} sur ${plural(checked, 'film vérifié', 'films vérifiés')}, ` +
      `plus que la limite de sécurité (${Math.round(MISSING_FILMS_LIMIT.share * 100)} % du catalogue ou ${MISSING_FILMS_LIMIT.count} films) : ` +
      `rien n'est retiré. ${CHECK_NAS}`,
  }
}

/** Refusal when the films folder cannot be read or holds nothing, null otherwise */
export async function folderRefusal(
  dir: string = FILMS_DIR,
  readdir?: (path: string) => Promise<string[]>,
): Promise<MissingFilmsRefusal | null> {
  const folder = await readFolderState(dir, readdir)
  if (folder.state === 'unreadable') {
    console.warn('[CLEANUP] Films folder unreadable:', folder.error)
    return { reason: 'folder', message: `Le dossier des films est illisible : rien n'est retiré. ${CHECK_NAS}` }
  }
  if (folder.state === 'empty') {
    return { reason: 'folder', message: `Le dossier des films est vide : rien n'est retiré. ${CHECK_NAS}` }
  }
  return null
}

/**
 * Whether the file is there under any Unicode form of its path: a name whose
 * accents are written in two characters on the NAS is not a missing film.
 */
export const filmFileExists = fileExistsUnderAnyForm
