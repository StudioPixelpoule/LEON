/**
 * In-memory cache of access token verifications.
 *
 * Verifying a token means a network call to Supabase. Media routes are hit
 * about once per second per viewer (HLS segments), so the result is kept in
 * memory:
 * - a token verified successfully is accepted without a network call for
 *   AUTH_CACHE_TTL_MS;
 * - on media routes it stays accepted for PLAYBACK_GRACE_MS after its last
 *   successful verification, even if it has expired since, so a film is not
 *   cut when the session expires mid-playback;
 * - failures are remembered for AUTH_FAILURE_TTL_MS at most;
 * - tokens are never stored: entries are keyed by their SHA-256 hash.
 */

import { createHash } from 'crypto'

export const AUTH_CACHE_TTL_MS = 5 * 60 * 1000
export const AUTH_FAILURE_TTL_MS = 10 * 1000
export const PLAYBACK_GRACE_MS = 4 * 60 * 60 * 1000
export const AUTH_CACHE_MAX_ENTRIES = 500
/** Failures live at most 10 seconds: a small separate budget is enough. */
export const AUTH_FAILURE_CACHE_MAX_ENTRIES = 100

export interface AuthUser {
  id: string
  email: string
  displayName?: string
}

export type TokenVerification =
  | { user: AuthUser; error: null }
  | { user: null; error: string }

export type TokenVerifier = (token: string) => Promise<TokenVerification>

export interface VerifyOptions {
  /** Media routes only: accept a token for PLAYBACK_GRACE_MS after its last successful verification. */
  allowPlaybackGrace?: boolean
}

interface SuccessEntry {
  user: AuthUser
  verifiedAt: number
}

interface FailureEntry {
  error: string
  failedAt: number
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Inserts at the most recent position and drops the oldest entries beyond the limit. */
function setBounded<V>(map: Map<string, V>, key: string, value: V, maxEntries: number): void {
  map.delete(key)
  map.set(key, value)
  while (map.size > maxEntries) {
    const oldest = map.keys().next()
    if (oldest.done) break
    map.delete(oldest.value)
  }
}

export class AuthVerificationCache {
  // Successes and failures are kept apart so that a flood of invalid tokens
  // can never evict the sessions of real viewers.
  private readonly successes = new Map<string, SuccessEntry>()
  private readonly failures = new Map<string, FailureEntry>()
  private readonly inFlight = new Map<string, Promise<TokenVerification>>()
  private readonly now: () => number
  private readonly maxEntries: number
  private readonly maxFailureEntries: number

  constructor(options: { now?: () => number; maxEntries?: number; maxFailureEntries?: number } = {}) {
    this.now = options.now ?? Date.now
    this.maxEntries = options.maxEntries ?? AUTH_CACHE_MAX_ENTRIES
    this.maxFailureEntries = options.maxFailureEntries ?? AUTH_FAILURE_CACHE_MAX_ENTRIES
  }

  /** Number of entries currently held (successes + failures). */
  get size(): number {
    return this.successes.size + this.failures.size
  }

  async verify(
    token: string,
    verifier: TokenVerifier,
    options: VerifyOptions = {}
  ): Promise<TokenVerification> {
    const key = hashToken(token)
    const now = this.now()

    const success = this.successes.get(key)
    if (success) {
      const age = now - success.verifiedAt
      const maxAge = options.allowPlaybackGrace ? PLAYBACK_GRACE_MS : AUTH_CACHE_TTL_MS
      if (age >= 0 && age < maxAge) {
        return { user: success.user, error: null }
      }
      if (age < 0 || age >= PLAYBACK_GRACE_MS) {
        this.successes.delete(key)
      }
    }

    const failure = this.failures.get(key)
    if (failure) {
      const age = now - failure.failedAt
      if (age >= 0 && age < AUTH_FAILURE_TTL_MS) {
        return { user: null, error: failure.error }
      }
      this.failures.delete(key)
    }

    // Concurrent requests carrying the same token share a single network call.
    const pending = this.inFlight.get(key)
    if (pending) return pending

    const verification = this.runVerifier(key, token, verifier)
    this.inFlight.set(key, verification)
    try {
      return await verification
    } finally {
      this.inFlight.delete(key)
    }
  }

  private async runVerifier(
    key: string,
    token: string,
    verifier: TokenVerifier
  ): Promise<TokenVerification> {
    const result = await verifier(token)
    if (result.user) {
      this.failures.delete(key)
      setBounded(this.successes, key, { user: result.user, verifiedAt: this.now() }, this.maxEntries)
    } else {
      // The last success, if any, is kept: it still backs the playback grace.
      setBounded(this.failures, key, { error: result.error, failedAt: this.now() }, this.maxFailureEntries)
    }
    return result
  }
}

declare global {
  var __leonAuthVerificationCache: AuthVerificationCache | undefined
}

/** One cache per process, shared by every route bundle. */
export function getAuthVerificationCache(): AuthVerificationCache {
  if (!globalThis.__leonAuthVerificationCache) {
    globalThis.__leonAuthVerificationCache = new AuthVerificationCache()
  }
  return globalThis.__leonAuthVerificationCache
}
