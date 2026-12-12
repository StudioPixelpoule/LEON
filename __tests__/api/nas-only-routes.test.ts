/**
 * Outside the NAS, every admin action that starts heavy work or reads,
 * writes or erases files of the NAS is refused (lib/nas-only.ts): 503 and
 * the French message, after the access check and before any work. Proven
 * route by route: the request body is never read and no service, store,
 * database, process or file module is touched. Readings stay allowed.
 *
 * Every dependency that could do work is a trap: it records its use.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const state = vi.hoisted(() => ({
  admin: true,
  touched: [] as string[],
}))

/** Records every use of `name.<anything>()`; answers an empty list, good enough for the readings */
const trap = vi.hoisted(() => (name: string): Record<string, unknown> => new Proxy({}, {
  get: (_target, property) => {
    if (property === 'then') return undefined
    return (..._args: unknown[]) => {
      state.touched.push(`${name}.${String(property)}`)
      return []
    }
  },
}))

/** A module mock whose named exports record their use, as `trap` does */
const exportsOf = vi.hoisted(() => (name: string, keys: string[]): Record<string, unknown> => Object.fromEntries(
  keys.map((key) => [key, (..._args: unknown[]) => {
    state.touched.push(`${name}.${key}`)
    return []
  }]),
))

vi.mock('@/lib/api-auth', () => {
  const answer = async () => state.admin
    ? { user: { id: 'admin-id', email: 'admin@example.test' }, error: null }
    : { user: null, error: 'Accès réservé aux administrateurs', status: 403 }
  return {
    requireAdmin: answer,
    requireAuth: answer,
    authErrorResponse: (message: string, status: number) =>
      new Response(JSON.stringify({ error: message }), { status }),
  }
})
vi.mock('@/lib/transcoding-service', () => ({ default: trap('transcodingService') }))
vi.mock('@/lib/file-watcher', () => ({ default: trap('fileWatcher') }))
vi.mock('@/lib/supabase', () => ({ createSupabaseAdmin: () => trap('supabase') }))
vi.mock('@/lib/catch-up/catch-up', () => exportsOf('catchUp', ['getCatchUpState', 'startCatchUp']))
vi.mock('@/lib/catch-up/steps', () => exportsOf('catchUpSteps', ['realCatchUpSteps']))
vi.mock('@/lib/missing-films-guard', () => exportsOf('missingFilmsGuard', ['folderRefusal', 'thresholdRefusal', 'filmFileExists']))
vi.mock('@/lib/localScanner', () => exportsOf('localScanner', ['findLocalSubtitles', 'formatFileSize', 'detectVideoQuality', 'checkPathAccess']))
vi.mock('@/lib/tmdb', () => exportsOf('tmdb', ['getMovieDetails', 'getTMDBImageUrl', 'getYearFromDate', 'searchMovie']))
vi.mock('@/lib/cache-invalidation', () => exportsOf('cacheInvalidation', ['invalidateMediaCaches', 'getLastInvalidation']))
vi.mock('@/lib/catalog-titles', () => exportsOf('catalogTitles', ['catalogTitlesByPath']))
vi.mock('@/lib/uploads/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/uploads/store')>()),
  getUploadStore: () => trap('uploadStore'),
}))
vi.mock('child_process', () => {
  const recorded: Record<string, unknown> = {
    ...exportsOf('childProcess', ['spawn', 'execFile']),
    // Answers at once (no process found), so that promisify(exec) settles
    exec: (...args: unknown[]) => {
      state.touched.push('childProcess.exec')
      const callback = args[args.length - 1]
      if (typeof callback === 'function') callback(new Error('no process'), '', '')
    },
  }
  return { ...recorded, default: recorded }
})
vi.mock('opensubtitles-api', () => ({
  default: class {
    search() {
      state.touched.push('opensubtitles.search')
      return Promise.resolve({})
    }
  },
}))

const UPLOAD_ID = '6f1c2b4e-1111-4222-8333-944455556666'
const MEDIA_ID = '00000000-0000-4000-8000-000000000001'

