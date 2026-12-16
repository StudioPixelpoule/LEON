/**
 * PETITS-RESTES-VISIBLES: the manual import's list of files not imported and
 * the disk check (syncTranscodedStatus) read the database page by page, as the
 * consistency check does since IMPORT-DÉFAUTS. Before, one request gave at
 * most 1000 rows: a film past them was listed as not imported, and a title
 * past them was never made watchable by the disk check.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const FILMS = '/leon/media/films'

/** The rows of the fake database, and whether it refuses */
const db = vi.hoisted(() => ({
  tables: { media: [], episodes: [] } as Record<string, Array<Record<string, unknown>>>,
  refuse: false,
  ranges: [] as Array<{ table: string; from: number }>,
  updated: [] as Array<{ table: string; id: unknown }>,
}))

const disk = vi.hoisted(() => ({ films: [] as string[], finished: new Set<string>() }))

/** At most 1000 rows per answer, as the real database, filters on equality only */
vi.mock('@/lib/supabase', () => {
  function from(table: string) {
    let window: [number, number] = [0, 999]
    const filters: Array<[string, unknown]> = []
    let update: Record<string, unknown> | null = null
    const builder = {
      select: () => builder,
      order: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push([column, value])
        if (update) db.updated.push({ table, id: value })
        return builder
      },
      update: (values: Record<string, unknown>) => { update = values; return builder },
      range: (start: number, end: number) => { window = [start, end]; db.ranges.push({ table, from: start }); return builder },
      then(resolve: (value: unknown) => void, reject: (reason: unknown) => void) {
        if (update) return Promise.resolve({ data: null, error: null }).then(resolve, reject)
        if (db.refuse) return Promise.resolve({ data: null, error: { message: 'database down' } }).then(resolve, reject)
        const rows = db.tables[table].filter(row => filters.every(([column, value]) => row[column] === value))
        return Promise.resolve({ data: rows.slice(window[0], Math.min(window[1], window[0] + 999) + 1), error: null }).then(resolve, reject)
      },
    }
    return builder
  }
  return { createSupabaseAdmin: () => ({ from }) }
})

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => ({ user: { id: 'admin-id', email: 'admin@example.test' }, error: null }),
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))
vi.mock('@/lib/transcoding-service', () => ({ default: { addToQueue: vi.fn() } }))
vi.mock('@/lib/cache-invalidation', () => ({ invalidateMediaCaches: () => undefined }))
vi.mock('@/lib/availability-store', () => ({
  recordBecameAvailable: async () => undefined,
  recordNoLongerAvailable: async () => 0,
}))
vi.mock('@/lib/transcoding/media-scanner', () => ({
  findCompletedTranscodedDir: async (filepath: string) => (disk.finished.has(filepath) ? `/converted/${filepath}` : null),
}))
vi.mock('@/lib/localScanner', () => ({
  findLocalSubtitles: async () => [],
  formatFileSize: () => '1 GB',
  detectVideoQuality: () => '1080p',
  checkPathAccess: async () => true,
}))
vi.mock('fs/promises', () => {
  const readdir = async () => disk.films
  const stat = async () => ({ size: 1_000_000_000, isFile: () => true })
  return { readdir, stat, default: { readdir, stat } }
})

import { POST } from '@/app/api/import/route'
import { syncTranscodedStatus } from '@/lib/transcoding/db-sync'

const FILM_COUNT = 2500

function filmName(n: number): string {
  return `Film ${String(n).padStart(4, '0')} (2020).mkv`
}

async function listUnimported() {
  const response = await POST(new NextRequest('http://localhost:3000/api/import', {
    method: 'POST',
    body: JSON.stringify({ mode: 'list-unimported' }),
  }))
  return { status: response.status, body: await response.json() }
}

beforeEach(() => {
  // The import acts only on LEON of the NAS (lib/nas-only.ts)
  vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
  vi.stubEnv('PCLOUD_LOCAL_PATH', FILMS)
  db.refuse = false
  db.ranges = []
  db.updated = []
  db.tables.media = []
  db.tables.episodes = []
  disk.films = []
  disk.finished = new Set()
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('manual import, files not imported', () => {
  it('sees a film imported past the 1000th row, and lists only the file really new', async () => {
    disk.films = [...Array.from({ length: FILM_COUNT }, (_, i) => filmName(i + 1)), 'Nouveau (2024).mkv']
    db.tables.media = Array.from({ length: FILM_COUNT }, (_, i) => ({ id: i + 1, pcloud_fileid: `${FILMS}/${filmName(i + 1)}` }))

    const { status, body } = await listUnimported()

    expect(status).toBe(200)
    expect(body).toMatchObject({ total: FILM_COUNT + 1, imported: FILM_COUNT, unimported: 1 })
    expect(body.files.map((file: { filename: string }) => file.filename)).toEqual(['Nouveau (2024).mkv'])
    expect(db.ranges.filter(range => range.table === 'media').map(range => range.from)).toEqual([0, 1000, 2000])
  })

  it('lists nothing when the database refuses: never every film taken for new', async () => {
    disk.films = [filmName(1), filmName(2)]
    db.refuse = true

    const { status, body } = await listUnimported()

    expect(status).toBe(500)
    expect(body.files).toBeUndefined()
  })
})

describe('disk check (syncTranscodedStatus)', () => {
  it('makes watchable a film and an episode past the 1000th row', async () => {
    db.tables.media = Array.from({ length: 1500 }, (_, i) => ({
      id: `m${i}`, title: `Film ${i}`, pcloud_fileid: `${FILMS}/${filmName(i)}`, is_transcoded: false,
    }))
    db.tables.episodes = Array.from({ length: 2100 }, (_, i) => ({
      id: `e${i}`, filepath: `/leon/media/series/Show/Show S01E${i}.mkv`, season_number: 1, episode_number: i, is_transcoded: false,
    }))
    disk.finished = new Set([`${FILMS}/${filmName(1200)}`, '/leon/media/series/Show/Show S01E2050.mkv'])

    await expect(syncTranscodedStatus()).resolves.toBe(2)

    expect(db.updated).toEqual([{ table: 'media', id: 'm1200' }, { table: 'episodes', id: 'e2050' }])
    expect(db.ranges.filter(range => range.table === 'episodes').map(range => range.from)).toEqual([0, 1000, 2000])
  })

  it('changes nothing when the database refuses', async () => {
    db.refuse = true
    disk.finished = new Set([`${FILMS}/${filmName(1)}`])

    await expect(syncTranscodedStatus()).resolves.toBe(0)
    expect(db.updated).toEqual([])
  })
})
