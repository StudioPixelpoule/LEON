/**
 * The only links and pictures an email of LEON may carry: pages of
 * leon.direct and TMDB posters. No link shortener, no redirect, no tracking.
 */

import { SITE_URL } from './config'

const SITE_HOST = new URL(SITE_URL).host
const TMDB_IMAGE_HOST = 'image.tmdb.org'

/** Unsubscribe token: 64 hexadecimal characters (32 random bytes, see the migration). */
export const UNSUBSCRIBE_TOKEN_PATTERN = /^[0-9a-f]{64}$/

function parse(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

/** An https page of leon.direct, without credentials or another port. */
export function isLeonLink(url: string): boolean {
  const parsed = parse(url)
  return parsed !== null && parsed.protocol === 'https:' && parsed.host === SITE_HOST && !parsed.username
}

/** An https picture served by TMDB. */
export function isTmdbImage(url: string): boolean {
  const parsed = parse(url)
  return parsed !== null && parsed.protocol === 'https:' && parsed.host === TMDB_IMAGE_HOST && !parsed.username
}

export function isUnsubscribeToken(value: unknown): value is string {
  return typeof value === 'string' && UNSUBSCRIBE_TOKEN_PATTERN.test(value)
}

/** The page with the « Me désabonner » button (footer link of an email). */
export function unsubscribePageUrl(token: string): string {
  return `${SITE_URL}/desabonnement?jeton=${encodeURIComponent(token)}`
}

/** One-click unsubscribe address of the List-Unsubscribe header (RFC 8058): POST only. */
export function oneClickUnsubscribeUrl(token: string): string {
  return `${SITE_URL}/api/email/unsubscribe?jeton=${encodeURIComponent(token)}`
}

/** Headers that let a mail client unsubscribe in one click (RFC 2369 and RFC 8058). */
export function listUnsubscribeHeaders(token: string): Record<string, string> {
  return {
    'List-Unsubscribe': `<${oneClickUnsubscribeUrl(token)}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  }
}
