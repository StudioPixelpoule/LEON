/**
 * Shared safety rules of every removal that could empty part of the catalogue
 * at once: films whose file disappeared (lib/missing-films-guard.ts, ADMIN-6D)
 * and series or episodes (lib/series-safety.ts, PROTECTION-SÉRIES).
 *
 * The same accident looks the same for films and for series: a NAS folder that
 * is not mounted, renamed, or a wrong setting makes many titles look gone at
 * the same time. A real removal by Lionel touches one title at a time. So:
 * - a folder that cannot be read, or holds nothing, is never trusted;
 * - more than a small share of the titles affected at once is taken for an
 *   accident, and nothing is removed.
 */

import fs from 'fs/promises'
import { unicodeForms } from '@/lib/unicode-forms'

/**
 * Above either bound, the titles affected at once are taken for a folder that
 * is not mounted properly rather than for titles really deleted. The share
 * protects a small collection (10 % of 44 series is 4), the count a large one
 * (10 % of 522 films would be 52, so 25 applies).
 */
export const MASS_REMOVAL_LIMIT = {
  /** Part of the titles checked, strictly exceeded */
  share: 0.1,
  /** Number of titles, strictly exceeded */
  count: 25,
} as const

/**
 * Whether `affected` titles out of `total` exceed the limit. Nothing affected
 * never does; anything affected out of nothing checked always does (the
 * collection cannot be trusted).
 */
export function exceedsMassLimit(affected: number, total: number): boolean {
  if (affected <= 0) return false
  if (affected > MASS_REMOVAL_LIMIT.count) return true
  return total <= 0 || affected / total > MASS_REMOVAL_LIMIT.share
}

/** Entries that say nothing about the media: hidden files (.leon-uploads too) and Synology's own folders */
export function isSystemEntry(name: string): boolean {
  return name.startsWith('.') || name.startsWith('@') || name === '#recycle'
}

export type FolderState =
  | { state: 'readable'; entries: string[] }
  | { state: 'unreadable'; error: string }
  | { state: 'empty' }

/** Read a media folder: unreadable, empty (system entries only), or its real entries */
export async function readFolderState(
  dir: string,
  readdir: (path: string) => Promise<string[]> = (path) => fs.readdir(path),
): Promise<FolderState> {
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch (error) {
    return { state: 'unreadable', error: error instanceof Error ? error.message : String(error) }
  }
  const real = entries.filter((name) => !isSystemEntry(name))
  return real.length === 0 ? { state: 'empty' } : { state: 'readable', entries: real }
}

/**
 * Whether the file is there under any Unicode form of its path: a name whose
 * accents are written in two characters on the NAS is not a missing file.
 */
export async function fileExistsUnderAnyForm(
  filepath: string,
  access: (path: string) => Promise<void> = (path) => fs.access(path),
): Promise<boolean> {
  for (const form of unicodeForms(filepath)) {
    try {
      await access(form)
      return true
    } catch {
      // Not under this form: try the next one
    }
  }
  return false
}
