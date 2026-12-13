/**
 * Messages shown to a member when signing in or setting a password fails.
 *
 * The one place where an error of Supabase Auth becomes a sentence in French.
 * The sign-in (contexts/AuthContext.tsx), the "Mot de passe oublié" and
 * "Choisissez votre mot de passe" pages, the password section of the
 * "Paramètres" page and their routes take their messages from here. Supabase's own text (in English) is never shown: it only goes
 * to the logs, through authErrorForLog, with any address taken out.
 *
 * No message tells whether an account exists for an address.
 */

export const AUTH_MESSAGES = {
  invalidCredentials: 'Adresse ou mot de passe incorrect.',
  emailNotConfirmed:
    'Votre adresse n\'est pas encore confirmée. Suivez le lien reçu par courriel, puis réessayez.',
  rateLimited: 'Trop de demandes. Réessayez dans quelques minutes.',
  network: 'Connexion impossible. Vérifiez votre réseau, puis réessayez.',
  unavailable: 'Service indisponible. Réessayez plus tard.',
  generic: 'Une erreur est survenue. Réessayez dans un instant.',
  sessionExpired: 'Votre session a expiré. Reconnectez-vous.',
  invalidRequest: 'Demande invalide.',
  invalidEmail: 'Adresse courriel invalide.',
  invalidLink:
    'Ce lien a expiré, a déjà été utilisé ou n\'est pas valide. Demandez un nouveau lien.',
  weakPassword: 'Ce mot de passe n\'est pas assez sûr. Choisissez-en un autre.',
  compromisedPassword:
    'Ce mot de passe figure dans une fuite de données connue. Choisissez-en un autre.',
  passwordRefused:
    'Ce mot de passe n\'a pas été accepté et le lien ne peut plus servir. Demandez un nouveau lien, puis choisissez un autre mot de passe.',
  // Password change from the "Paramètres" page (app/api/account/password)
  currentPasswordMissing: 'Saisissez votre mot de passe actuel.',
  currentPasswordWrong: 'Mot de passe actuel incorrect.',
  samePassword: 'Choisissez un mot de passe différent de l\'actuel.',
  reauthenticationNeeded:
    'Pour changer de mot de passe, déconnectez-vous, reconnectez-vous, puis réessayez.',
  tooManyPasswordAttempts:
    'Trop de tentatives. Réessayez dans un quart d\'heure.',
} as const

export type AuthMessageKey = keyof typeof AUTH_MESSAGES

/**
 * Supabase Auth error codes (error.code) and the message each one gets.
 * Codes left out get the generic message.
 */
const MESSAGE_BY_CODE: Readonly<Record<string, AuthMessageKey>> = {
  // Wrong pair. "user_not_found" and "user_banned" get the same answer, so
  // that no message tells whether an account exists for the address.
  invalid_credentials: 'invalidCredentials',
  user_not_found: 'invalidCredentials',
  user_banned: 'invalidCredentials',
  validation_failed: 'invalidCredentials',
  email_address_invalid: 'invalidEmail',
  // Only returned once the password is right
  email_not_confirmed: 'emailNotConfirmed',
  // Too many attempts
  over_request_rate_limit: 'rateLimited',
  over_email_send_rate_limit: 'rateLimited',
  // Supabase is slow or failing
  request_timeout: 'unavailable',
  unexpected_failure: 'unavailable',
  hook_timeout: 'unavailable',
  hook_timeout_after_retry: 'unavailable',
  // Session gone
  session_expired: 'sessionExpired',
  session_not_found: 'sessionExpired',
  refresh_token_not_found: 'sessionExpired',
  refresh_token_already_used: 'sessionExpired',
  // Email links
  otp_expired: 'invalidLink',
  flow_state_expired: 'invalidLink',
  flow_state_not_found: 'invalidLink',
  // New password refused
  weak_password: 'weakPassword',
  same_password: 'samePassword',
  // Supabase's "secure password change": the session is too old to change the password
  reauthentication_needed: 'reauthenticationNeeded',
}

/**
 * English messages of servers too old to send a code. Only the ones a member
 * can meet here; anything else gets the generic message.
 */
const MESSAGE_BY_LEGACY_TEXT: Readonly<Record<string, AuthMessageKey>> = {
  'invalid login credentials': 'invalidCredentials',
  'email not confirmed': 'emailNotConfirmed',
}

/** The fields of an error that matter here, whatever its shape. */
interface ErrorFields {
  code?: string
  status?: number
  name?: string
  message?: string
}

function fieldsOf(error: unknown): ErrorFields {
  if (typeof error === 'string') return { message: error }
  if (!error || typeof error !== 'object') return {}
  const candidate = error as Record<string, unknown>
  return {
    code: typeof candidate.code === 'string' ? candidate.code : undefined,
    status: typeof candidate.status === 'number' ? candidate.status : undefined,
    name: typeof candidate.name === 'string' ? candidate.name : undefined,
    message: typeof candidate.message === 'string' ? candidate.message : undefined,
  }
}

// What fetch throws when the network is down, depending on the browser
const NETWORK_FAILURE_TEXT = /failed to fetch|load failed|networkerror|network request failed/i

/**
 * The message, in French, for an error of Supabase Auth (or anything thrown
 * while asking it). Never Supabase's own text.
 */
export function authErrorMessage(error: unknown): string {
  const { code, status, name, message } = fieldsOf(error)

  const byCode = code ? MESSAGE_BY_CODE[code] : undefined
  if (byCode) return AUTH_MESSAGES[byCode]

  // Supabase could not be reached at all (status 0) or answered with a gateway error
  if (name === 'AuthRetryableFetchError') {
    return status && status >= 500 ? AUTH_MESSAGES.unavailable : AUTH_MESSAGES.network
  }
  // Raised by the client before any request, when a field is empty
  if (name === 'AuthInvalidCredentialsError') return AUTH_MESSAGES.invalidCredentials
  if (name === 'TypeError' && message && NETWORK_FAILURE_TEXT.test(message)) {
    return AUTH_MESSAGES.network
  }

  if (status === 429) return AUTH_MESSAGES.rateLimited
  if (status !== undefined && status >= 500) return AUTH_MESSAGES.unavailable

  const byText = message ? MESSAGE_BY_LEGACY_TEXT[message.trim().toLowerCase()] : undefined
  if (byText) return AUTH_MESSAGES[byText]

  return AUTH_MESSAGES.generic
}

const EMAIL_IN_TEXT = /[^\s@<>()"',;:]+@[^\s@<>()"',;:]+/g
const LOG_MESSAGE_MAX_LENGTH = 200

/**
 * The original error, for the logs: code, status, kind and Supabase's text,
 * with any email address replaced by "[adresse]".
 *
 * withText: false leaves the text out, for routes where it could carry a
 * secret of the request (a one-time token, a new password).
 */
export function authErrorForLog(error: unknown, { withText = true }: { withText?: boolean } = {}): string {
  const { code, status, name, message } = fieldsOf(error)
  const parts: string[] = []
  if (code) parts.push(`code=${code}`)
  if (status !== undefined) parts.push(`status=${status}`)
  if (name) parts.push(`name=${name}`)
  if (message && withText) {
    const clean = message.replace(EMAIL_IN_TEXT, '[adresse]').slice(0, LOG_MESSAGE_MAX_LENGTH)
    parts.push(`message=${JSON.stringify(clean)}`)
  }
  return parts.length > 0 ? parts.join(' ') : 'unknown'
}

/** True when the message comes from the table: a known case, not the generic answer. */
export function isKnownAuthError(error: unknown): boolean {
  return authErrorMessage(error) !== AUTH_MESSAGES.generic
}
