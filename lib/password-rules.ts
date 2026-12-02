/**
 * Password rules shared by the "choose your password" page and its route.
 */

export const PASSWORD_MIN_LENGTH = 8
// bcrypt, used by Supabase Auth, ignores everything after 72 bytes
export const PASSWORD_MAX_LENGTH = 72

/** Email link types the "choose your password" page accepts. */
export const PASSWORD_LINK_TYPES = ['recovery', 'invite'] as const
export type PasswordLinkType = (typeof PASSWORD_LINK_TYPES)[number]

export function isPasswordLinkType(value: unknown): value is PasswordLinkType {
  return typeof value === 'string' && (PASSWORD_LINK_TYPES as readonly string[]).includes(value)
}

/** Returns a message in French when the pair is not acceptable, null otherwise. */
export function validateNewPassword(password: string, confirmation: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Le mot de passe doit contenir au moins ${PASSWORD_MIN_LENGTH} caractères.`
  }
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_LENGTH) {
    return `Le mot de passe est trop long (${PASSWORD_MAX_LENGTH} caractères au plus).`
  }
  if (password !== confirmation) {
    return 'Les deux mots de passe ne sont pas identiques.'
  }
  return null
}
