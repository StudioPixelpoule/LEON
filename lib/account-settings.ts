/**
 * Rules of the account settings page (/parametres), shared by the page and
 * its routes (app/api/account/*).
 *
 * The display name is stored twice, on purpose:
 * - profiles.display_name, which the Friday digest greets with
 *   (lib/email/recipients.ts);
 * - the account's user_metadata.display_name, which the site header, the
 *   admin's Personnes screen and the media requests read.
 * The route writes both, so that the name is the same everywhere.
 */

export const DISPLAY_NAME_MAX_LENGTH = 40

export const ACCOUNT_MESSAGES = {
  nameEmpty: 'Saisissez un nom.',
  nameTooLong: `Le nom ne peut pas dépasser ${DISPLAY_NAME_MAX_LENGTH} caractères.`,
  unavailable: 'Le service est indisponible pour le moment. Réessayez plus tard.',
  invalidRequest: 'Demande invalide.',
} as const

export type DisplayNameCheck = { ok: true; name: string } | { ok: false; error: string }

// Control characters (line breaks, tabs, invisible codes) have no place in a name
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g

/**
 * The name as it will be stored: spaces around it removed, runs of spaces
 * inside it reduced to one. Its length is counted in characters as a person
 * sees them (an accented letter or an emoji counts once).
 */
export function checkDisplayName(value: unknown): DisplayNameCheck {
  if (typeof value !== 'string') return { ok: false, error: ACCOUNT_MESSAGES.nameEmpty }
  const name = value.replace(CONTROL_CHARACTERS, ' ').replace(/\s+/g, ' ').trim()
  if (!name) return { ok: false, error: ACCOUNT_MESSAGES.nameEmpty }
  if (Array.from(name).length > DISPLAY_NAME_MAX_LENGTH) {
    return { ok: false, error: ACCOUNT_MESSAGES.nameTooLong }
  }
  return { ok: true, name }
}

/** What GET /api/account answers. */
export interface AccountSettings {
  /** null when the account has no name yet */
  displayName: string | null
  email: string
  /** null when the preference cannot be read right now */
  weeklyDigest: boolean | null
}
