/**
 * The guard of the actions only LEON on the NAS may run (lib/nas-only.ts,
 * lib/api-nas-only.ts): allowed only where LEON_BACKGROUND_JOBS is exactly
 * « on », refused everywhere else with 503 and the French message.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  NAS_ONLY_CODE,
  NAS_ONLY_MESSAGE,
  NasOnlyError,
  nasActionsAllowed,
  nasOnlyMessage,
} from '@/lib/nas-only'
import { nasOnlyRefusal } from '@/lib/api-nas-only'
import { backgroundJobsEnabled } from '@/lib/background-jobs'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('nasActionsAllowed', () => {
  it('allows the actions where the switch is « on »', () => {
    expect(nasActionsAllowed({ LEON_BACKGROUND_JOBS: 'on' })).toBe(true)
  })

  it.each([
    ['absent', {}],
    ['empty', { LEON_BACKGROUND_JOBS: '' }],
    ['off', { LEON_BACKGROUND_JOBS: 'off' }],
    ['ON', { LEON_BACKGROUND_JOBS: 'ON' }],
    ['true', { LEON_BACKGROUND_JOBS: 'true' }],
    ['1', { LEON_BACKGROUND_JOBS: '1' }],
  ])('refuses them when the switch is %s', (_label, env) => {
    expect(nasActionsAllowed(env)).toBe(false)
  })

  it('reads the same switch as the background work', () => {
    for (const value of [undefined, '', 'off', 'on', 'ON']) {
      const env = { LEON_BACKGROUND_JOBS: value }
      expect(nasActionsAllowed(env)).toBe(backgroundJobsEnabled(env))
    }
  })
})

describe('nasOnlyRefusal', () => {
  it('answers nothing on the NAS: the route goes on', () => {
    expect(nasOnlyRefusal('POST /api/test', { LEON_BACKGROUND_JOBS: 'on' })).toBeNull()
  })

  it.each([
    ['absent', {}],
    ['off', { LEON_BACKGROUND_JOBS: 'off' }],
  ])('answers 503 with the message when the switch is %s', async (_label, env) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const response = nasOnlyRefusal('POST /api/test', env)
    expect(response).not.toBeNull()
    expect(response?.status).toBe(503)
    expect(await response?.json()).toEqual({
      success: false,
      error: 'Cette action ne fonctionne que sur le LEON du NAS.',
      code: 'nas-only',
    })
    expect(warn).toHaveBeenCalledWith('[API] Refused outside the NAS: POST /api/test')
  })

  it('reads process.env by default', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
    expect(nasOnlyRefusal('POST /api/test')).toBeNull()
    vi.stubEnv('LEON_BACKGROUND_JOBS', '')
    expect(nasOnlyRefusal('POST /api/test')?.status).toBe(503)
    vi.unstubAllEnvs()
  })
})

describe('nasOnlyMessage, read by the screens', () => {
  it('gives the message of the refusal', () => {
    expect(nasOnlyMessage({ success: false, error: NAS_ONLY_MESSAGE, code: NAS_ONLY_CODE })).toBe(NAS_ONLY_MESSAGE)
  })

  it('falls back on the known message when the refusal carries none', () => {
    expect(nasOnlyMessage({ code: NAS_ONLY_CODE })).toBe(NAS_ONLY_MESSAGE)
  })

  it.each([
    ['another error', { success: false, error: 'Autre chose' }],
    ['another code', { error: 'x', code: 'busy' }],
    ['a success', { success: true }],
    ['null', null],
    ['a text', 'nas-only'],
  ])('ignores %s', (_label, body) => {
    expect(nasOnlyMessage(body)).toBeNull()
  })

  it('NasOnlyError carries the message', () => {
    const error = new NasOnlyError()
    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe(NAS_ONLY_MESSAGE)
  })
})
