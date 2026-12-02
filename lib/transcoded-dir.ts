/**
 * Where the transcoded folder of a media lives, whatever the Unicode form of
 * its file name.
 *
 * A transcoded folder is named after the source file name as it was on disk
 * when it was transcoded, with every character outside a short list replaced
 * by "_". A name copied from a Mac is decomposed (NFD): its combining accents
 * became "_" ("sorcie_re"), while a composed (NFC) name kept its accents
 * ("sorcière"). Linux compares file names byte by byte, so the folder is
 * looked up under the name derived from each form, and the one that exists
 * is kept. Nothing is renamed and no form is imposed.
 *
 * This module only reads. How new transcodes name their folder is decided by
 * lib/transcoding/media-scanner.ts.
 */

import { existsSync } from 'fs'
import path from 'path'
import { unicodeForms } from '@/lib/unicode-forms'

const TRANSCODED_DIR = process.env.TRANSCODED_DIR || '/leon/transcoded'

/** Same rule as the transcoder: anything outside this list becomes "_". */
const UNSAFE_NAME_CHARACTERS = /[^a-zA-Z0-9àâäéèêëïîôùûüç\s\-_.()[\]]/gi

/** Folder names derived from each Unicode form of the file name, without duplicates. */
function transcodedDirNames(filepath: string): string[] {
  const names: string[] = []
  for (const form of unicodeForms(filepath)) {
    const filename = path.basename(form, path.extname(form))
    const name = filename.replace(UNSAFE_NAME_CHARACTERS, '_')
    // A name that would point at the transcoded root or above it is never tried
    if (name === '' || name === '.' || name === '..') continue
    if (!names.includes(name)) names.push(name)
  }
  return names
}

/**
 * Candidate folders for a media, in the order they are tried: for each
 * Unicode form of the name (as received, NFC, NFD), the root folder (films)
 * then series/ (episodes).
 */
export function transcodedDirCandidates(filepath: string): string[] {
  return transcodedDirNames(filepath).flatMap((name) => [
    path.join(TRANSCODED_DIR, name),
    path.join(TRANSCODED_DIR, 'series', name),
  ])
}

export interface FindTranscodedDirOptions {
  /** Only keep a folder that contains this file (for example ".done"). */
  marker?: string
}

/**
 * Find the transcoded folder of a media on disk.
 * Returns the first candidate that exists, or null when there is none.
 * Costs one disk probe per candidate tried: one for a film whose name has a
 * single Unicode form and whose folder exists.
 */
export function findTranscodedDir(
  filepath: string,
  options: FindTranscodedDirOptions = {}
): string | null {
  const { marker } = options
  for (const dir of transcodedDirCandidates(filepath)) {
    if (existsSync(marker ? path.join(dir, marker) : dir)) return dir
  }
  return null
}

/**
 * Folder to report for a media that has no transcoded folder: the root
 * folder named after the path as received.
 */
export function defaultTranscodedDir(filepath: string): string {
  const [first] = transcodedDirCandidates(filepath)
  return first ?? path.join(TRANSCODED_DIR, '_')
}
