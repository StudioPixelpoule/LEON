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
 * This module only reads. It holds the naming rule, shared with
 * lib/transcoding/media-scanner.ts, which decides where a new transcode
 * writes (getOutputDir).
 */

import { existsSync } from 'fs'
import path from 'path'
import { unicodeForms } from '@/lib/unicode-forms'

const TRANSCODED_DIR = process.env.TRANSCODED_DIR || '/leon/transcoded'

/** Anything outside this list becomes "_" in a transcoded folder name. */
const UNSAFE_NAME_CHARACTERS = /[^a-zA-Z0-9àâäéèêëïîôùûüç\s\-_.()[\]]/gi

/**
 * The one naming rule of transcoded folders: the file name without its
 * extension, every character outside a short list replaced by "_".
 * Applied to the path exactly as given: no Unicode form is chosen here.
 */
export function transcodedDirName(filepath: string): string {
  const filename = path.basename(filepath, path.extname(filepath))
  return filename.replace(UNSAFE_NAME_CHARACTERS, '_')
}

/** Folder names derived from each Unicode form of the file name, without duplicates. */
function transcodedDirNames(filepath: string): string[] {
  const names: string[] = []
  for (const form of unicodeForms(filepath)) {
    const name = transcodedDirName(form)
    // A name that would point at the transcoded root or above it is never tried
    if (name === '' || name === '.' || name === '..') continue
    if (!names.includes(name)) names.push(name)
  }
  return names
}

/**
 * Where a media's folder can be: "movie" is the root of the transcoded
 * folder, "episode" is series/. Without a kind, both are tried.
 */
export type TranscodedKind = 'movie' | 'episode'

export interface TranscodedDirSearchOptions {
  /** Only look where this kind of media is stored. */
  kind?: TranscodedKind
}

/**
 * Candidate folders for a media, in the order they are tried: for each
 * Unicode form of the name (as received, NFC, NFD), the root folder (films)
 * then series/ (episodes), or only the one location matching `kind`.
 */
export function transcodedDirCandidates(
  filepath: string,
  options: TranscodedDirSearchOptions = {}
): string[] {
  const { kind } = options
  return transcodedDirNames(filepath).flatMap((name) => {
    const candidates: string[] = []
    if (kind !== 'episode') candidates.push(path.join(TRANSCODED_DIR, name))
    if (kind !== 'movie') candidates.push(path.join(TRANSCODED_DIR, 'series', name))
    return candidates
  })
}

export interface FindTranscodedDirOptions extends TranscodedDirSearchOptions {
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
  const { marker, kind } = options
  for (const dir of transcodedDirCandidates(filepath, { kind })) {
    if (existsSync(marker ? path.join(dir, marker) : dir)) return dir
  }
  return null
}

/**
 * Every existing transcoded folder of a media, in the order they are tried.
 * Usually one; two when the media was transcoded under two Unicode forms.
 */
export function findTranscodedDirs(
  filepath: string,
  options: TranscodedDirSearchOptions = {}
): string[] {
  return transcodedDirCandidates(filepath, options).filter((dir) => existsSync(dir))
}

/**
 * Folder to report for a media that has no transcoded folder: the root
 * folder named after the path as received.
 */
export function defaultTranscodedDir(filepath: string): string {
  const [first] = transcodedDirCandidates(filepath)
  return first ?? path.join(TRANSCODED_DIR, '_')
}
