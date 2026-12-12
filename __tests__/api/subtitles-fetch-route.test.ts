/**
 * GET /api/subtitles/fetch (SOUS-TITRES-SÛRS): the downloaded subtitle is
 * written only next to a video that exists and belongs to the catalogue, in
 * the films or series folder, under a name the server builds. Refused outside
 * the NAS, under /Volumes and under /tmp.
 *
 * The films and series folders are real folders under node_modules/.cache
 * (not under the system temporary folder, which is /tmp on Linux and is
 * refused by the route). OpenSubtitles is replaced by a fake `fetch`.
 */

import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { NextRequest } from 'next/server'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'fs'
import path from 'path'

const env = await vi.hoisted(async () => {
  const { mkdirSync, mkdtempSync } = await import('fs')
  const { join } = await import('path')
  const cache = join(process.cwd(), 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const root = mkdtempSync(join(cache, 'leon-subtitles-test-'))
  const filmsDir = join(root, 'films')
  const seriesDir = join(root, 'series')
  process.env.PCLOUD_LOCAL_PATH = filmsDir
  process.env.PCLOUD_SERIES_PATH = seriesDir
  process.env.OPENSUBTITLES_API_KEY = 'test-key'
  return {
    root,
    filmsDir,
    seriesDir,
    films: [] as string[],
    episodes: [] as string[],
    databaseReads: 0,
  }
})

vi.mock('@/lib/api-auth', () => ({
  requireAuth: async () => ({ user: { id: 'member-1', email: 'member@example.test' }, error: null }),
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    from: (table: string) => ({
      select: () => ({
        in: (_column: string, values: string[]) => ({
          limit: async () => {
            env.databaseReads++
            if (table === 'media') {
              return { data: env.films.filter(p => values.includes(p)).map(p => ({ pcloud_fileid: p, tmdb_id: null })), error: null }
            }
            if (table === 'episodes') {
              return { data: env.episodes.filter(p => values.includes(p)).map(p => ({ filepath: p })), error: null }
            }
            throw new Error(`unexpected table ${table}`)
          },
        }),
        // findTmdbId (title search): nothing found
        ilike: () => ({ not: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
      }),
    }),
  }),
}))

const SRT = '1\n00:00:01,000 --> 00:00:02,500\nBonjour, ceci est un sous-titre de test.\n\n2\n00:00:03,000 --> 00:00:04,000\nAu revoir.\n'

const fetchMock = vi.fn(async (input: string | URL) => {
  const url = String(input)
  if (url.includes('/subtitles?')) {
    return Response.json({ data: [{ attributes: { release: 'Test', files: [{ file_id: 42 }] } }] })
  }
  if (url.endsWith('/download')) {
    return Response.json({ link: 'https://dl.example.test/sub.srt', remaining: 10 })
  }
  if (url === 'https://dl.example.test/sub.srt') {
    return new Response(SRT)
  }
  throw new Error(`unexpected fetch ${url}`)
})
vi.stubGlobal('fetch', fetchMock)

const { GET } = await import('@/app/api/subtitles/fetch/route')

const call = (filepath: string, query = '&lang=fr') =>
  GET(new NextRequest(`http://localhost:3000/api/subtitles/fetch?path=${encodeURIComponent(filepath)}${query}`))

function filesIn(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).sort() : []
}

const FILM = () => path.join(env.filmsDir, 'Le Film (2020)', 'Le Film (2020).mkv')
const EPISODE = () => path.join(env.seriesDir, 'La Série', 'Saison 1', 'La Série S01E01.mkv')

