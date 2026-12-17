/**
 * Admin dashboard figures (ADMIN-2): test accounts left out, the 5-minute
 * window for playbacks, the 90 % volume threshold and the "À suivre" list.
 */

import { describe, it, expect } from 'vitest'
import {
  ACTIVE_PLAYBACK_WINDOW_MS,
  computeOverview,
  computeVolume,
  countAccounts,
  countActiveViewers,
  isTestAccount,
  titleFromFilename,
  type OverviewSources,
} from '@/lib/admin-overview'

const NOW = Date.parse('2026-12-06T14:00:00Z')
const TIB = 1024 ** 4

function ago(ms: number): string {
  return new Date(NOW - ms).toISOString()
}

function sources(overrides: Partial<OverviewSources> = {}): OverviewSources {
  return {
    catalog: { films: 522, series: 42, episodes: 2181, pendingConversion: 0 },
    accounts: [
      { id: 'lionel', email: 'lionel@example.test' },
      { id: 'marie', email: 'marie@example.test' },
      { id: 'e2e-admin', email: 'e2e-admin@example.test' },
      { id: 'e2e-user', email: 'E2E-user@example.test' },
    ],
    recentPositions: [],
    volume: { totalBytes: 7.3 * TIB, freeBytes: 1.6 * TIB, availableBytes: 1.2 * TIB },
    transcode: { activeCount: 0, pendingCount: 0, failedCount: 0, current: null },
    pendingRequests: [],
    seriesSafety: null,
    build: { version: 'a1b2c3d4e5f6', startedAt: '2026-12-06T13:40:00Z' },
    ...overrides,
  }
}

describe('test accounts', () => {
  it('recognises the e2e- prefix, whatever the case', () => {
    expect(isTestAccount('e2e-admin@example.test')).toBe(true)
    expect(isTestAccount('E2E-User@example.test')).toBe(true)
    expect(isTestAccount('lionel@example.test')).toBe(false)
    expect(isTestAccount('not-e2e-@example.test')).toBe(false)
    expect(isTestAccount(null)).toBe(false)
  })

  it('leaves them out of the people with an account', () => {
    expect(countAccounts(sources().accounts!)).toBe(2)
    expect(computeOverview(sources(), NOW).watching?.accounts).toBe(2)
  })

  it('leaves their playbacks out', () => {
    const overview = computeOverview(sources({
      recentPositions: [
        { userId: 'e2e-admin', updatedAt: ago(10_000) },
        { userId: 'e2e-user', updatedAt: ago(20_000) },
        { userId: 'marie', updatedAt: ago(30_000) },
      ],
    }), NOW)
    expect(overview.watching?.activeViewers).toBe(1)
  })

  it('leaves their film requests out', () => {
    const overview = computeOverview(sources({
      pendingRequests: [{ userId: 'e2e-user' }, { userId: 'marie' }],
    }), NOW)
    expect(overview.followUps).toContainEqual({ kind: 'pending-requests', tone: 'signal', count: 1 })
  })
})

describe('playbacks now', () => {
  const none = new Set<string>()

  it('counts a position moved less than 5 minutes ago', () => {
    expect(countActiveViewers([{ userId: 'marie', updatedAt: ago(ACTIVE_PLAYBACK_WINDOW_MS - 1) }], none, NOW)).toBe(1)
  })

  it('does not count a position moved 5 minutes ago or more', () => {
    expect(countActiveViewers([
      { userId: 'marie', updatedAt: ago(ACTIVE_PLAYBACK_WINDOW_MS) },
      { userId: 'lionel', updatedAt: ago(ACTIVE_PLAYBACK_WINDOW_MS + 60_000) },
    ], none, NOW)).toBe(0)
  })

  it('counts people, not playbacks', () => {
    expect(countActiveViewers([
      { userId: 'marie', updatedAt: ago(10_000) },
      { userId: 'marie', updatedAt: ago(20_000) },
      { userId: 'lionel', updatedAt: ago(30_000) },
    ], none, NOW)).toBe(2)
  })

  it('ignores positions without an account and dates it cannot read', () => {
    expect(countActiveViewers([
      { userId: null, updatedAt: ago(10_000) },
      { userId: 'marie', updatedAt: 'not a date' },
    ], none, NOW)).toBe(0)
  })

  it('gives no figure when the accounts or the positions could not be read', () => {
    expect(computeOverview(sources({ accounts: null }), NOW).watching).toBeNull()
    expect(computeOverview(sources({ recentPositions: null }), NOW).watching).toBeNull()
  })
})

describe('space on the NAS', () => {
  it('computes the used share as df does (reserved blocks left out)', () => {
    const volume = computeVolume({ totalBytes: 100, freeBytes: 20, availableBytes: 15 })
    expect(volume).toEqual({ totalBytes: 100, usedBytes: 80, availableBytes: 15, usedRatio: 80 / 95 })
  })

  it('refuses an impossible reading', () => {
    expect(computeVolume({ totalBytes: 0, freeBytes: 0, availableBytes: 0 })).toBeNull()
    expect(computeVolume({ totalBytes: 10, freeBytes: 20, availableBytes: 5 })).toBeNull()
  })

  it('asks for attention from 90 % used, not below', () => {
    const at = (usedRatio: number) => computeOverview(sources({
      volume: { totalBytes: 1000, freeBytes: 1000 - usedRatio * 1000, availableBytes: 1000 - usedRatio * 1000 },
    }), NOW)

    const below = at(0.899)
    expect(below.followUps.some((followUp) => followUp.kind === 'volume-full')).toBe(false)
    expect(below.attentionCount).toBe(0)

    const full = at(0.9)
    expect(full.followUps).toContainEqual({ kind: 'volume-full', tone: 'signal', usedRatio: 0.9 })
    expect(full.attentionCount).toBe(1)
  })
})

