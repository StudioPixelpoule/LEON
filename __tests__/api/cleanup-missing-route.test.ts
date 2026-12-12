/**
 * /api/admin/cleanup-missing (ADMIN-6D): the removal only touches the films
 * of the preview, keeps those whose file came back, and refuses to act,
 * removing nothing, when the films folder cannot be read or is empty, or
 * when too many films look missing. The disk and the database are simulated.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const state = vi.hoisted(() => ({
  films: [] as Array<{ id: string; title: string; pcloud_fileid: string | null }>,
  /** Paths that exist on the simulated disk */
  files: new Set<string>(),
  /** What reading the films folder gives; an Error is thrown */
  folder: ['Dune.mkv'] as string[] | Error,
  deleted: [] as string[][],
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => ({ user: { id: 'admin-id', email: 'admin@example.test' }, error: null }),
  authErrorResponse: (message: string, status: number) => new Response(JSON.stringify({ error: message }), { status }),
}))

vi.mock('@/lib/cache-invalidation', () => ({ invalidateMediaCaches: () => {} }))

vi.mock('fs/promises', () => {
  const api = {
    readdir: async () => {
      if (state.folder instanceof Error) throw state.folder
      return state.folder
    },
    access: async (path: string) => {
      if (!state.files.has(path)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    },
  }
  return { default: api, ...api }
})

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({ order: async () => ({ data: state.films, error: null }) }),
      delete: () => ({
        in: async (_column: string, ids: string[]) => {
          state.deleted.push(ids)
          return { error: null }
        },
      }),
    }),
  }),
}))

const URL_BASE = 'http://localhost/api/admin/cleanup-missing'

async function preview() {
  const { GET } = await import('@/app/api/admin/cleanup-missing/route')
  const response = await GET(new NextRequest(URL_BASE))
  return { status: response.status, json: await response.json() }
}

async function remove(body: unknown) {
  const { POST } = await import('@/app/api/admin/cleanup-missing/route')
  const response = await POST(new NextRequest(URL_BASE, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  }))
  return { status: response.status, json: await response.json() }
}

/** A catalogue of `count` films, all on the disk */
function catalogue(count: number) {
  state.films = Array.from({ length: count }, (_, index) => ({
    id: ID(index + 1),
    title: `Film ${index + 1}`,
    pcloud_fileid: `/leon/media/films/Film ${index + 1}.mkv`,
  }))
  state.files = new Set(state.films.map((film) => film.pcloud_fileid as string))
}

function lose(...numbers: number[]) {
  for (const n of numbers) state.files.delete(`/leon/media/films/Film ${n}.mkv`)
}

// These routes act only on LEON of the NAS (lib/nas-only.ts): these tests stand on it
beforeEach(() => {
  vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('/api/admin/cleanup-missing', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    catalogue(100)
    state.folder = ['Film 1.mkv', '@eaDir']
    state.deleted = []
  })

  it('previews the films whose file is missing, with their ids, and removes nothing', async () => {
    lose(3, 7)
    const { status, json } = await preview()
    expect(status).toBe(200)
    expect(json.success).toBe(true)
    expect(json.result.checked).toBe(100)
    expect(json.result.missing).toBe(2)
    expect(json.result.details.map((detail: { id: string; title: string }) => [detail.id, detail.title]))
      .toEqual([[ID(3), 'Film 3'], [ID(7), 'Film 7']])
    expect(state.deleted).toEqual([])
  })

  it('removes the films of the preview only, never another missing film', async () => {
    lose(3, 7)
    // Film 7 disappeared after the preview: it was not in it
    const { status, json } = await remove({ ids: [ID(3)] })
    expect(status).toBe(200)
    expect(state.deleted).toEqual([[ID(3)]])
    expect(json.result.deleted).toBe(1)
    expect(json.result.kept).toBe(0)
  })

  it('keeps and reports a film of the preview whose file came back', async () => {
    lose(3)
    const { json } = await remove({ ids: [ID(3), ID(5)] })
    expect(state.deleted).toEqual([[ID(3)]])
    expect(json.result.deleted).toBe(1)
    expect(json.result.kept).toBe(1)
    expect(json.result.details).toContainEqual(expect.objectContaining({ id: ID(5), title: 'Film 5', status: 'kept' }))
  })

  it('finds a file whose accents are written in two characters on the disk', async () => {
    state.films.push({ id: ID(200), title: 'Kiki', pcloud_fileid: '/leon/media/films/Kiki la petite sorcière.mkv' })
    state.files.add('/leon/media/films/Kiki la petite sorcière.mkv'.normalize('NFD'))
    const { json } = await preview()
    expect(json.result.missing).toBe(0)
  })

  it('removes nothing without a list of ids', async () => {
    lose(3)
    for (const body of [{}, { ids: [] }, { ids: ['not-an-id'] }, { ids: 'all' }]) {
      const { status } = await remove(body)
      expect(status).toBe(400)
    }
    expect(state.deleted).toEqual([])
  })

  it('refuses the preview and the removal when the films folder cannot be read', async () => {
    lose(3)
    state.folder = new Error('EIO')
    const shown = await preview()
    expect(shown.status).toBe(409)
    expect(shown.json).toMatchObject({ success: false, refused: 'folder' })
    expect(shown.json.error).toContain('illisible')

    const removal = await remove({ ids: [ID(3)] })
    expect(removal.status).toBe(409)
    expect(removal.json.refused).toBe('folder')
    expect(state.deleted).toEqual([])
  })

  it('refuses when the films folder is empty (system entries do not count)', async () => {
    lose(3)
    state.folder = ['.DS_Store', '@eaDir', '#recycle']
    const removal = await remove({ ids: [ID(3)] })
    expect(removal.status).toBe(409)
    expect(removal.json.refused).toBe('folder')
    expect(removal.json.error).toContain('vide')
    expect(state.deleted).toEqual([])
  })

  it('refuses when the missing films exceed the share of the catalogue', async () => {
    // 11 films out of 100: over 10 %
    const lost = Array.from({ length: 11 }, (_, index) => index + 1)
    lose(...lost)
    const shown = await preview()
    expect(shown.status).toBe(409)
    expect(shown.json.refused).toBe('threshold')
    expect(shown.json.error).toContain('11 films semblent disparus sur 100 films vérifiés')

    const removal = await remove({ ids: lost.map(ID) })
    expect(removal.status).toBe(409)
    expect(state.deleted).toEqual([])
  })

  it('accepts exactly 10 % of the catalogue', async () => {
    const lost = Array.from({ length: 10 }, (_, index) => index + 1)
    lose(...lost)
    const removal = await remove({ ids: lost.map(ID) })
    expect(removal.status).toBe(200)
    expect(removal.json.result.deleted).toBe(10)
  })

  it('refuses more than 25 films, whatever the size of the catalogue', async () => {
    catalogue(1000)
    const lost = Array.from({ length: 26 }, (_, index) => index + 1)
    lose(...lost)
    const removal = await remove({ ids: lost.map(ID) })
    expect(removal.status).toBe(409)
    expect(removal.json.refused).toBe('threshold')
    expect(state.deleted).toEqual([])
  })

  it('keeps POST ?dryRun=true a simulation', async () => {
    lose(3)
    const { POST } = await import('@/app/api/admin/cleanup-missing/route')
    const response = await POST(new NextRequest(`${URL_BASE}?dryRun=true`, { method: 'POST' }))
    const json = await response.json()
    expect(json.dryRun).toBe(true)
    expect(json.result.missing).toBe(1)
    expect(state.deleted).toEqual([])
  })
})
