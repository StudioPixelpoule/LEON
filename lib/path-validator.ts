/**
 * Validation et sécurisation des chemins de fichiers
 * Protection contre le path traversal et accès non autorisés
 */

import path from 'path'
import { existsSync } from 'fs'
import { unicodeForms } from '@/lib/unicode-forms'

/**
 * Racines autorisées pour l'accès aux fichiers média
 * Ces chemins sont définis en variables d'environnement ou par défaut
 */
const ALLOWED_ROOTS = (() => {
  const roots: string[] = []
  
  // Chemins depuis les variables d'environnement
  if (process.env.MEDIA_ROOT) {
    roots.push(process.env.MEDIA_ROOT)
  }
  if (process.env.TRANSCODED_DIR) {
    roots.push(process.env.TRANSCODED_DIR)
  }
  
  // Chemins par défaut pour LEON
  roots.push('/leon/media', '/leon/transcoded')

  // No temporary folder and no /Volumes (SOUS-TITRES-SÛRS): every route that
  // checks a path here receives the path of a film or an episode, which lies
  // in the media folder. /tmp/leon-hls served the retired live conversion,
  // /tmp/leon-audio-remux is written by /api/stream-audio under a name it
  // builds itself, /Volumes was the NAS mounted on a Mac during development.

  return roots
})()

export type PathValidationResult = {
  valid: boolean
  normalized?: string
  error?: string
}

export interface PathValidationOptions {
  /** Refuse a path that exists on disk under none of its Unicode forms. */
  requireExists?: boolean
  allowedRoots?: string[]
  /**
   * Look on disk for the Unicode form that exists (default). With `false`
   * the disk is never touched and the path is returned as received: for
   * callers that never open the source file (HLS playback).
   */
  checkDisk?: boolean
}

type FormCheck =
  | { ok: true; resolved: string }
  | { ok: false; reason: 'traversal' | 'dangerous' | 'forbidden'; resolved?: string }

// Caractères dangereux
const DANGEROUS_PATTERNS = [
  /\0/,           // Null byte injection
  /[\r\n]/,       // Line injection
  /[<>|]/,        // Shell metacharacters
  /\$\(/,         // Command substitution
  /`/,            // Backtick command substitution
]

/**
 * A folder separator, a backslash or a dot written in URL encoding. The query
 * string is decoded once before it reaches this module, so such a sequence in
 * a path means it was encoded twice: never a real media file name.
 */
const ENCODED_SEPARATOR_OR_DOT = /%(2f|5c|2e)/i

/**
 * True when ".." is a whole segment of the path: between two separators, at
 * the start or at the end. A backslash counts as a separator here. Two dots
 * inside a name ("Asteroid.City..mkv", "M..Mossback.avi") are not a segment.
 */
function hasParentSegment(input: string): boolean {
  return input.split(/[\\/]/).some(segment => segment === '..')
}

/**
 * Security checks for one form of a path: path traversal, dangerous
 * characters, allowed roots. Never touches the disk.
 */
function checkPathForm(input: string, allowedRoots: string[]): FormCheck {
  // Détection path traversal - CRITIQUE
  if (hasParentSegment(input) || ENCODED_SEPARATOR_OR_DOT.test(input)) {
    return { ok: false, reason: 'traversal' }
  }

  if (DANGEROUS_PATTERNS.some(pattern => pattern.test(input))) {
    return { ok: false, reason: 'dangerous' }
  }

  // Résoudre le chemin absolu
  const resolved = path.resolve(input)

  // Vérifier que le chemin résolu commence par une racine autorisée
  const isAllowed = allowedRoots.some(root => {
    const normalizedRoot = path.resolve(root)
    return resolved.startsWith(normalizedRoot + path.sep) || resolved === normalizedRoot
  })

  return isAllowed ? { ok: true, resolved } : { ok: false, reason: 'forbidden', resolved }
}

/**
 * Valider un chemin de fichier média
 * Vérifie contre le path traversal et les accès non autorisés
 *
 * A file name can be stored in two Unicode forms (see lib/unicode-forms.ts)
 * and Linux tells them apart. No form is imposed: once the security checks
 * have passed, the path is looked up on disk as received, then in NFC, then
 * in NFD, and the form that exists is returned. Every form goes through the
 * same security checks before it is tried; a form that fails them is never
 * looked up. When no form exists, the NFC path is returned, as before.
 *
 * @param filepath - Chemin à valider
 * @param options - Options de validation
 * @returns Résultat de validation avec chemin normalisé si valide
 */
export function validateMediaPath(
  filepath: string | null | undefined,
  options: PathValidationOptions = {}
): PathValidationResult {
  const { requireExists = false, allowedRoots = ALLOWED_ROOTS, checkDisk = true } = options
  
  // Vérification de base
  if (!filepath || typeof filepath !== 'string') {
    return { valid: false, error: 'Chemin manquant ou invalide' }
  }
  
  // The NFC form decides whether the path is accepted, as it always did
  const primary = checkPathForm(filepath.normalize('NFC'), allowedRoots)
  if (!primary.ok) {
    if (primary.reason === 'traversal') {
      console.error('[PATH-VALIDATOR] Path traversal détecté:', filepath.slice(0, 100))
      return { valid: false, error: 'Chemin invalide - path traversal détecté' }
    }
    if (primary.reason === 'dangerous') {
      console.error('[PATH-VALIDATOR] Caractère dangereux détecté:', filepath.slice(0, 50))
      return { valid: false, error: 'Chemin contient des caractères non autorisés' }
    }
    console.warn('[PATH-VALIDATOR] Accès non autorisé:', (primary.resolved ?? '').slice(0, 100))
    return { valid: false, error: 'Accès non autorisé à ce chemin' }
  }

  // Forms that may be tried: only those that pass the same checks
  const candidates: string[] = []
  for (const form of unicodeForms(filepath)) {
    const check = checkPathForm(form, allowedRoots)
    if (check.ok && !candidates.includes(check.resolved)) candidates.push(check.resolved)
  }

  if (!checkDisk && !requireExists) {
    return { valid: true, normalized: candidates[0] ?? primary.resolved }
  }

  const existing = candidates.find(candidate => existsSync(candidate))
  if (existing) {
    return { valid: true, normalized: existing }
  }

  // Vérifier l'existence si demandé
  if (requireExists) {
    return { valid: false, error: 'Fichier non trouvé' }
  }
  
  return { valid: true, normalized: primary.resolved }
}

/**
 * Valider un chemin et retourner le chemin normalisé ou lancer une erreur
 * Version pratique pour les routes API
 */
export function getValidatedPath(
  filepath: string | null | undefined,
  options: PathValidationOptions = {}
): string {
  const result = validateMediaPath(filepath, options)
  
  if (!result.valid || !result.normalized) {
    throw new PathValidationError(result.error || 'Chemin invalide')
  }
  
  return result.normalized
}

/**
 * Erreur personnalisée pour validation de chemin
 */
export class PathValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PathValidationError'
  }
}

/**
 * Échapper un chemin pour utilisation dans une commande shell
 * À utiliser UNIQUEMENT si spawn() n'est pas possible
 * Préférer TOUJOURS spawn() avec arguments séparés
 */
export function escapeShellArg(arg: string): string {
  // Double-quote avec échappement des caractères spéciaux
  return `"${arg.replace(/(["\$`\\])/g, '\\$1')}"`
}

/**
 * Vérifier si un chemin est dans un répertoire autorisé
 * Utile pour les vérifications rapides
 */
export function isPathAllowed(filepath: string): boolean {
  return validateMediaPath(filepath, { checkDisk: false }).valid
}