describe('conversion', () => {
  it('adds the waiting files to the one in progress for the queue', () => {
    const overview = computeOverview(sources({
      transcode: { activeCount: 1, pendingCount: 12, failedCount: 0, current: { filename: 'Dune (2021).mkv', progress: 41.6 } },
    }), NOW)
    expect(overview.transcode).toEqual({
      active: 1,
      pending: 12,
      failed: 0,
      queueSize: 13,
      current: { title: 'Dune (2021)', progress: 42 },
    })
    // A running conversion is information, not something to act on
    expect(overview.followUps).toEqual([{ kind: 'conversion-running', tone: 'neutral', title: 'Dune (2021)', progress: 42 }])
    expect(overview.attentionCount).toBe(0)
  })

  it('shows no running line when nothing is in progress', () => {
    const overview = computeOverview(sources({
      transcode: { activeCount: 0, pendingCount: 3, failedCount: 0, current: { filename: 'old.mkv', progress: 10 } },
    }), NOW)
    expect(overview.transcode?.current).toBeNull()
    expect(overview.followUps).toEqual([])
  })

  it('asks for attention when conversions failed', () => {
    const overview = computeOverview(sources({
      transcode: { activeCount: 0, pendingCount: 0, failedCount: 2, current: null },
    }), NOW)
    expect(overview.followUps).toEqual([{ kind: 'failed-conversions', tone: 'signal', count: 2 }])
    expect(overview.attentionCount).toBe(1)
  })

  it('names the film from its file', () => {
    expect(titleFromFilename('/leon/media/films/Alien (1979).mkv')).toBe('Alien (1979)')
    expect(titleFromFilename('Riff Raff.mp4')).toBe('Riff Raff')
  })
})

describe('"À suivre" list', () => {
  it('is empty when nothing needs a look', () => {
    const overview = computeOverview(sources(), NOW)
    expect(overview.followUps).toEqual([])
    expect(overview.attentionCount).toBe(0)
  })

  it('puts the signal lines first and counts only them', () => {
    const overview = computeOverview(sources({
      pendingRequests: [{ userId: 'marie' }, { userId: 'lionel' }],
      transcode: { activeCount: 1, pendingCount: 0, failedCount: 1, current: { filename: 'Alien.mkv', progress: 5 } },
      volume: { totalBytes: 100, freeBytes: 5, availableBytes: 5 },
    }), NOW)
    expect(overview.followUps.map((followUp) => followUp.kind)).toEqual([
      'pending-requests',
      'failed-conversions',
      'volume-full',
      'conversion-running',
    ])
    expect(overview.attentionCount).toBe(3)
  })

  it('keeps the other figures when a source is missing', () => {
    const overview = computeOverview(sources({ catalog: null, volume: null, transcode: null, pendingRequests: null }), NOW)
    expect(overview.catalog).toBeNull()
    expect(overview.volume).toBeNull()
    expect(overview.transcode).toBeNull()
    expect(overview.followUps).toEqual([])
    expect(overview.watching).toEqual({ activeViewers: 0, accounts: 2 })
    expect(overview.build.version).toBe('a1b2c3d4e5f6')
  })
})

describe('series safety (PROTECTION-SÉRIES)', () => {
  it('says nothing when the guards had nothing to report', () => {
    expect(computeOverview(sources({ seriesSafety: null }), NOW).followUps).toEqual([])
  })

  it('asks for attention, first, when a guard blocked the series cleanup', () => {
    const overview = computeOverview(sources({
      pendingRequests: [{ userId: 'marie' }],
      seriesSafety: { refusal: 'Le dossier des séries est vide.', ignoredTitles: ['Ignorée'] },
    }), NOW)
    expect(overview.followUps[0]).toEqual({
      kind: 'series-cleanup-refused',
      tone: 'signal',
      message: 'Le dossier des séries est vide.',
    })
    // The block says it all: the series left aside are not listed on top of it
    expect(overview.followUps.map((followUp) => followUp.kind)).toEqual(['series-cleanup-refused', 'pending-requests'])
    expect(overview.attentionCount).toBe(2)
  })

  it('reports the series the cleanup left aside', () => {
    const overview = computeOverview(sources({
      seriesSafety: { refusal: null, ignoredTitles: ['Kaamelott'] },
    }), NOW)
    expect(overview.followUps).toEqual([{ kind: 'series-cleanup-ignored', tone: 'signal', titles: ['Kaamelott'] }])
    expect(overview.attentionCount).toBe(1)
  })
})

describe('error messages seen by members (ALERTES-3)', () => {
  const reading = (id: number, kind: 'page' | 'subtitles', userId: string | null) => ({
    id, kind, titleKey: '', titleLabel: null, mediaId: null, seriesId: null, userId, detail: null,
    occurredAt: ago(id * 60_000),
  })

  it('counts each group not settled as one thing that asks for attention', () => {
    const overview = computeOverview(sources({
      incidents: { rows: [reading(1, 'page', 'marie'), reading(2, 'page', 'paul'), reading(3, 'subtitles', null)], complete: true },
    }), NOW)
    expect(overview.incidents?.groups.map((group) => [group.kind, group.count])).toEqual([['page', 2], ['subtitles', 1]])
    expect(overview.attentionCount).toBe(2)
  })

  it('stays unknown when the incidents could not be read, and counts nothing then', () => {
    const overview = computeOverview(sources({ incidents: null }), NOW)
    expect(overview.incidents).toBeNull()
    expect(overview.attentionCount).toBe(0)
  })
})
