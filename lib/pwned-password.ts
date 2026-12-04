/**
 * Tells whether a password appears in a known data breach, with the "range"
 * API of Have I Been Pwned (k-anonymity): only the first 5 hexadecimal
 * characters of the SHA-1 digest leave LEON, the rest is compared here.
 *
 * Server only. This is a courtesy check made before the one-time email link
 * is consumed: Supabase Auth runs the authoritative one. Any doubt (network
 * error, timeout, unexpected answer) therefore gives "unknown", which callers
 * let through.
 *
 * Nothing is logged here, on purpose: neither the password, nor its digest,
 * nor the prefix may reach the logs. The prefix is also removed from Sentry
 * breadcrumbs and spans by lib/sentry-scrub.ts.
 */

import { createHash } from 'crypto'

export type PwnedPasswordStatus = 'compromised' | 'safe' | 'unknown'

export const PWNED_PASSWORD_TIMEOUT_MS = 3000

const RANGE_URL = 'https://api.pwnedpasswords.com/range/'
const PREFIX_LENGTH = 5
// One line of the answer: the 35 remaining characters of a digest, then how many times it was seen
const RANGE_LINE = /^([0-9A-F]{35}):(\d+)$/i

/**
 * Set PWNED_PASSWORD_CHECK=off to skip the lookup (end-to-end tests, which
 * must never call the real service). The answer is then always "unknown".
 */
function isDisabled(): boolean {
  return process.env.PWNED_PASSWORD_CHECK === 'off'
}

function readRange(text: string, suffix: string): PwnedPasswordStatus {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
  if (lines.length === 0) return 'unknown'

  let found = false
  for (const line of lines) {
    const match = RANGE_LINE.exec(line)
    // Not the documented format (an error page, for example): trust nothing in it
    if (!match) return 'unknown'
    // Padding lines (Add-Padding) carry a count of 0: they are not real entries
    if (match[1].toUpperCase() === suffix && Number(match[2]) > 0) found = true
  }
  return found ? 'compromised' : 'safe'
}

export async function checkPwnedPassword(
  password: string,
  timeoutMs: number = PWNED_PASSWORD_TIMEOUT_MS
): Promise<PwnedPasswordStatus> {
  if (isDisabled()) return 'unknown'

  const digest = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase()
  const prefix = digest.slice(0, PREFIX_LENGTH)
  const suffix = digest.slice(PREFIX_LENGTH)

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  // The race also covers a body that stalls after the headers have arrived
  const timedOut = new Promise<PwnedPasswordStatus>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve('unknown')
    }, timeoutMs)
  })

  const lookup = (async (): Promise<PwnedPasswordStatus> => {
    try {
      const response = await fetch(`${RANGE_URL}${prefix}`, {
        // Padding hides the size of the answer, hence the prefix, from a network observer
        headers: { 'Add-Padding': 'true' },
        signal: controller.signal,
        // Never kept in the Next.js data cache
        cache: 'no-store',
      })
      if (response.status !== 200) return 'unknown'
      return readRange(await response.text(), suffix)
    } catch {
      // Deliberately silent: the error may quote the address, which holds the prefix
      return 'unknown'
    }
  })()

  try {
    return await Promise.race([lookup, timedOut])
  } finally {
    clearTimeout(timer)
  }
}