beforeEach(() => {
  rmSync(env.filmsDir, { recursive: true, force: true })
  rmSync(env.seriesDir, { recursive: true, force: true })
  mkdirSync(path.dirname(FILM()), { recursive: true })
  mkdirSync(path.dirname(EPISODE()), { recursive: true })
  env.films = []
  env.episodes = []
  env.databaseReads = 0
  fetchMock.mockClear()
  process.env.LEON_BACKGROUND_JOBS = 'on'
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterAll(() => {
  rmSync(env.root, { recursive: true, force: true })
  delete process.env.LEON_BACKGROUND_JOBS
})

describe('GET /api/subtitles/fetch', () => {
  it('writes the subtitle next to a film of the catalogue, under a name the server builds', async () => {
    writeFileSync(FILM(), 'video')
    env.films = [FILM()]

    const response = await call(FILM())

    expect(response.status).toBe(200)
    expect(await response.text()).toMatch(/^WEBVTT/)
    expect(filesIn(path.dirname(FILM()))).toEqual(['Le Film (2020).fr.srt', 'Le Film (2020).mkv'])
  })

  it('writes the forced subtitle of an episode of the catalogue next to it', async () => {
    writeFileSync(EPISODE(), 'video')
    env.episodes = [EPISODE()]

    const response = await call(EPISODE(), '&lang=fr&forced=true')

    expect(response.status).toBe(200)
    expect(filesIn(path.dirname(EPISODE()))).toEqual(['La Série S01E01.fr.forced.srt', 'La Série S01E01.mkv'])
  })

  it('finds the film under the other Unicode form of its name', async () => {
    const nfd = path.join(env.filmsDir, 'Été'.normalize('NFD'), 'Été.mkv'.normalize('NFD'))
    mkdirSync(path.dirname(nfd), { recursive: true })
    writeFileSync(nfd, 'video')
    env.films = [nfd]

    const response = await call(nfd.normalize('NFC'))

    expect(response.status).toBe(200)
  })

  it('refuses a video that is not in the catalogue, and writes nothing', async () => {
    writeFileSync(FILM(), 'video')

    const response = await call(FILM())

    expect(response.status).toBe(404)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(filesIn(path.dirname(FILM()))).toEqual(['Le Film (2020).mkv'])
  })

  it('refuses a film of the catalogue whose video is missing, and writes nothing', async () => {
    env.films = [FILM()]

    const response = await call(FILM())

    expect(response.status).toBe(404)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(filesIn(path.dirname(FILM()))).toEqual([])
  })

  it('refuses a folder named like a video', async () => {
    mkdirSync(FILM(), { recursive: true })
    env.films = [FILM()]

    const response = await call(FILM())

    expect(response.status).toBe(404)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    '/Volumes/NAS/films/Film.mkv',
    '/tmp/leon-hls/Film.mkv',
    '/tmp/Film.mkv',
    '/leon/transcoded/Film.mkv',
    '/etc/passwd',
  ])('refuses %s before reading the catalogue', async (target) => {
    env.films = [target]

    const response = await call(target)

    expect(response.status).toBe(403)
    expect(env.databaseReads).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a path that leaves the films folder', async () => {
    const escaping = path.join(env.filmsDir, '..', 'elsewhere', 'Film.mkv')

    const response = await call(`${env.filmsDir}/../elsewhere/Film.mkv`)

    expect(response.status).toBe(403)
    expect(env.databaseReads).toBe(0)
    expect(existsSync(path.dirname(escaping))).toBe(false)
  })

  it('refuses an unknown language', async () => {
    writeFileSync(FILM(), 'video')
    env.films = [FILM()]

    const response = await call(FILM(), '&lang=xx')

    expect(response.status).toBe(400)
    expect(filesIn(path.dirname(FILM()))).toEqual(['Le Film (2020).mkv'])
  })

  it('is refused outside the NAS', async () => {
    delete process.env.LEON_BACKGROUND_JOBS
    writeFileSync(FILM(), 'video')
    env.films = [FILM()]

    const response = await call(FILM())

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ code: 'nas-only' })
    expect(env.databaseReads).toBe(0)
    expect(filesIn(path.dirname(FILM()))).toEqual(['Le Film (2020).mkv'])
  })
})
