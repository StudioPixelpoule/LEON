/**
 * IMPORT-DÉFAUTS: the start-up consistency check (checkMissingInDatabase)
 * reads the whole catalogue page by page, as the admin catch-up does, and
 * finds a path under both forms of the accents. Before, one request gave at
 * most 1000 rows: every episode past the 1000th was taken for missing and
 * handed again to the import, with its 5-second wait.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const env = vi.hoisted(() => {
  const root = '/leon-test-consistency/media'
  // Read at import time by lib/watcher/types.ts
  process.env.MEDIA_DIR = `${root}/films`
  process.env.PCLOUD_SERIES_PATH = `${root}/series`
  return { films: `${root}/films`, series: `${root}/series` }
})

/** The rows of the fake database, and whether it refuses */
const db = vi.hoisted(() => ({
  tables: { media: [] as Array<Record<string, unknown>>, episodes: [] as Array<Record<string, unknown>> } as Record<string, Array<Record<string, unknown>>>,
  refuse: false,
  ranges: [] as Array<{ table: string; from: number; to: number }>,
}))

/** At most 1000 rows per answer, as the real database */
vi.mock('@/lib/supabase', () => {
  function from(table: string) {
    let window: [number, number] = [0, 999]
    const builder = {
      select: () => builder,
      order: () => builder,
      range: (start: number, end: number) => { window = [start, end]; db.ranges.push({ table, from: start, to: end }); return builder },
      then(resolve: (value: unknown) => void, reject: (reason: unknown) => void) {
        const answer = db.refuse
          ? { data: null, error: { message: 'database down' } }
          : { data: db.tables[table].slice(window[0], Math.min(window[1], window[0] + 999) + 1), error: null }
        return Promise.resolve(answer).then(resolve, reject)
      },
    }
    return builder
  }
  return { createSupabaseAdmin: () => ({ from }) }
})
vi.mock('@/lib/cache-invalidation', () => ({ invalidateMediaCaches: () => undefined }))

import { checkMissingInDatabase } from '@/lib/watcher/db-consistency'

const EPISODES = 2211

function episodePath(n: number): string {
  return `${env.series}/Show/Saison 1/Show S01E${String(n).padStart(4, '0')}.mkv`
}

// Written with escapes so that no editor can silently change the form
const E_ACUTE_NFC = '\u00e9'
const E_ACUTE_NFD = 'e\u0301'

async function check(files: string[]): Promise<string[]> {
  const handed: string[] = []
  await checkMissingInDatabase(new Set(files), async (filepath) => { handed.push(filepath) }, async () => undefined, () => undefined)
  return handed
}

beforeEach(() => {
  db.refuse = false
  db.ranges = []
  db.tables.media = []
  // The episode number is not what the file name says, so only the stored path can match
  db.tables.episodes = Array.from({ length: EPISODES }, (_, i) => ({
    filepath: episodePath(i + 1),
    season_number: 1,
    episode_number: 100000 + i,
    series: { title: 'Autre série' },
  }))
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('checkMissingInDatabase', () => {
  it('sees an episode past the 1000th row, and hands on only the file really missing', async () => {
    const missing = `${env.series}/Show/Saison 1/Show S01E9999.mkv`
    await expect(check([episodePath(1), episodePath(1500), episodePath(EPISODES), missing])).resolves.toEqual([missing])
    expect(db.ranges.filter(range => range.table === 'episodes').map(range => range.from)).toEqual([0, 1000, 2000])
  })

  it('finds a path stored under the other form of the accents', async () => {
    db.tables.media = [{ title: 'Un autre titre', pcloud_fileid: `${env.films}/Am${E_ACUTE_NFC}lie.mkv` }]
    db.tables.episodes = [{
      filepath: `${env.series}/Les Cit${E_ACUTE_NFD}s/Les Cit${E_ACUTE_NFD}s S01E02.mkv`,
      season_number: 1,
      episode_number: 99,
      series: { title: 'Autre' },
    }]
    await expect(check([
      `${env.films}/Am${E_ACUTE_NFD}lie.mkv`,
      `${env.series}/Les Cit${E_ACUTE_NFC}s/Les Cit${E_ACUTE_NFC}s S01E02.mkv`,
    ])).resolves.toEqual([])
  })

  it('takes nothing for missing when the database refuses', async () => {
    db.refuse = true
    await expect(check([episodePath(1), `${env.films}/Dune.mkv`])).resolves.toEqual([])
  })
})
