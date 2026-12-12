/**
 * Manual film import: the imported film is handed to the transcoding queue
 * by a direct call (high priority), and the response tells what really happened.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const FILM_PATH = '/leon/media/films/Le Film (2020).mkv'

const state = vi.hoisted(() => ({
  isAdmin: true,
  addToQueue: vi.fn(),
  inserted: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => (
    state.isAdmin
      ? { user: { id: 'admin-id', email: 'admin@example.test' }, error: null }
      : { user: null, error: 'Accès refusé', status: 403 }
  ),
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

vi.mock('@/lib/transcoding-service', () => ({
  default: { addToQueue: state.addToQueue },
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        state.inserted.push(row)
        return { select: () => ({ single: async () => ({ data: { id: 'media-1' }, error: null }) }) }
      },
    }),
  }),
}))

vi.mock('@/lib/cache-invalidation', () => ({ invalidateMediaCaches: () => {} }))

vi.mock('@/lib/tmdb', () => ({
  getMovieDetails: async (id: number) => ({
    id,
    title: 'Le Film',
    release_date: '2020-05-01',
    runtime: 100,
    poster_path: '/p.jpg',
    backdrop_path: '/b.jpg',
    genres: [],
    credits: { cast: [], crew: [] },
  }),
  getTMDBImageUrl: (p: string | null) => (p ? `https://image.tmdb.org/t/p/w500${p}` : null),
  getYearFromDate: (date: string) => Number(date.slice(0, 4)),
  searchMovie: async () => [],
}))

vi.mock('@/lib/localScanner', () => ({
  findLocalSubtitles: async () => [],
  formatFileSize: () => '1 GB',
  detectVideoQuality: () => '1080p',
  checkPathAccess: async () => true,
}))

vi.mock('fs/promises', () => {
  const stat = async () => ({ size: 1_000_000_000, isFile: () => true })
  const readdir = async () => []
  return { stat, readdir, default: { stat, readdir } }
})

import { POST } from '@/app/api/import/route'

async function importFilm(filepath = FILM_PATH, mode = 'tmdb') {
  const response = await POST(new NextRequest('http://localhost:3000/api/import', {
    method: 'POST',
    body: JSON.stringify({ mode, filepath, tmdbId: 42 }),
  }))
  return { status: response.status, body: await response.json() }
}

// These routes act only on LEON of the NAS (lib/nas-only.ts): these tests stand on it
beforeEach(() => {
  vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('manual import → transcoding queue', () => {
  const fetchSpy = vi.fn()

  beforeEach(() => {
    state.isAdmin = true
    state.inserted = []
    state.addToQueue.mockReset()
    fetchSpy.mockReset()
    vi.stubGlobal('fetch', fetchSpy)
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('adds the film to the queue with high priority and says so', async () => {
    state.addToQueue.mockResolvedValue({ id: 'job-1', status: 'pending' })

    const { status, body } = await importFilm()

    expect(status).toBe(200)
    expect(state.addToQueue).toHaveBeenCalledTimes(1)
    expect(state.addToQueue).toHaveBeenCalledWith(FILM_PATH, true)
    expect(body.message).toBe('Film importé et ajouté à la queue de transcodage')
    expect(body.film).toMatchObject({ transcoding: 'queued', transcodingQueued: true })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('says the film is already transcoded when addToQueue declines it', async () => {
    state.addToQueue.mockResolvedValue(null)

    const { status, body } = await importFilm()

    expect(status).toBe(200)
    expect(body.message).toBe('Film importé (déjà transcodé)')
    expect(body.film).toMatchObject({ transcoding: 'already_transcoded', transcodingQueued: false })
  })

  it('logs a failed queue addition and reports it, the import itself still succeeds', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    state.addToQueue.mockRejectedValue(new Error('queue state not writable'))

    const { status, body } = await importFilm()

    expect(status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.message).toBe('Film importé, mais l\'ajout à la queue de transcodage a échoué')
    expect(body.film).toMatchObject({ transcoding: 'failed', transcodingQueued: false })
    expect(errorSpy).toHaveBeenCalledWith(
      '[IMPORT] Could not add to transcoding queue: Le Film (2020).mkv',
      'queue state not writable'
    )
    expect(state.inserted).toHaveLength(1)
  })

  it('refuses an episode put in the films folder: neither recorded nor queued (IMPORT-DÉFAUTS)', async () => {
    for (const mode of ['tmdb', 'filepath']) {
      const { status, body } = await importFilm('/leon/media/films/Severance S01E02.mkv', mode)

      expect(status).toBe(400)
      expect(body.error).toContain("Fichier ignoré par l'import")
    }
    expect(state.inserted).toHaveLength(0)
    expect(state.addToQueue).not.toHaveBeenCalled()
  })

  it('stays admin-only', async () => {
    state.isAdmin = false

    const { status } = await importFilm()

    expect(status).toBe(403)
    expect(state.addToQueue).not.toHaveBeenCalled()
  })
})
