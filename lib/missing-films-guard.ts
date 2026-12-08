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

import fs from 'fs/promises'
import { unicodeForms } from '@/lib/unicode-forms'

/** Folder of the films on the NAS, as the scan and import routes read it */
export const FILMS_DIR = process.env.PCLOUD_LOCAL_PATH || '/leon/media/films'

/**
 * Above either bound, the films reported missing are taken for a NAS that is
 * not mounted properly rather than for films really deleted: nothing is
 * removed. 10 % of 522 films is 52, so with today's catalogue the count
 * (25) is the bound that applies; the share protects a small catalogue.
 * Lionel removes films one at a time: tens of them disappearing at once is
 * never a normal removal.
 */
export const MISSING_FILMS_LIMIT = {
  /** Part of the films checked, strictly exceeded */
  share: 0.1,
  /** Number of films, strictly exceeded */
  count: 25,
} as const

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
  if (missing <= 0) return null
  const overCount = missing > MISSING_FILMS_LIMIT.count
  const overShare = checked <= 0 || missing / checked > MISSING_FILMS_LIMIT.share
  if (!overCount && !overShare) return null
  return {
    reason: 'threshold',
    message:
      `${plural(missing, 'film semble disparu', 'films semblent disparus')} sur ${plural(checked, 'film vérifié', 'films vérifiés')}, ` +
      `plus que la limite de sécurité (${Math.round(MISSING_FILMS_LIMIT.share * 100)} % du catalogue ou ${MISSING_FILMS_LIMIT.count} films) : ` +
      `rien n'est retiré. ${CHECK_NAS}`,
  }
}

/** Entries that say nothing about films: hidden files and Synology's own folders (@eaDir…) */
function isSystemEntry(name: string): boolean {
  return name.startsWith('.') || name.startsWith('@') || name === '#recycle'
}

/** Refusal when the films folder cannot be read or holds nothing, null otherwise */
export async function folderRefusal(
  dir: string = FILMS_DIR,
  readdir: (path: string) => Promise<string[]> = (path) => fs.readdir(path),
): Promise<MissingFilmsRefusal | null> {
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch (error) {
    console.warn('[CLEANUP] Films folder unreadable:', error instanceof Error ? error.message : error)
    return { reason: 'folder', message: `Le dossier des films est illisible : rien n'est retiré. ${CHECK_NAS}` }
  }
  if (entries.filter((name) => !isSystemEntry(name)).length === 0) {
    return { reason: 'folder', message: `Le dossier des films est vide : rien n'est retiré. ${CHECK_NAS}` }
  }
  return null
}

/**
 * Whether the file is there under any Unicode form of its path: a name whose
 * accents are written in two characters on the NAS is not a missing film.
 */
export async function filmFileExists(
  filepath: string,
  access: (path: string) => Promise<void> = (path) => fs.access(path),
): Promise<boolean> {
  for (const form of unicodeForms(filepath)) {
    try {
      await access(form)
      return true
    } catch {
      // Try the next form
    }
  }
  return false
}
