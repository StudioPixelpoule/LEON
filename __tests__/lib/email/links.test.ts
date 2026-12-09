/**
 * Links, tokens and test destinations of LEON's emails.
 */

import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'
import {
  isLeonLink,
  isTmdbImage,
  isUnsubscribeToken,
  listUnsubscribeHeaders,
  oneClickUnsubscribeUrl,
  unsubscribePageUrl,
} from '@/lib/email/links'
import { isMailTesterAddress, parseTestDestination } from '@/lib/email/test-destination'
import { inertUnsubscribeToken } from '@/lib/email/test-email'
import { DEFAULT_EMAIL_FROM, readEmailConfig } from '@/lib/email/config'

// test-email.ts reads the catalogue: never reached here
vi.mock('@/lib/supabase', () => ({ createSupabaseAdmin: () => { throw new Error('not in these tests') } }))

const TOKEN = '0123456789abcdef'.repeat(4)

describe('allowed links and pictures', () => {
  it.each([
    ['https://leon.direct', true],
    ['https://leon.direct/films', true],
    ['http://leon.direct/films', false],
    ['https://leon.direct.example.com/films', false],
    ['https://evil.example/leon.direct', false],
    ['https://user@leon.direct/films', false],
    ['https://leon.direct:8443/films', false],
    ['javascript:alert(1)', false],
    ['not a url', false],
  ])('isLeonLink(%s) is %s', (url, expected) => {
    expect(isLeonLink(url)).toBe(expected)
  })

  it.each([
    ['https://image.tmdb.org/t/p/w342/a.jpg', true],
    ['http://image.tmdb.org/t/p/w342/a.jpg', false],
    ['https://image.tmdb.org.evil.example/a.jpg', false],
    ['https://leon.direct/poster.jpg', false],
  ])('isTmdbImage(%s) is %s', (url, expected) => {
    expect(isTmdbImage(url)).toBe(expected)
  })
})

describe('unsubscribe tokens and addresses', () => {
  it('accepts 64 lowercase hexadecimal characters only', () => {
    expect(isUnsubscribeToken(TOKEN)).toBe(true)
    expect(isUnsubscribeToken(TOKEN.toUpperCase())).toBe(false)
    expect(isUnsubscribeToken(TOKEN.slice(1))).toBe(false)
    expect(isUnsubscribeToken(`${TOKEN}0`)).toBe(false)
    expect(isUnsubscribeToken(`${TOKEN.slice(1)}'`)).toBe(false)
    expect(isUnsubscribeToken(undefined)).toBe(false)
    expect(isUnsubscribeToken(42)).toBe(false)
  })

  it('draws inert tokens that look like real ones and never repeat', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => inertUnsubscribeToken()))
    expect(tokens.size).toBe(50)
    for (const token of tokens) expect(isUnsubscribeToken(token)).toBe(true)
  })

  it('builds the page link, the one-click address and its headers on leon.direct', () => {
    expect(unsubscribePageUrl(TOKEN)).toBe(`https://leon.direct/desabonnement?jeton=${TOKEN}`)
    expect(oneClickUnsubscribeUrl(TOKEN)).toBe(`https://leon.direct/api/email/unsubscribe?jeton=${TOKEN}`)
    expect(listUnsubscribeHeaders(TOKEN)).toEqual({
      'List-Unsubscribe': `<https://leon.direct/api/email/unsubscribe?jeton=${TOKEN}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    })
  })
})

describe('test destinations', () => {
  it.each([
    ['test-abc123@srv1.mail-tester.com', true],
    ['  Test-ABC123@SRV1.mail-tester.com ', true],
    ['test-ab@srv1.mail-tester.com', false],
    ['test-abc123@srv2.mail-tester.com', false],
    ['test-abc123@srv1.mail-tester.com.evil.example', false],
    ['test-abc123@srv1.mail-tester.com, autre@example.test', false],
    ['test-abc_123@srv1.mail-tester.com', false],
    ['autre@example.test', false],
    ['abc123@srv1.mail-tester.com', false],
  ])('isMailTesterAddress(%s) is %s', (address, expected) => {
    expect(isMailTesterAddress(address)).toBe(expected)
  })

  it('reads only "self" or one mail-tester.com address', () => {
    expect(parseTestDestination({ destination: 'self' })).toEqual({ kind: 'self' })
    // An address sent along with "self" is ignored: the session decides
    expect(parseTestDestination({ destination: 'self', address: 'autre@example.test' })).toEqual({ kind: 'self' })
    expect(parseTestDestination({ destination: 'mail-tester', address: ' TEST-abc123@srv1.mail-tester.com' }))
      .toEqual({ kind: 'mail-tester', address: 'test-abc123@srv1.mail-tester.com' })
    expect(parseTestDestination({ destination: 'mail-tester', address: 'autre@example.test' })).toBeNull()
    expect(parseTestDestination({ destination: 'other', address: 'autre@example.test' })).toBeNull()
    expect(parseTestDestination({ to: 'autre@example.test' })).toBeNull()
    expect(parseTestDestination(null)).toBeNull()
  })
})

describe('email settings', () => {
  it('has no configuration without a key, and the default sender otherwise', () => {
    const previous = { ...process.env }
    try {
      delete process.env.RESEND_API_KEY
      expect(readEmailConfig()).toBeNull()

      process.env.RESEND_API_KEY = '  re_key  '
      delete process.env.EMAIL_FROM
      delete process.env.EMAIL_REPLY_TO
      expect(readEmailConfig()).toEqual({ apiKey: 're_key', from: DEFAULT_EMAIL_FROM, replyTo: null, replyToIgnored: false })
      expect(DEFAULT_EMAIL_FROM).toBe('LEON <ne-pas-repondre@leon.direct>')
    } finally {
      process.env = previous
    }
  })
})

describe('migration of the preferences table', () => {
  const sql = readFileSync(path.resolve(__dirname, '../../../supabase/migrations/20261209_email_preferences.sql'), 'utf8')
  const statements = sql.replace(/--.*$/gm, '')

  it('keeps every row to its owner and the token out of reach', () => {
    expect(statements).toMatch(/enable row level security/i)
    expect(statements).toMatch(/revoke all on table public\.email_preferences from anon, authenticated/i)
    expect(statements).toMatch(/grant update \(weekly_digest\) on table public\.email_preferences to authenticated/i)
    expect(statements).not.toMatch(/to anon/i)
    expect(statements.match(/\(select auth\.uid\(\)\) = user_id/g)?.length).toBeGreaterThanOrEqual(4)
  })

  it('draws a random, unique token of 64 hexadecimal characters', () => {
    expect(statements).toMatch(/unsubscribe_token text not null unique/i)
    expect(statements).toMatch(/encode\(extensions\.gen_random_bytes\(32\), 'hex'\)/)
    expect(statements).toMatch(/check \(unsubscribe_token ~ '\^\[0-9a-f\]\{64\}\$'\)/)
  })

  it('subscribes by default and adds no function callable by anyone', () => {
    expect(statements).toMatch(/weekly_digest boolean not null default true/i)
    expect(statements).not.toMatch(/create (or replace )?function/i)
    expect(statements).not.toMatch(/security definer/i)
  })
})
