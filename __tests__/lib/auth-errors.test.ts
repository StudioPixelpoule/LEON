/**
 * Sign-in and password errors: every case gets a sentence in French, never
 * Supabase's English text, and the logs never carry an address.
 */

import { describe, it, expect } from 'vitest'
import { AuthApiError, AuthRetryableFetchError, AuthInvalidCredentialsError } from '@supabase/supabase-js'
import { AUTH_MESSAGES, authErrorMessage, authErrorForLog, isKnownAuthError } from '@/lib/auth-errors'

describe('authErrorMessage', () => {
  it('wrong password: "Adresse ou mot de passe incorrect."', () => {
    const error = new AuthApiError('Invalid login credentials', 400, 'invalid_credentials')
    expect(authErrorMessage(error)).toBe('Adresse ou mot de passe incorrect.')
  })

  it('never tells whether the account exists', () => {
    const wrongPassword = authErrorMessage(new AuthApiError('Invalid login credentials', 400, 'invalid_credentials'))
    for (const code of ['user_not_found', 'user_banned']) {
      expect(authErrorMessage(new AuthApiError('x', 400, code))).toBe(wrongPassword)
    }
  })

  it.each([
    ['email_not_confirmed', 400, AUTH_MESSAGES.emailNotConfirmed],
    ['over_request_rate_limit', 429, AUTH_MESSAGES.rateLimited],
    ['over_email_send_rate_limit', 429, AUTH_MESSAGES.rateLimited],
    ['request_timeout', 504, AUTH_MESSAGES.unavailable],
    ['unexpected_failure', 500, AUTH_MESSAGES.unavailable],
    ['email_address_invalid', 400, AUTH_MESSAGES.invalidEmail],
    ['session_expired', 403, AUTH_MESSAGES.sessionExpired],
    ['otp_expired', 403, AUTH_MESSAGES.invalidLink],
    ['weak_password', 422, AUTH_MESSAGES.weakPassword],
  ])('code %s', (code, status, expected) => {
    expect(authErrorMessage(new AuthApiError('English text', status, code))).toBe(expected)
  })

  it('network down: the network message', () => {
    expect(authErrorMessage(new AuthRetryableFetchError('Failed to fetch', 0))).toBe(AUTH_MESSAGES.network)
    expect(authErrorMessage(new TypeError('Failed to fetch'))).toBe(AUTH_MESSAGES.network)
    expect(authErrorMessage(new TypeError('Load failed'))).toBe(AUTH_MESSAGES.network)
  })

  it('Supabase down behind its gateway: the unavailable message', () => {
    expect(authErrorMessage(new AuthRetryableFetchError('Bad Gateway', 502))).toBe(AUTH_MESSAGES.unavailable)
  })

  it('empty field caught by the client: the wrong-pair message', () => {
    const error = new AuthInvalidCredentialsError('You must provide either an email or phone number and a password')
    expect(authErrorMessage(error)).toBe(AUTH_MESSAGES.invalidCredentials)
  })

  it('no code: falls back on the status', () => {
    expect(authErrorMessage(new AuthApiError('Too many', 429, undefined))).toBe(AUTH_MESSAGES.rateLimited)
    expect(authErrorMessage(new AuthApiError('Boom', 503, undefined))).toBe(AUTH_MESSAGES.unavailable)
  })

  it('no code nor status: the English text of older servers is recognised', () => {
    expect(authErrorMessage({ message: 'Invalid login credentials' })).toBe(AUTH_MESSAGES.invalidCredentials)
    expect(authErrorMessage({ message: 'Email not confirmed' })).toBe(AUTH_MESSAGES.emailNotConfirmed)
  })

  it('unknown error: the generic message, never the English text', () => {
    const cases: unknown[] = [
      new AuthApiError('Some brand new failure', 400, 'some_new_code'),
      { message: 'Something odd happened' },
      'plain text',
      new Error('Boom'),
      null,
      undefined,
      42,
    ]
    for (const error of cases) {
      expect(authErrorMessage(error)).toBe(AUTH_MESSAGES.generic)
    }
  })

  it('every message is French, without technical detail', () => {
    for (const message of Object.values(AUTH_MESSAGES)) {
      expect(message).toMatch(/\.$/)
      expect(message).not.toMatch(/\b(supabase|error|invalid|credentials|status|code|http)\b/i)
    }
  })

  it('isKnownAuthError separates known cases from the generic answer', () => {
    expect(isKnownAuthError(new AuthApiError('x', 400, 'invalid_credentials'))).toBe(true)
    expect(isKnownAuthError(new Error('Boom'))).toBe(false)
  })
})

describe('authErrorForLog', () => {
  it('keeps the original error: code, status, kind and text', () => {
    const line = authErrorForLog(new AuthApiError('Invalid login credentials', 400, 'invalid_credentials'))
    expect(line).toBe('code=invalid_credentials status=400 name=AuthApiError message="Invalid login credentials"')
  })

  it('takes every email address out of the text', () => {
    const line = authErrorForLog({ message: 'User jane.doe+leon@example.com is banned (jane@ex.org)' })
    expect(line).not.toContain('@')
    expect(line).toContain('[adresse]')
  })

  it('cuts very long texts', () => {
    const line = authErrorForLog({ message: 'x'.repeat(1000) })
    expect(line.length).toBeLessThan(250)
  })

  it('can leave the text out, for routes that handle a token or a password', () => {
    const line = authErrorForLog(new AuthApiError('refused secret-token', 422, 'weak_password'), { withText: false })
    expect(line).toBe('code=weak_password status=422 name=AuthApiError')
  })

  it('says "unknown" when there is nothing to say', () => {
    expect(authErrorForLog(null)).toBe('unknown')
  })
})