/** A request whose body records any reading */
function request(method: string, path: string, body?: unknown): NextRequest {
  const init: { method: string; body?: string; headers?: Record<string, string> } = { method }
  if (body !== undefined) {
    init.body = JSON.stringify(body)
    init.headers = { 'content-type': 'application/json' }
  }
  const built = new NextRequest(`http://localhost${path}`, init)
  for (const reader of ['json', 'text', 'arrayBuffer', 'formData', 'blob'] as const) {
    Object.defineProperty(built, reader, {
      value: () => {
        state.touched.push(`request.${reader}`)
        return Promise.reject(new Error('body read'))
      },
    })
  }
  Object.defineProperty(built, 'body', {
    get: () => {
      state.touched.push('request.body')
      return null
    },
  })
  return built
}

type Handler = (request: NextRequest, context: { params: { id: string } }) => Promise<Response>

interface Case {
  name: string
  load: () => Promise<Handler>
  method: string
  path: string
  body?: unknown
}

const context = { params: { id: UPLOAD_ID } }

/** The actions refused outside the NAS, one per route and method */
const REFUSED: Case[] = [
  { name: 'Rechercher les fichiers oubliés', load: async () => (await import('@/app/api/admin/catch-up/route')).POST, method: 'POST', path: '/api/admin/catch-up' },
  { name: 'Démarrer, Pause, Reprendre, Arrêter, surveillance, nettoyage', load: async () => (await import('@/app/api/transcode/route')).POST, method: 'POST', path: '/api/transcode', body: { action: 'start' } },
  { name: 'annuler une conversion ou effacer des fichiers convertis', load: async () => (await import('@/app/api/transcode/route')).DELETE, method: 'DELETE', path: '/api/transcode?jobId=job-1' },
  { name: 'actions de la file (tête, retirer, Réessayer, Effacer)', load: async () => (await import('@/app/api/admin/transcode-queue/route')).POST, method: 'POST', path: '/api/admin/transcode-queue', body: { action: 'move-to-top', jobId: 'job-1' } },
  { name: 'aperçu de « Retirer les films disparus »', load: async () => (await import('@/app/api/admin/cleanup-missing/route')).GET, method: 'GET', path: '/api/admin/cleanup-missing' },
  { name: 'Retirer les films disparus', load: async () => (await import('@/app/api/admin/cleanup-missing/route')).POST, method: 'POST', path: '/api/admin/cleanup-missing', body: { ids: [MEDIA_ID] } },
  { name: 'Rattacher un fichier déjà sur le NAS', load: async () => (await import('@/app/api/import/route')).POST, method: 'POST', path: '/api/import', body: { mode: 'list-unimported' } },
  { name: 'aperçu de « Supprimer »', load: async () => (await import('@/app/api/admin/delete-media/route')).GET, method: 'GET', path: `/api/admin/delete-media?id=${MEDIA_ID}&type=movie` },
  { name: 'Supprimer un film ou une série', load: async () => (await import('@/app/api/admin/delete-media/route')).DELETE, method: 'DELETE', path: `/api/admin/delete-media?id=${MEDIA_ID}&type=movie&deleteSource=true` },
  { name: 'liste des envois interrompus', load: async () => (await import('@/app/api/admin/uploads/route')).GET, method: 'GET', path: '/api/admin/uploads' },
  { name: 'ouvrir un envoi', load: async () => (await import('@/app/api/admin/uploads/route')).POST, method: 'POST', path: '/api/admin/uploads', body: { type: 'film', fileName: 'Film (2020).mkv', size: 10, lastModified: 1 } },
  { name: 'état d\'un envoi', load: async () => (await import('@/app/api/admin/uploads/[id]/route')).GET, method: 'GET', path: `/api/admin/uploads/${UPLOAD_ID}` },
  { name: 'morceau d\'un envoi', load: async () => (await import('@/app/api/admin/uploads/[id]/route')).PUT, method: 'PUT', path: `/api/admin/uploads/${UPLOAD_ID}?offset=0`, body: 'bytes' },
  { name: 'abandonner un envoi', load: async () => (await import('@/app/api/admin/uploads/[id]/route')).DELETE, method: 'DELETE', path: `/api/admin/uploads/${UPLOAD_ID}` },
  { name: 'terminer un envoi', load: async () => (await import('@/app/api/admin/uploads/[id]/complete/route')).POST, method: 'POST', path: `/api/admin/uploads/${UPLOAD_ID}/complete` },
  { name: 'fichiers déjà sur le NAS', load: async () => (await import('@/app/api/admin/uploads/present/route')).POST, method: 'POST', path: '/api/admin/uploads/present', body: { files: [{ type: 'film', fileName: 'Film (2020).mkv' }] } },
  { name: 'dossiers des séries', load: async () => (await import('@/app/api/admin/uploads/destinations/route')).GET, method: 'GET', path: '/api/admin/uploads/destinations' },
  { name: 'arrêt de tous les FFmpeg (cleanup-v2)', load: async () => (await import('@/app/api/cleanup-v2/route')).POST, method: 'POST', path: '/api/cleanup-v2' },
  { name: 'sous-titres écrits à côté de la vidéo', load: async () => (await import('@/app/api/subtitles/download/route')).POST, method: 'POST', path: '/api/subtitles/download', body: { filename: 'Film.mkv', outputPath: '/leon/media/films/Film.mkv' } },
]

