/**
 * Keeps the one-time token of the email links (token_hash) and the
 * unsubscribe token of LEON's own emails (jeton, COURRIELS-1) out of Sentry,
 * and the digest prefix sent to Have I Been Pwned (lib/pwned-password.ts),
 * which the SDK records as the address of an outgoing request.
 *
 * The token sits in the address of /choisir-mot-de-passe, so it would
 * otherwise travel in page URLs, referrers, navigation breadcrumbs,
 * transaction data and span attributes. Every string of an outgoing event is
 * rewritten, whatever field it is in, so a new SDK field cannot leak it.
 */

const FILTERED = '[Filtered]'
// token_hash=<value> or jeton=<value> in a URL or query string, also when the "=" is percent-encoded
const TOKEN_IN_TEXT = /((?:token_?hash|jeton)(?:=|%3D))[^&#\s"'<>\\]+/gi
const TOKEN_NAME = /token_?hash|jeton/i
// Object keys that hold a token itself: token_hash, tokenHash, jeton, unsubscribe_token, unsubscribeToken
const TOKEN_KEY = /^(?:token_?hash|jeton|unsubscribe_?token)$/i
// Address or bare path of a Have I Been Pwned range lookup: /range/<5 hexadecimal characters>
const PWNED_RANGE_IN_TEXT = /((?:^|pwnedpasswords\.com)(?:\/|%2F)range(?:\/|%2F))[0-9a-f]{5}(?![0-9a-z])/gi
const MAX_DEPTH = 12

/** Replace the value of every token_hash or jeton parameter found in a string. */
export function scrubTokenFromText(text: string): string {
  if (text.length < 7 || !TOKEN_NAME.test(text)) return text
  return text.replace(TOKEN_IN_TEXT, `$1${FILTERED}`)
}

/** Replace the digest prefix of a Have I Been Pwned range lookup found in a string. */
export function scrubPwnedRangeFromText(text: string): string {
  if (text.length < 12 || !/range/i.test(text)) return text
  return text.replace(PWNED_RANGE_IN_TEXT, `$1${FILTERED}`)
}

function scrubValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return scrubPwnedRangeFromText(scrubTokenFromText(value))
  if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) return value
  if (seen.has(value)) return value
  seen.add(value)

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      value[i] = scrubValue(value[i], depth + 1, seen)
    }
    return value
  }

  // Plain data only: class instances (Date, Error, DOM nodes) are left alone
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return value

  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (TOKEN_KEY.test(key) && record[key] !== undefined && record[key] !== null) {
      record[key] = FILTERED
    } else {
      record[key] = scrubValue(record[key], depth + 1, seen)
    }
  }
  return value
}

/**
 * Scrub an outgoing Sentry payload in place (error event, transaction event
 * or breadcrumb) and return it, for use in beforeSend, beforeSendTransaction
 * and beforeBreadcrumb.
 */
export function scrubSentryPayload<T>(payload: T): T {
  return scrubValue(payload, 0, new WeakSet<object>()) as T
}
