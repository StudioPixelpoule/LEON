/**
 * The watcher's ghost series cleanup keeps the outcome of the guards for the
 * Tableau de bord, and never throws (PROTECTION-SÉRIES).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const cleanup = vi.hoisted(() => ({
  run: vi.fn(),
}))

vi.mock('@/lib/watcher/ghost-series-cleanup', () => ({
  runGhostSeriesCleanup: cleanup.run,
  supabaseGhostCleanupStore: async () => ({}),
  nasDisk: {},
}))

vi.mock('@/lib/cache-invalidation', () => ({ invalidateMediaCaches: vi.fn() }))

import { cleanupDuplicateSeries } from '@/lib/watcher/db-consistency'
import { getSeriesSafetyReport } from '@/lib/series-safety'
import { invalidateMediaCaches } from '@/lib/cache-invalidation'

const empty = { ignored: [], removedSeries: 0, movedEpisodes: 0, deletedDuplicates: 0 }

describe('cleanupDuplicateSeries', () => {
  beforeEach(() => {
    globalThis.__leonSeriesSafetyReport = null
    cleanup.run.mockReset()
    vi.mocked(invalidateMediaCaches).mockReset()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps a refusal for the Tableau de bord, and refreshes no cache', async () => {
    const refusal = { reason: 'folder', message: 'Le dossier des séries est vide.' }
    cleanup.run.mockResolvedValue({ ...empty, status: 'refused', refusal })
    await cleanupDuplicateSeries()
    expect(getSeriesSafetyReport()?.refusal).toEqual(refusal)
    expect(invalidateMediaCaches).not.toHaveBeenCalled()
  })

  it('clears an old refusal once the cleanup runs normally, and refreshes the caches after a change', async () => {
    globalThis.__leonSeriesSafetyReport = {
      checkedAt: '2026-12-09T10:00:00Z',
      refusal: { reason: 'folder', message: 'old' },
      ignored: [],
    }
    cleanup.run.mockResolvedValue({ ...empty, status: 'done', refusal: null, removedSeries: 1 })
    await cleanupDuplicateSeries()
    expect(getSeriesSafetyReport()).toBeNull()
    expect(invalidateMediaCaches).toHaveBeenCalledTimes(1)
  })

  it('never throws', async () => {
    cleanup.run.mockRejectedValue(new Error('database down'))
    await expect(cleanupDuplicateSeries()).resolves.toBeUndefined()
  })
})
