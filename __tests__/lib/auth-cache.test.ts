/**
 * Auth verification cache: reuse of successful verifications, expiry,
 * playback grace limited to media routes, short-lived failures, size bound.
 * The Supabase call (getUser) is simulated by a fake verifier.
 */

import { describe, it, expect, vi } from 'vitest'
import {
  AuthVerificationCache,
  AUTH_CACHE_MAX_ENTRIES,
  AUTH_CACHE_TTL_MS,
  AUTH_FAILURE_TTL_MS,
  PLAYBACK_GRACE_MS,
  hashToken,
  type TokenVerification,
  type TokenVerifier,
} from '@/lib/auth-cache'

const USER = { id: 'user-1', email: 'user@example.com', displayName: 'User' }
const OK: TokenVerification = { user: USER, error: null }
const KO: TokenVerification = { user: null, error: 'invalid JWT' }

function setup(options: { maxEntries?: number; maxFailureEntries?: number } = {}) {
  let current = 1_700_000_000_000
  const cache = new AuthVerificationCache({ now: () => current, ...options })
  return {
    cache,
    advance: (ms: number) => { current += ms },
  }
}

describe('AuthVerificationCache', () => {
  it('reuses a successful verification without a second network call', async () => {
    const { cache, advance } = setup()
    const getUser = vi.fn<TokenVerifier>().mockResolvedValue(OK)

    expect(await cache.verify('token-a', getUser)).toEqual(OK)
    advance(60_000)
    expect(await cache.verify('token-a', getUser)).toEqual(OK)
    advance(AUTH_CACHE_TTL_MS - 60_000 - 1)
    expect(await cache.verify('token-a', getUser)).toEqual(OK)

    expect(getUser).toHaveBeenCalledTimes(1)
  })

  it('verifies again once the 5 minutes are over', async () => {
    const { cache, advance } = setup()
    const getUser = vi.fn<TokenVerifier>().mockResolvedValue(OK)

    await cache.verify('token-a', getUser)
    advance(AUTH_CACHE_TTL_MS)
    await cache.verify('token-a', getUser)

    expect(getUser).toHaveBeenCalledTimes(2)
  })

  it('rejects an expired token on a regular route after 5 minutes', async () => {
    const { cache, advance } = setup()
    const getUser = vi.fn<TokenVerifier>().mockResolvedValueOnce(OK).mockResolvedValue(KO)

    await cache.verify('token-a', getUser)
    advance(AUTH_CACHE_TTL_MS)

    expect(await cache.verify('token-a', getUser)).toEqual(KO)
  })

  it('keeps a verified token valid for 4 hours on media routes, without network calls', async () => {
    const { cache, advance } = setup()
    const getUser = vi.fn<TokenVerifier>().mockResolvedValueOnce(OK).mockResolvedValue(KO)

    await cache.verify('token-a', getUser, { allowPlaybackGrace: true })
    advance(PLAYBACK_GRACE_MS - 1)

    expect(await cache.verify('token-a', getUser, { allowPlaybackGrace: true })).toEqual(OK)
    expect(getUser).toHaveBeenCalledTimes(1)
  })

  it('ends the playback grace 4 hours after the last successful verification', async () => {
    const { cache, advance } = setup()
    const getUser = vi.fn<TokenVerifier>().mockResolvedValueOnce(OK).mockResolvedValue(KO)

    await cache.verify('token-a', getUser, { allowPlaybackGrace: true })
    advance(PLAYBACK_GRACE_MS)

    expect(await cache.verify('token-a', getUser, { allowPlaybackGrace: true })).toEqual(KO)
    expect(getUser).toHaveBeenCalledTimes(2)
  })

  it('does not extend the grace to regular routes', async () => {
    const { cache, advance } = setup()
    const getUser = vi.fn<TokenVerifier>().mockResolvedValueOnce(OK).mockResolvedValue(KO)

    await cache.verify('token-a', getUser, { allowPlaybackGrace: true })
    advance(30 * 60 * 1000)

    // Same token, expired meanwhile: playback goes on, the rest of the API refuses it.
    expect(await cache.verify('token-a', getUser)).toEqual(KO)
    expect(await cache.verify('token-a', getUser, { allowPlaybackGrace: true })).toEqual(OK)
  })

  it('never grants the grace to a token that was never verified', async () => {
    const { cache } = setup()
    const getUser = vi.fn<TokenVerifier>().mockResolvedValue(KO)

    expect(await cache.verify('forged', getUser, { allowPlaybackGrace: true })).toEqual(KO)
    expect(getUser).toHaveBeenCalledTimes(1)
  })

  it('remembers a failure for 10 seconds at most', async () => {
    const { cache, advance } = setup()
    const getUser = vi.fn<TokenVerifier>().mockResolvedValueOnce(KO).mockResolvedValue(OK)

    expect(await cache.verify('token-a', getUser)).toEqual(KO)
    advance(AUTH_FAILURE_TTL_MS - 1)
    expect(await cache.verify('token-a', getUser)).toEqual(KO)
    expect(getUser).toHaveBeenCalledTimes(1)

    advance(1)
    expect(await cache.verify('token-a', getUser)).toEqual(OK)
    expect(getUser).toHaveBeenCalledTimes(2)
  })

  it('shares one network call between concurrent requests for the same token', async () => {
    const { cache } = setup()
    let release: (value: TokenVerification) => void = () => {}
    const getUser = vi.fn<TokenVerifier>(
      () => new Promise<TokenVerification>((resolve) => { release = resolve })
    )

    const pending = Array.from({ length: 10 }, () =>
      cache.verify('token-a', getUser, { allowPlaybackGrace: true })
    )
    release(OK)

    expect(await Promise.all(pending)).toEqual(Array(10).fill(OK))
    expect(getUser).toHaveBeenCalledTimes(1)
  })

  it('does not cache a verifier that throws', async () => {
    const { cache } = setup()
    const getUser = vi.fn<TokenVerifier>()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue(OK)

    await expect(cache.verify('token-a', getUser)).rejects.toThrow('network down')
    expect(await cache.verify('token-a', getUser)).toEqual(OK)
  })

  it('is bounded to 500 verified tokens and drops the oldest first', async () => {
    const { cache } = setup()
    const getUser = vi.fn<TokenVerifier>().mockResolvedValue(OK)

    for (let i = 0; i <= AUTH_CACHE_MAX_ENTRIES; i++) {
      await cache.verify(`token-${i}`, getUser)
    }
    expect(cache.size).toBe(AUTH_CACHE_MAX_ENTRIES)
    expect(getUser).toHaveBeenCalledTimes(AUTH_CACHE_MAX_ENTRIES + 1)

    // The most recent token is still cached, the very first one was dropped.
    await cache.verify(`token-${AUTH_CACHE_MAX_ENTRIES}`, getUser)
    expect(getUser).toHaveBeenCalledTimes(AUTH_CACHE_MAX_ENTRIES + 1)
    await cache.verify('token-0', getUser)
    expect(getUser).toHaveBeenCalledTimes(AUTH_CACHE_MAX_ENTRIES + 2)
  })

  it('keeps real sessions when flooded with invalid tokens', async () => {
    const { cache } = setup({ maxEntries: 5, maxFailureEntries: 5 })
    const good = vi.fn<TokenVerifier>().mockResolvedValue(OK)
    const bad = vi.fn<TokenVerifier>().mockResolvedValue(KO)

    await cache.verify('viewer', good, { allowPlaybackGrace: true })
    for (let i = 0; i < 50; i++) await cache.verify(`garbage-${i}`, bad)

    expect(cache.size).toBeLessThanOrEqual(10)
    await cache.verify('viewer', good, { allowPlaybackGrace: true })
    expect(good).toHaveBeenCalledTimes(1)
  })

  it('never stores the token itself', async () => {
    const { cache } = setup()
    const token = 'eyJhbGciOiJIUzI1NiJ9.secret-payload.signature'
    await cache.verify(token, vi.fn<TokenVerifier>().mockResolvedValue(OK))
    await cache.verify(`${token}-bad`, vi.fn<TokenVerifier>().mockResolvedValue(KO))

    const dump = JSON.stringify(cache, (_key, value: unknown) =>
      value instanceof Map ? Array.from(value.entries()) : value
    )
    expect(dump).toContain(hashToken(token))
    expect(dump).not.toContain(token)
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/)
  })
})
