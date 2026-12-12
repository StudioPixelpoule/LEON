/**
 * GET /api/transcode (ADMIN-6D): each finished conversion carries its
 * catalogue title, read-only; the answer is otherwise unchanged, and the
 * file names stay when the database cannot be read. POST refuses the
 * actions no screen sends.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const state = vi.hoisted(() => ({
  databaseDown: false,
  writes: 0,
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => ({ user: { id: 'admin-id', email: 'admin@example.test' }, error: null }),
  authErrorResponse: (message: string, status: number) => new Response(JSON.stringify({ error: message }), { status }),
}))

vi.mock('@/lib/file-watcher', () => ({ default: { getStats: () => ({ isWatching: true }) } }))

vi.mock('@/lib/transcoding-service', () => ({
  default: {
    getStats: async () => ({ isRunning: false, isPaused: false, pendingFiles: 0 }),
    getQueue: () => [],
    getFailedJobs: () => [],
    getCompletedJobs: () => [
      { id: 'c1', filepath: '/leon/media/films/Dune.Part.Two.2024.mkv', filename: 'Dune.Part.Two.2024.mkv', completedAt: '2026-12-07T07:00:00Z' },
      { id: 'c2', filepath: '/leon/media/films/Inconnu.mkv', filename: 'Inconnu.mkv', completedAt: '2026-12-07T08:00:00Z' },
    ],
  },
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    from: (table: string) => ({
      select: () => ({
        in: async (_column: string, values: string[]) => {
          if (state.databaseDown) return { data: null, error: { message: 'down' } }
          if (table === 'media' && values.includes('/leon/media/films/Dune.Part.Two.2024.mkv')) {
            return { data: [{ title: 'Dune : Deuxième partie', pcloud_fileid: '/leon/media/films/Dune.Part.Two.2024.mkv' }], error: null }
          }
          return { data: [], error: null }
        },
      }),
      update: () => { state.writes += 1 },
      insert: () => { state.writes += 1 },
      delete: () => { state.writes += 1 },
    }),
  }),
}))

async function read() {
  const { GET } = await import('@/app/api/transcode/route')
  const response = await GET(new NextRequest('http://localhost/api/transcode?quick=true'))
  return { status: response.status, json: await response.json() }
}

// These routes act only on LEON of the NAS (lib/nas-only.ts): these tests stand on it
beforeEach(() => {
  vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('GET /api/transcode, finished conversions', () => {
  beforeEach(() => {
    state.databaseDown = false
    state.writes = 0
  })

  it('adds the catalogue title of each finished conversion found, and nothing to the others', async () => {
    const { status, json } = await read()
    expect(status).toBe(200)
    expect(json.completed[0]).toMatchObject({ id: 'c1', filename: 'Dune.Part.Two.2024.mkv', title: 'Dune : Deuxième partie' })
    expect(json.completed[1]).not.toHaveProperty('title')
    expect(state.writes).toBe(0)
  })

  it('keeps the answer, without titles, when the database cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    state.databaseDown = true
    const { status, json } = await read()
    expect(status).toBe(200)
    expect(json.completed.map((job: { title?: string }) => job.title)).toEqual([undefined, undefined])
  })
})

describe('POST /api/transcode, actions no screen sends', () => {
  it('refuses them with a 400', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { POST } = await import('@/app/api/transcode/route')
    for (const action of ['scan', 'add', 'rescan-watcher', 'set-autostart', 'save-state', 'sync-transcoded']) {
      const response = await POST(new NextRequest('http://localhost/api/transcode', {
        method: 'POST',
        body: JSON.stringify({ action, filepath: '/leon/media/films/Dune.mkv' }),
        headers: { 'content-type': 'application/json' },
      }))
      expect(response.status).toBe(400)
    }
  })
})
