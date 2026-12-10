/**
 * Email settings, read from the environment on every call so that a change on
 * the NAS only needs a restart, never a rebuild.
 *
 *   RESEND_API_KEY   LEON's own Resend key (send only, leon.direct only).
 *                    Without it nothing is sent.
 *   EMAIL_FROM       Sender, "LEON <ne-pas-repondre@leon.direct>" by default.
 *   EMAIL_REPLY_TO   Optional Reply-To address. Nothing when empty.
 */

export const DEFAULT_EMAIL_FROM = 'LEON <ne-pas-repondre@leon.direct>'

/** Every link of an email points here, whatever host serves LEON. */
export const SITE_URL = 'https://leon.direct'

// Deliberately simple: one address, no spaces, a dot in the domain
const ADDRESS_PATTERN = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/

export interface EmailConfig {
  apiKey: string
  from: string
  replyTo: string | null
  /** EMAIL_REPLY_TO was set but is not a single address: it is left out */
  replyToIgnored: boolean
}

function readVariable(name: string): string {
  return (process.env[name] ?? '').trim()
}

/** One plain address, as accepted for `to` and Reply-To. */
export function isSingleAddress(value: string): boolean {
  return value.length <= 254 && ADDRESS_PATTERN.test(value)
}

/** The settings, or null when no Resend key is set. */
export function readEmailConfig(): EmailConfig | null {
  const apiKey = readVariable('RESEND_API_KEY')
  if (!apiKey) return null

  const from = readVariable('EMAIL_FROM') || DEFAULT_EMAIL_FROM
  const replyTo = readVariable('EMAIL_REPLY_TO')
  // A malformed value is left out rather than sent to Resend, which would refuse every email
  const replyToValid = replyTo !== '' && isSingleAddress(replyTo)

  return {
    apiKey,
    from,
    replyTo: replyToValid ? replyTo : null,
    replyToIgnored: replyTo !== '' && !replyToValid,
  }
}