/** Readings, allowed everywhere */
const ALLOWED: Case[] = [
  { name: 'état des conversions', load: async () => (await import('@/app/api/transcode/route')).GET, method: 'GET', path: '/api/transcode?quick=true' },
  { name: 'file des conversions', load: async () => (await import('@/app/api/admin/transcode-queue/route')).GET, method: 'GET', path: '/api/admin/transcode-queue' },
  { name: 'état de la recherche des fichiers oubliés', load: async () => (await import('@/app/api/admin/catch-up/route')).GET, method: 'GET', path: '/api/admin/catch-up' },
  { name: 'recherche TMDB de « Rattacher »', load: async () => (await import('@/app/api/import/route')).GET, method: 'GET', path: '/api/import?query=Alien' },
]

beforeEach(() => {
  state.admin = true
  state.touched = []
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe.each([
  ['absent', undefined],
  ['off', 'off'],
])('outside the NAS (switch %s)', (_label, value) => {
  beforeEach(() => {
    vi.stubEnv('LEON_BACKGROUND_JOBS', value as string)
    if (value === undefined) delete process.env.LEON_BACKGROUND_JOBS
  })

  it.each(REFUSED)('$method $path ($name) is refused before any work', async ({ load, method, path, body }) => {
    const handler = await load()
    const response = await handler(request(method, path, body), context)

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({
      success: false,
      error: 'Cette action ne fonctionne que sur le LEON du NAS.',
      code: 'nas-only',
    })
    expect(state.touched).toEqual([])
  })

  it.each(ALLOWED)('$method $path ($name) is still answered', async ({ load, method, path, body }) => {
    const handler = await load()
    const response = await handler(request(method, path, body), context)
    expect(response.status).not.toBe(503)
  })
})

describe('the access check comes first', () => {
  it.each(REFUSED)('$method $path answers 403 to a non-admin, not 503', async ({ load, method, path, body }) => {
    state.admin = false
    const handler = await load()
    const response = await handler(request(method, path, body), context)
    expect(response.status).toBe(403)
    expect(state.touched).toEqual([])
  })
})

describe('on the NAS (switch « on »)', () => {
  beforeEach(() => {
    vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
  })

  it.each(REFUSED)('$method $path goes past the guard', async ({ load, method, path, body }) => {
    const handler = await load()
    const response = await handler(request(method, path, body), context)
    expect(response.status).not.toBe(503)
    expect(state.touched.length).toBeGreaterThan(0)
  })
})
