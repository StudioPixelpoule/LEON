/**
 * GET /api/admin/overview (ADMIN-2): refused without a session and to a
 * non-administrator; for an administrator, every figure comes from its one
 * source, the volume is read with statfs and nothing is written.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const TIB = 1024 ** 4
const NOW = Date.parse('2026-12-06T14:00:00Z')

const state = vi.hoisted(() => ({
  auth: 'admin' as 'admin' | 'anonymous' | 'user',
  statfsPaths: [] as string[],
  statfsFails: false,
  writes: [] as string[],
  counts: {} as Record<string, number>,
  rows: {} as Record<string, Array<Record<string, unknown>>>,
}))

/** Chainable query: a head count, or rows, keyed by the table and the filters applied */
function query(table: string) {
  const filters: string[] = []
  let head = false
  const builder = {
    select: (_columns: string, options?: { head?: boolean }) => { head = options?.head === true; return builder },
    eq: (column: string, value: unknown) => { filters.push(`${column}=${String(value)}`); return builder },
    not: (column: string, operator: string, value: unknown) => { filters.push(`${column}!${operator}.${String(value)}`); return builder },
    gt: (column: string) => { filters.push(`${column}>`); return builder },
    is: (column: string, value: unknown) => { filters.push(`${column} is ${String(value)}`); return builder },
    order: () => builder,
    limit: () => builder,
    insert: () => { state.writes.push(table); return builder },
    update: () => { state.writes.push(table); return builder },
    delete: () => { state.writes.push(table); return builder },
    then: <T>(resolve: (value: unknown) => T) => {
      const key = [table, ...filters].join('|')
      const answer = head
        ? { count: state.counts[key] ?? 0, error: null }
        : { data: state.rows[key] ?? [], error: null }
      return Promise.resolve(answer).then(resolve)
    },
  }
  return builder
}

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    auth: {
      admin: {
        listUsers: async () => ({
          data: {
            users: [
              { id: 'lionel', email: 'lionel@example.test' },
              { id: 'marie', email: 'marie@example.test' },
              { id: 'e2e-admin', email: 'e2e-admin@example.test' },
            ],
          },
          error: null,
        }),
      },
    },
    from: (table: string) => query(table),
  }),
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => {
    if (state.auth === 'anonymous') return { user: null, error: 'Non authentifié - Token manquant', status: 401 }
    if (state.auth === 'user') return { user: null, error: 'Accès réservé aux administrateurs', status: 403 }
    return { user: { id: 'admin-id', email: 'admin@example.test' }, error: null }
  },
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message, authenticated: false }, { status }),
}))

vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>()
  const statfs = async (path: string) => {
    state.statfsPaths.push(path)
    if (state.statfsFails) throw new Error('ENOENT')
    // 4096-byte blocks: 7.3 TiB in all, 1.6 TiB free, 1.2 TiB usable
    return { bsize: 4096, blocks: (7.3 * TIB) / 4096, bfree: (1.6 * TIB) / 4096, bavail: (1.2 * TIB) / 4096 }
  }
  return { ...actual, default: { ...actual, statfs }, statfs }
})

vi.mock('@/lib/transcoding-service', () => ({
  MEDIA_DIR: '/leon/media/films',
  default: {
    getStats: async () => ({
      totalFiles: 14,
      completedFiles: 1,
      pendingFiles: 12,
      failedFiles: 1,
      activeCount: 1,
      activeJobs: [{ filename: 'Dune (2021).mkv', progress: 41.6 }],
      isRunning: true,
      isPaused: false,
      suspendedForPlayback: false,
      autoStartEnabled: true,
      watcherActive: true,
    }),
  },
}))

import { GET } from '@/app/api/admin/overview/route'

function call() {
  return GET(new NextRequest('http://localhost:3000/api/admin/overview'))
}

describe('GET /api/admin/overview', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    state.auth = 'admin'
    state.statfsPaths = []
    state.statfsFails = false
    state.writes = []
    state.counts = {
      'media|is_transcoded=true': 522,
      'media|is_transcoded!is.true': 3,
      'series|episodes.is_transcoded=true': 42,
      'episodes|is_transcoded=true|series_id!is.null': 2181,
      'episodes|is_transcoded!is.true|series_id!is.null': 4,
    }
    state.rows = {
      'playback_positions|position>|updated_at>': [
        { user_id: 'marie', updated_at: new Date(NOW - 60_000).toISOString() },
        { user_id: 'e2e-admin', updated_at: new Date(NOW - 30_000).toISOString() },
      ],
      'media_requests|status=pending': [{ user_id: 'lionel' }, { user_id: 'e2e-admin' }],
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('answers 401 without a session', async () => {
    state.auth = 'anonymous'
    const response = await call()
    expect(response.status).toBe(401)
    expect(state.statfsPaths).toEqual([])
  })

  it('answers 403 to a signed-in non-administrator', async () => {
    state.auth = 'user'
    const response = await call()
    expect(response.status).toBe(403)
    expect(state.statfsPaths).toEqual([])
  })

  it('gives every figure of the dashboard to an administrator', async () => {
    const response = await call()
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')

    const body = await response.json()
    expect(body.catalog).toEqual({ films: 522, series: 42, episodes: 2181, pendingConversion: 7 })
    expect(body.watching).toEqual({ activeViewers: 1, accounts: 2 })
    expect(body.transcode).toEqual({
      active: 1,
      pending: 12,
      failed: 1,
      queueSize: 13,
      current: { title: 'Dune (2021)', progress: 42 },
    })
    expect(body.volume.totalBytes).toBeCloseTo(7.3 * TIB, -3)
    expect(body.volume.availableBytes).toBeCloseTo(1.2 * TIB, -3)
    expect(body.followUps.map((followUp: { kind: string }) => followUp.kind)).toEqual([
      'pending-requests',
      'failed-conversions',
      'conversion-running',
    ])
    expect(body.followUps[0].count).toBe(1)
    // No error message seen by a member left to settle (ALERTES-3)
    expect(body.incidents).toEqual({ groups: [], complete: true })
    expect(body.attentionCount).toBe(2)
    expect(typeof body.build.version).toBe('string')
    expect(Date.parse(body.build.startedAt)).toBeLessThanOrEqual(NOW)
  })

  it('reads the volume of the films folder with statfs, and writes nothing', async () => {
    await call()
    expect(state.statfsPaths).toEqual(['/leon/media/films'])
    expect(state.writes).toEqual([])
  })

  it('still answers when the volume cannot be read', async () => {
    state.statfsFails = true
    const response = await call()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.volume).toBeNull()
    expect(body.catalog.films).toBe(522)
  })
})
