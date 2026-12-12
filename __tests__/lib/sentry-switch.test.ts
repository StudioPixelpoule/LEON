/**
 * Only LEON in production sends its errors to Sentry: on only with
 * NEXT_PUBLIC_LEON_SENTRY=on, which only the Docker image sets at build.
 * Everywhere else (GitHub's test build, `next dev`, a computer) Sentry is off
 * and gets no DSN, even when the .env holds one.
 *
 * The three Sentry set-ups (browser, server, middleware) are loaded with a
 * simulated SDK: nothing is sent anywhere.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  SENTRY_ACTIVE_MESSAGE,
  SENTRY_INACTIVE_MESSAGE,
  SENTRY_NO_DSN_MESSAGE,
  sentryBootMessage,
  sentrySending,
  sentrySwitchOn,
} from '@/lib/sentry-switch'
import { scrubSentryPayload } from '@/lib/sentry-scrub'

const sdk = vi.hoisted(() => ({ inits: [] as Array<Record<string, unknown>> }))

// Only init: a set-up calling any other part of the SDK (an integration such as
// browserTracingIntegration or replayIntegration) fails to load
vi.mock('@sentry/nextjs', () => ({
  init: (options: Record<string, unknown>) => { sdk.inits.push(options) },
}))

const DSN = 'https://public@o0.ingest.example.invalid/1'

describe('the Sentry switch', () => {
  it('is off by default', () => {
    expect(sentrySwitchOn(undefined)).toBe(false)
  })

  it('is on only with NEXT_PUBLIC_LEON_SENTRY exactly « on »', () => {
    expect(sentrySwitchOn('on')).toBe(true)
    for (const value of ['', 'off', 'ON', 'true', '1', 'yes', ' on', 'on ']) {
      expect(sentrySwitchOn(value)).toBe(false)
    }
  })

  it('sends only with the switch « on » and a DSN', () => {
    expect(sentrySending('on', DSN)).toEqual({ enabled: true, dsn: DSN })
    expect(sentrySending('on', undefined)).toEqual({ enabled: false, dsn: undefined })
    expect(sentrySending('on', '  ')).toEqual({ enabled: false, dsn: undefined })
  })

  it('drops the DSN without the switch, even when the .env holds one', () => {
    for (const value of [undefined, '', 'off', 'true']) {
      expect(sentrySending(value, DSN)).toEqual({ enabled: false, dsn: undefined })
    }
  })

  it('says at start-up whether this server sends, in words the end-to-end workflow looks for', () => {
    expect(sentryBootMessage(undefined, DSN)).toBe(SENTRY_INACTIVE_MESSAGE)
    expect(sentryBootMessage('on', DSN)).toBe(SENTRY_ACTIVE_MESSAGE)
    expect(sentryBootMessage('on', undefined)).toBe(SENTRY_NO_DSN_MESSAGE)
    // scripts/check-no-background-jobs.sh greps these exact phrases
    expect(SENTRY_INACTIVE_MESSAGE).toContain('Sentry error reporting inactive')
    expect(SENTRY_ACTIVE_MESSAGE).toContain('Sentry error reporting active')
    expect(SENTRY_INACTIVE_MESSAGE).not.toContain('Sentry error reporting active')
    expect(SENTRY_NO_DSN_MESSAGE).not.toContain('Sentry error reporting active')
  })
})

const SETUPS = [
  ['browser', '@/instrumentation-client'],
  ['server', '@/sentry.server.config'],
  ['middleware', '@/sentry.edge.config'],
] as const

describe.each(SETUPS)('the Sentry set-up of the %s', (name, modulePath) => {
  let logs: string[]

  beforeEach(() => {
    vi.resetModules()
    sdk.inits.length = 0
    logs = []
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { logs.push(args.map(String).join(' ')) })
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', DSN)
    // `next build` sets NODE_ENV to production: it no longer decides anything
    vi.stubEnv('NODE_ENV', 'production')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  async function loadSetup(): Promise<Record<string, unknown>> {
    await import(modulePath)
    expect(sdk.inits).toHaveLength(1)
    return sdk.inits[0]
  }

  it('sends nothing without the switch, even with a DSN and NODE_ENV=production', async () => {
    vi.stubEnv('NEXT_PUBLIC_LEON_SENTRY', undefined)
    const options = await loadSetup()
    expect(options.enabled).toBe(false)
    expect(options.dsn).toBeUndefined()
  })

  it('sends nothing with any value of the switch other than « on »', async () => {
    vi.stubEnv('NEXT_PUBLIC_LEON_SENTRY', 'true')
    const options = await loadSetup()
    expect(options.enabled).toBe(false)
    expect(options.dsn).toBeUndefined()
  })

  it('sends with the switch « on », still through the token scrubbing', async () => {
    vi.stubEnv('NEXT_PUBLIC_LEON_SENTRY', 'on')
    const options = await loadSetup()
    expect(options.enabled).toBe(true)
    expect(options.dsn).toBe(DSN)

    const scrub = options.beforeSend as (event: unknown) => unknown
    const event = { request: { url: 'https://leon.direct/choisir-mot-de-passe?token_hash=abcdef123456&type=invite' } }
    expect(scrub(event)).toEqual(scrubSentryPayload({
      request: { url: 'https://leon.direct/choisir-mot-de-passe?token_hash=abcdef123456&type=invite' },
    }))
    expect(JSON.stringify(event)).not.toContain('abcdef123456')
    expect(options.beforeSendTransaction).toBeTypeOf('function')
    expect(options.beforeBreadcrumb).toBeTypeOf('function')
  })

  it('sends errors only: no performance measures, no session replay', async () => {
    vi.stubEnv('NEXT_PUBLIC_LEON_SENTRY', 'on')
    const options = await loadSetup()
    expect(options.enabled).toBe(true)
    // Without a rate or a sampler, the SDK sends no performance measures
    expect(options.tracesSampleRate ?? 0).toBe(0)
    expect(options.tracesSampler).toBeUndefined()
    // No session recording, not even on error
    expect(options.replaysSessionSampleRate ?? 0).toBe(0)
    expect(options.replaysOnErrorSampleRate ?? 0).toBe(0)
    // No integration added by LEON (tracing or replay)
    expect(options.integrations).toBeUndefined()
  })

  if (name === 'server') {
    it('writes one start-up line saying whether it sends', async () => {
      vi.stubEnv('NEXT_PUBLIC_LEON_SENTRY', undefined)
      await loadSetup()
      expect(logs).toEqual([SENTRY_INACTIVE_MESSAGE])

      vi.resetModules()
      sdk.inits.length = 0
      logs.length = 0
      vi.stubEnv('NEXT_PUBLIC_LEON_SENTRY', 'on')
      await loadSetup()
      expect(logs).toEqual([SENTRY_ACTIVE_MESSAGE])
    })
  }
})
