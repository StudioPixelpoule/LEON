/**
 * Server-side enrichment scan: the watcher starts the series scan directly
 * (no HTTP call to the admin-only route), never twice at once, and a failure
 * is logged without breaking the caller.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'

const scanner = vi.hoisted(() => ({
  calls: 0,
  finish: [] as Array<(error?: Error) => void>,
}))

vi.mock('@/lib/scan/series-scanner', () => ({
  runScan: () => {
    scanner.calls++
    return new Promise<void>((resolve, reject) => {
      scanner.finish.push(error => (error ? reject(error) : resolve()))
    })
  },
}))

const db = vi.hoisted(() => ({ seriesWithoutPoster: [] as Array<{ id: string; title: string }> }))

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        is: async () => ({ data: db.seriesWithoutPoster, error: null }),
      }),
    }),
  }),
}))

import { triggerEnrichmentScan, checkSeriesNeedingEnrichment } from '@/lib/watcher/db-consistency'
import { startBackgroundScan, beginScan } from '@/lib/scan/scan-runner'
import { getScanState, completeScan } from '@/lib/scan/scan-state'

/** Let pending promise callbacks run */
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('enrichment scan trigger', () => {
  const fetchSpy = vi.fn()

  beforeEach(() => {
    completeScan()
    scanner.calls = 0
    scanner.finish = []
    db.seriesWithoutPoster = []
    vi.stubGlobal('fetch', fetchSpy)
    fetchSpy.mockReset()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('starts the series scan by a direct call, without any HTTP request', async () => {
    await triggerEnrichmentScan()

    expect(scanner.calls).toBe(1)
    expect(getScanState().isRunning).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('does not start a second scan while one is running', async () => {
    await triggerEnrichmentScan()
    await triggerEnrichmentScan()
    expect(startBackgroundScan()).toBe(false)

    expect(scanner.calls).toBe(1)
  })

  it('shares the guard with the admin route: a running scan blocks the trigger', async () => {
    expect(beginScan()).toBe(true)

    await triggerEnrichmentScan()

    expect(scanner.calls).toBe(0)
  })

  it('can start again once the previous scan has finished', async () => {
    await triggerEnrichmentScan()
    completeScan()
    scanner.finish[0]()
    await flush()

    await triggerEnrichmentScan()

    expect(scanner.calls).toBe(2)
  })

  it('logs a scan failure, records it, and does not let it escape', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)

    try {
      await expect(triggerEnrichmentScan()).resolves.toBeUndefined()
      scanner.finish[0](new Error('TMDB down'))
      await flush()

      expect(errorSpy).toHaveBeenCalledWith('[SCAN] Erreur scan background:', expect.any(Error))
      expect(getScanState()).toMatchObject({ isRunning: false, error: 'TMDB down' })
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  it('logs and swallows an error raised while starting the scan', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const scanState = await import('@/lib/scan/scan-state')
    vi.spyOn(scanState, 'getScanState').mockImplementation(() => {
      throw new Error('state unavailable')
    })

    await expect(triggerEnrichmentScan()).resolves.toBeUndefined()

    expect(errorSpy).toHaveBeenCalledWith('[WATCHER] Enrichment scan could not be started:', 'state unavailable')
    expect(scanner.calls).toBe(0)
  })

  it('startup check starts the scan only when some series have no poster', async () => {
    await checkSeriesNeedingEnrichment()
    expect(scanner.calls).toBe(0)

    db.seriesWithoutPoster = [{ id: 's1', title: 'Sans affiche' }]
    await checkSeriesNeedingEnrichment()
    expect(scanner.calls).toBe(1)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('no internal HTTP calls left', () => {
  const root = path.resolve(__dirname, '../..')

  it.each(['lib/watcher/db-consistency.ts', 'app/api/import/route.ts'])('%s has no fetch to localhost', file => {
    const source = readFileSync(path.join(root, file), 'utf8')
    expect(source).not.toMatch(/localhost/)
    expect(source).not.toMatch(/fetch\(/)
  })
})
