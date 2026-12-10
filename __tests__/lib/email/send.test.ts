/**
 * Sending through Resend. fetch is simulated: no email leaves from here.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MAX_HTML_BYTES, resetEmailSendState, sendEmail, type OutgoingEmail } from '@/lib/email/send'

const ADDRESS = 'personne@example.test'
const ACCOUNT = '11111111-1111-4111-8111-111111111111'
const KEY = 're_test_key_never_real'

function email(overrides: Partial<OutgoingEmail> = {}): OutgoingEmail {
  return {
    to: ADDRESS,
    subject: 'Les nouveautés de la semaine',
    html: '<p>Bonjour</p>',
    text: 'Bonjour',
    kind: 'test',
    accountId: ACCOUNT,
    ...overrides,
  }
}

function resendAnswer(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const fetchMock = vi.fn()
let logs: string[]

beforeEach(() => {
  resetEmailSendState()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('RESEND_API_KEY', KEY)
  vi.stubEnv('EMAIL_FROM', '')
  vi.stubEnv('EMAIL_REPLY_TO', '')
  logs = []
  const record = (...args: unknown[]) => { logs.push(args.map(String).join(' ')) }
  vi.spyOn(console, 'log').mockImplementation(record)
  vi.spyOn(console, 'warn').mockImplementation(record)
  vi.spyOn(console, 'error').mockImplementation(record)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function sentPayload(call = 0): Record<string, unknown> {
  return JSON.parse(fetchMock.mock.calls[call][1].body as string)
}

function sentHeaders(call = 0): Record<string, string> {
  return fetchMock.mock.calls[call][1].headers as Record<string, string>
}

describe('without a Resend key', () => {
  it('sends nothing, answers not_configured and warns once', async () => {
    vi.stubEnv('RESEND_API_KEY', '')

    expect(await sendEmail(email())).toEqual({ status: 'not_configured' })
    expect(await sendEmail(email())).toEqual({ status: 'not_configured' })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(logs.filter((line) => line.includes('RESEND_API_KEY'))).toHaveLength(1)
  })
})

describe('a send', () => {
  it('posts one recipient, the default sender, both versions and the tag', async () => {
    fetchMock.mockResolvedValue(resendAnswer(200, { id: 'resend-id-1' }))

    expect(await sendEmail(email())).toEqual({ status: 'sent', id: 'resend-id-1' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.resend.com/emails')
    expect(sentHeaders().Authorization).toBe(`Bearer ${KEY}`)
    expect(sentPayload()).toEqual({
      from: 'LEON <ne-pas-repondre@leon.direct>',
      to: [ADDRESS],
      subject: 'Les nouveautés de la semaine',
      html: '<p>Bonjour</p>',
      text: 'Bonjour',
      tags: [{ name: 'kind', value: 'test' }],
    })
  })

  it('never asks for cc, bcc or tracking', async () => {
    fetchMock.mockResolvedValue(resendAnswer(200, { id: 'x' }))
    await sendEmail(email())

    const keys = Object.keys(sentPayload())
    expect(keys).not.toContain('cc')
    expect(keys).not.toContain('bcc')
    expect(keys.some((key) => /track/i.test(key))).toBe(false)
  })

  it('takes EMAIL_FROM, EMAIL_REPLY_TO, extra headers and an idempotency key', async () => {
    vi.stubEnv('EMAIL_FROM', 'LEON <autre@leon.direct>')
    vi.stubEnv('EMAIL_REPLY_TO', 'lionel@example.test')
    fetchMock.mockResolvedValue(resendAnswer(200, { id: 'x' }))

    await sendEmail(email({
      headers: { 'List-Unsubscribe': '<https://leon.direct/api/email/unsubscribe?jeton=abc>' },
      idempotencyKey: 'digest-2026-12-11-account',
    }))

    expect(sentPayload()).toMatchObject({
      from: 'LEON <autre@leon.direct>',
      reply_to: 'lionel@example.test',
      headers: { 'List-Unsubscribe': '<https://leon.direct/api/email/unsubscribe?jeton=abc>' },
    })
    expect(sentHeaders()['Idempotency-Key']).toBe('digest-2026-12-11-account')
  })

  it('leaves out a malformed EMAIL_REPLY_TO, with one warning', async () => {
    vi.stubEnv('EMAIL_REPLY_TO', 'a@example.test, b@example.test')
    fetchMock.mockResolvedValue(resendAnswer(200, { id: 'x' }))

    await sendEmail(email())
    await sendEmail(email())

    expect(sentPayload()).not.toHaveProperty('reply_to')
    expect(logs.filter((line) => line.includes('EMAIL_REPLY_TO'))).toHaveLength(1)
  })

  it('logs the account, never the address', async () => {
    fetchMock.mockResolvedValue(resendAnswer(200, { id: 'resend-id-2' }))
    await sendEmail(email())

    expect(logs.join('\n')).toContain(`account=${ACCOUNT}`)
    expect(logs.join('\n')).not.toContain(ADDRESS)
  })
})

describe('what LEON refuses before calling Resend', () => {
  it.each([
    ['several recipients', email({ to: 'a@example.test, b@example.test' })],
    ['no recipient', email({ to: '' })],
    ['a subject on two lines', email({ subject: 'Bonjour\r\nBcc: x@example.test' })],
    ['no plain-text version', email({ text: ' ' })],
    ['a header with a line break', email({ headers: { 'X-Test': 'a\r\nBcc: x@example.test' } })],
    ['HTML over 100 KB', email({ html: 'x'.repeat(MAX_HTML_BYTES + 1) })],
  ])('%s', async (_label, outgoing) => {
    expect(await sendEmail(outgoing)).toEqual({ status: 'refused', reason: 'invalid' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('refusals from Resend, without a new attempt', () => {
  it.each([
    [429, 'rate_limit_exceeded', 'rate_limited'],
    [401, 'validation_error', 'unauthorized'],
    [403, 'validation_error', 'unauthorized'],
    [403, 'email_above_quota', 'quota_exceeded'],
    [422, 'missing_required_field', 'invalid'],
    [500, 'application_error', 'unavailable'],
    [503, 'service_unavailable', 'unavailable'],
  ])('HTTP %i %s → %s', async (status, name, reason) => {
    fetchMock.mockResolvedValue(resendAnswer(status, { statusCode: status, name, message: `refused for ${ADDRESS}` }))

    expect(await sendEmail(email())).toEqual({ status: 'refused', reason })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    // Resend's message can repeat the recipient: it is not logged
    expect(logs.join('\n')).not.toContain(ADDRESS)
    expect(logs.join('\n')).toContain(name)
  })

  it('stops calling Resend until midnight UTC once the daily quota is used up', async () => {
    const friday = Date.UTC(2026, 11, 11, 22, 0, 0)
    fetchMock.mockResolvedValue(resendAnswer(429, { statusCode: 429, name: 'daily_quota_exceeded' }))

    expect(await sendEmail(email(), friday)).toEqual({ status: 'refused', reason: 'quota_exceeded' })
    expect(await sendEmail(email(), friday + 60_000)).toEqual({ status: 'refused', reason: 'quota_exceeded' })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fetchMock.mockResolvedValue(resendAnswer(200, { id: 'next-day' }))
    expect(await sendEmail(email(), Date.UTC(2026, 11, 12, 0, 0, 1))).toEqual({ status: 'sent', id: 'next-day' })
  })

  it('stops calling Resend until next month once the monthly quota is used up', async () => {
    const now = Date.UTC(2026, 11, 11, 22, 0, 0)
    fetchMock.mockResolvedValue(resendAnswer(429, { statusCode: 429, name: 'monthly_quota_exceeded' }))

    await sendEmail(email(), now)
    expect(await sendEmail(email(), Date.UTC(2026, 11, 31, 23, 0, 0))).toEqual({ status: 'refused', reason: 'quota_exceeded' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a network failure is "unavailable", without a second try', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'))

    expect(await sendEmail(email())).toEqual({ status: 'refused', reason: 'unavailable' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a timeout is "unavailable"', async () => {
    fetchMock.mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError'))

    expect(await sendEmail(email())).toEqual({ status: 'refused', reason: 'unavailable' })
    expect(logs.join('\n')).toContain('timeout')
  })
})
