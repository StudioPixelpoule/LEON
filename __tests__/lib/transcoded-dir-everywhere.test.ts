/**
 * Every place that looks for the transcoded folder of an existing media goes
 * through lib/transcoded-dir.ts, under each Unicode form of the name.
 *
 * Real folders in a temporary directory. The folder names derived from the
 * NFC and NFD forms differ by more than their form ("sorcière" against
 * "sorcie_re"), so these tests mean the same on a Mac and on Linux.
 */

import { describe, it, expect, vi, beforeEach, afterAll, afterEach } from 'vitest'

const env = vi.hoisted(() => {
  const root = `${process.env.TMPDIR || '/tmp'}/leon-transcoded-dir-${process.pid}-${Date.now()}`.replace(/\/+/g, '/')
  // Read at import time by lib/transcoded-dir.ts, lib/transcoding/types.ts and lib/path-validator.ts
  process.env.TRANSCODED_DIR = `${root}/transcoded`
  process.env.MEDIA_DIR = `${root}/media/films`
  process.env.PCLOUD_SERIES_PATH = `${root}/media/series`
  process.env.MEDIA_ROOT = `${root}/media`
  return {
    root,
    transcoded: `${root}/transcoded`,
    films: `${root}/media/films`,
    series: `${root}/media/series`,
  }
})

/** What the fake database answers, and the updates it received. */
const db = vi.hoisted(() => ({
  media: null as Record<string, unknown> | null,
  series: null as Record<string, unknown> | null,
  episodes: [] as Array<Record<string, unknown>>,
  untranscodedMedia: [] as Array<Record<string, unknown>>,
  untranscodedEpisodes: [] as Array<Record<string, unknown>>,
  updates: [] as Array<{ table: string; values: unknown; id: unknown }>,
}))

interface Operation {
  name: string
  args: unknown[]
}

vi.mock('@/lib/supabase', () => {
  function answer(table: string, operations: Operation[]): Record<string, unknown> {
    const has = (name: string): boolean => operations.some((operation) => operation.name === name)
    if (has('single')) return { data: table === 'series' ? db.series : db.media, error: null }
    if (has('update')) {
      const values = operations.find((operation) => operation.name === 'update')?.args[0]
      const id = operations.find((operation) => operation.name === 'eq')?.args[1]
      db.updates.push({ table, values, id })
      return { data: [], error: null }
    }
    if (has('delete') || has('lt')) return { data: [], error: null, count: 0 }
    const filteredOnStatus = operations.some((operation) => operation.name === 'eq' && operation.args[0] === 'is_transcoded')
    if (table === 'media' && filteredOnStatus) return { data: db.untranscodedMedia, error: null }
    if (table === 'episodes' && filteredOnStatus) return { data: db.untranscodedEpisodes, error: null }
    if (table === 'episodes') return { data: db.episodes, error: null }
    return { data: [], error: null, count: 0 }
  }

  function from(table: string): unknown {
    const operations: Operation[] = []
    const builder: unknown = new Proxy({}, {
      get(_target, property) {
        if (property === 'then') {
          return (resolve: (value: unknown) => void, reject: (reason: unknown) => void) =>
            Promise.resolve(answer(table, operations)).then(resolve, reject)
        }
        if (property === 'single') {
          return () => Promise.resolve(answer(table, [...operations, { name: 'single', args: [] }]))
        }
        return (...args: unknown[]) => {
          operations.push({ name: String(property), args })
          return builder
        }
      },
    })
    return builder
  }

  const client = { from }
  return { createSupabaseAdmin: () => client }
})

vi.mock('@/lib/cache-invalidation', () => ({ invalidateMediaCaches: () => undefined }))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => ({ user: { id: 'admin', email: 'admin@example.test' }, error: null }),
  requireAuth: async () => ({ user: { id: 'admin', email: 'admin@example.test' }, error: null }),
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

import { mkdirSync, writeFileSync, existsSync, rmSync } from 'fs'
import path from 'path'
import { NextRequest } from 'next/server'
import { transcodedDirName, findTranscodedDir, findTranscodedDirs, transcodedDirCandidates } from '@/lib/transcoded-dir'
import { getOutputDir } from '@/lib/transcoding/media-scanner'
import { addToQueue, type QueueContext } from '@/lib/transcoding/queue-manager'
import { syncTranscodedStatus } from '@/lib/transcoding/db-sync'
import { TranscodingService } from '@/lib/transcoding/transcoding-service'
import type { TranscodeJob } from '@/lib/transcoding/types'
import { DELETE as deleteMedia, GET as previewDelete } from '@/app/api/admin/delete-media/route'

vi.spyOn(console, 'log').mockImplementation(() => undefined)
vi.spyOn(console, 'warn').mockImplementation(() => undefined)
vi.spyOn(console, 'error').mockImplementation(() => undefined)

// Written with escapes so that no editor can silently change the form
const E_GRAVE_NFC = 'è' // "è" as one character
const E_GRAVE_NFD = 'è' // "e" followed by a combining grave accent
const E_ACUTE_NFC = 'é'
const E_ACUTE_NFD = 'é'

interface Case {
  label: string
  kind: 'movie' | 'episode'
  /** Source path as it reaches the code. */
  requested: string
  /** The only transcoded folder on disk, named from the other form. */
  folder: string
}

const filmNfc = (): string => `${env.films}/Kiki la petite sorci${E_GRAVE_NFC}re.mkv`
const filmNfd = (): string => `${env.films}/Kiki la petite sorci${E_GRAVE_NFD}re.mkv`
const episodeNfc = (): string => `${env.series}/Les Cit${E_ACUTE_NFC}s/Les Cit${E_ACUTE_NFC}s S01E02.mkv`
const episodeNfd = (): string => `${env.series}/Les Cit${E_ACUTE_NFD}s/Les Cit${E_ACUTE_NFD}s S01E02.mkv`

const CASES: Case[] = [
  {
    label: 'film, path in NFC, folder named from NFD',
    kind: 'movie',
    requested: filmNfc(),
    folder: `${env.transcoded}/Kiki la petite sorcie_re`,
  },
  {
    label: 'film, path in NFD, folder named from NFC',
    kind: 'movie',
    requested: filmNfd(),
    folder: `${env.transcoded}/Kiki la petite sorci${E_GRAVE_NFC}re`,
  },
  {
    label: 'episode, path in NFC, folder named from NFD',
    kind: 'episode',
    requested: episodeNfc(),
    folder: `${env.transcoded}/series/Les Cite_s S01E02`,
  },
  {
    label: 'episode, path in NFD, folder named from NFC',
    kind: 'episode',
    requested: episodeNfd(),
    folder: `${env.transcoded}/series/Les Cit${E_ACUTE_NFC}s S01E02`,
  },
]

/** A finished transcode: playlists and the .done marker. */
function addFinished(dir: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'playlist.m3u8'), '#EXTM3U\n#EXT-X-ENDLIST\n')
  writeFileSync(path.join(dir, '.done'), new Date().toISOString())
}

/** A transcode that was interrupted. */
function addInterrupted(dir: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, '.transcoding'), new Date().toISOString())
}

function addSource(filepath: string): void {
  mkdirSync(path.dirname(filepath), { recursive: true })
  writeFileSync(filepath, 'source')
}

function queueContext(): QueueContext & { queue: TranscodeJob[] } {
  return { queue: [], activeJobs: new Map(), completedJobs: [], saveState: async () => undefined }
}

/** The service without its constructor: no state file, no timers, no watcher. */
function service(): TranscodingService {
  const instance = Object.create(TranscodingService.prototype) as TranscodingService
  Object.assign(instance, queueContext())
  return instance
}

function adminRequest(method: 'GET' | 'DELETE', parameters: Record<string, string>): NextRequest {
  const url = new URL('http://localhost/api/admin/delete-media')
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value)
  return new NextRequest(url, { method })
}

/** Point the fake database at one media of the case. */
function storeInDatabase(testCase: Case): void {
  if (testCase.kind === 'movie') {
    db.media = { id: 'movie-1', title: 'Kiki', pcloud_fileid: testCase.requested }
  } else {
    db.series = { id: 'series-1', title: 'Les Cités' }
    db.episodes = [{ id: 'episode-1', title: 'S01E02', filepath: testCase.requested }]
  }
}

// These routes act only on LEON of the NAS (lib/nas-only.ts): these tests stand on it
beforeEach(() => {
  vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

beforeEach(() => {
  rmSync(env.root, { recursive: true, force: true })
  mkdirSync(env.transcoded, { recursive: true })
  mkdirSync(env.films, { recursive: true })
  mkdirSync(env.series, { recursive: true })
  db.media = null
  db.series = null
  db.episodes = []
  db.untranscodedMedia = []
  db.untranscodedEpisodes = []
  db.updates = []
})

afterAll(() => {
  rmSync(env.root, { recursive: true, force: true })
})

describe.each(CASES)('$label', (testCase) => {
  it('finds the folder under the other form', () => {
    addFinished(testCase.folder)
    expect(findTranscodedDir(testCase.requested, { kind: testCase.kind })).toBe(testCase.folder)
  })

  it('is not queued again by addToQueue', async () => {
    addFinished(testCase.folder)
    const ctx = queueContext()

    await expect(addToQueue(ctx, testCase.requested)).resolves.toBeNull()
    expect(ctx.queue).toHaveLength(0)
  })

  it('is not queued again by scanAndQueue', async () => {
    addSource(testCase.requested)
    addFinished(testCase.folder)
    const instance = service()

    await expect(instance.scanAndQueue()).resolves.toBe(0)
    expect(instance.getQueue()).toHaveLength(0)
  })

  it('is marked transcoded by the disk sync', async () => {
    addFinished(testCase.folder)
    if (testCase.kind === 'movie') {
      db.untranscodedMedia = [{ id: 'movie-1', title: 'Kiki', pcloud_fileid: testCase.requested }]
    } else {
      db.untranscodedEpisodes = [{ id: 'episode-1', filepath: testCase.requested, season_number: 1, episode_number: 2 }]
    }

    await expect(syncTranscodedStatus()).resolves.toBe(1)
    const table = testCase.kind === 'movie' ? 'media' : 'episodes'
    expect(db.updates).toEqual([
      { table, values: { is_transcoded: true }, id: testCase.kind === 'movie' ? 'movie-1' : 'episode-1' },
      // DISPONIBLE-1: watchable from now on (the fake database keeps the first eq filter as « id »)
      expect.objectContaining({ table, values: { available_at: expect.any(String) } }),
    ])
  })

  it('is found by getTranscodedPath', async () => {
    addFinished(testCase.folder)
    await expect(service().getTranscodedPath(testCase.requested)).resolves.toBe(path.join(testCase.folder, 'playlist.m3u8'))
  })

  it('is removed by cleanupTranscoded', async () => {
    addFinished(testCase.folder)
    await expect(service().cleanupTranscoded(testCase.requested)).resolves.toBe(true)
    expect(existsSync(testCase.folder)).toBe(false)
  })

  it('is announced by the delete preview', async () => {
    addFinished(testCase.folder)
    storeInDatabase(testCase)
    const response = await previewDelete(adminRequest('GET', {
      id: testCase.kind === 'movie' ? 'movie-1' : 'series-1',
      type: testCase.kind === 'movie' ? 'movie' : 'series',
    }))
    const body: { preview: { hasTranscoded: boolean; transcodedEpisodesCount?: number } } = await response.json()

    expect(response.status).toBe(200)
    expect(body.preview.hasTranscoded).toBe(true)
    if (testCase.kind === 'episode') expect(body.preview.transcodedEpisodesCount).toBe(1)
  })

  it('is removed by delete-media', async () => {
    addFinished(testCase.folder)
    storeInDatabase(testCase)
    const response = await deleteMedia(adminRequest('DELETE', {
      id: testCase.kind === 'movie' ? 'movie-1' : 'series-1',
      type: testCase.kind === 'movie' ? 'movie' : 'series',
    }))
    const body: { result: { deleted: { transcodedFiles: boolean } } } = await response.json()

    expect(body.result.deleted.transcodedFiles).toBe(true)
    expect(existsSync(testCase.folder)).toBe(false)
  })
})

describe('isAlreadyTranscoded keeps its rule on the folder found', () => {
  it('queues a media whose only folder under the other form was interrupted, at the usual output folder', async () => {
    const [testCase] = CASES
    addInterrupted(testCase.folder)
    const ctx = queueContext()

    const job = await addToQueue(ctx, testCase.requested)

    expect(job?.outputDir).toBe(getOutputDir(testCase.requested))
    expect(job?.outputDir).toBe(`${env.transcoded}/Kiki la petite sorci${E_GRAVE_NFC}re`)
    expect(ctx.queue).toHaveLength(1)
  })

  it('does not mark a media whose folder is interrupted', async () => {
    const [testCase] = CASES
    addInterrupted(testCase.folder)
    db.untranscodedMedia = [{ id: 'movie-1', title: 'Kiki', pcloud_fileid: testCase.requested }]

    await expect(syncTranscodedStatus()).resolves.toBe(0)
    expect(db.updates).toEqual([])
  })

  it('keeps the finished folder when the other form has an interrupted one', async () => {
    const [testCase] = CASES
    addInterrupted(`${env.transcoded}/Kiki la petite sorci${E_GRAVE_NFC}re`)
    addFinished(testCase.folder)

    await expect(service().getTranscodedPath(testCase.requested)).resolves.toBe(path.join(testCase.folder, 'playlist.m3u8'))
  })
})

describe('a film and an episode never reach into each other\'s location', () => {
  it('deleting a film never touches series/', async () => {
    const film = `${env.films}/Alien.mkv`
    addFinished(`${env.transcoded}/series/Alien`)
    db.media = { id: 'movie-1', title: 'Alien', pcloud_fileid: film }

    const response = await deleteMedia(adminRequest('DELETE', { id: 'movie-1', type: 'movie' }))
    const body: { result: { deleted: { transcodedFiles: boolean } } } = await response.json()

    expect(body.result.deleted.transcodedFiles).toBe(false)
    expect(existsSync(`${env.transcoded}/series/Alien`)).toBe(true)
  })

  it('the film preview ignores series/', async () => {
    addFinished(`${env.transcoded}/series/Alien`)
    db.media = { id: 'movie-1', title: 'Alien', pcloud_fileid: `${env.films}/Alien.mkv` }

    const response = await previewDelete(adminRequest('GET', { id: 'movie-1', type: 'movie' }))
    const body: { preview: { hasTranscoded: boolean } } = await response.json()

    expect(body.preview.hasTranscoded).toBe(false)
  })

  it('deleting a series never touches the root', async () => {
    const episode = `${env.series}/Show/Show S01E01.mkv`
    addFinished(`${env.transcoded}/Show S01E01`)
    db.series = { id: 'series-1', title: 'Show' }
    db.episodes = [{ id: 'episode-1', title: 'Pilot', filepath: episode }]

    await deleteMedia(adminRequest('DELETE', { id: 'series-1', type: 'series' }))

    expect(existsSync(`${env.transcoded}/Show S01E01`)).toBe(true)
  })

  it('the series preview counts only the episodes with a folder', async () => {
    addFinished(`${env.transcoded}/series/Show S01E01`)
    db.series = { id: 'series-1', title: 'Show' }
    db.episodes = [
      { id: 'episode-1', filepath: `${env.series}/Show/Show S01E01.mkv` },
      { id: 'episode-2', filepath: `${env.series}/Show/Show S01E02.mkv` },
    ]

    const response = await previewDelete(adminRequest('GET', { id: 'series-1', type: 'series' }))
    const body: { preview: { hasTranscoded: boolean; transcodedEpisodesCount: number; episodes: number } } = await response.json()

    expect(body.preview.episodes).toBe(2)
    expect(body.preview.transcodedEpisodesCount).toBe(1)
    expect(body.preview.hasTranscoded).toBe(true)
  })

  it('findTranscodedDir with a kind only tries that location', () => {
    expect(transcodedDirCandidates(`${env.films}/Alien.mkv`, { kind: 'movie' })).toEqual([`${env.transcoded}/Alien`])
    expect(transcodedDirCandidates(`${env.films}/Alien.mkv`, { kind: 'episode' })).toEqual([`${env.transcoded}/series/Alien`])
  })
})

describe('cleanupTranscoded without a folder', () => {
  it('removes nothing and says so', async () => {
    addFinished(`${env.transcoded}/Other film`)
    addFinished(`${env.transcoded}/series/Alien`)

    await expect(service().cleanupTranscoded(`${env.films}/Alien.mkv`)).resolves.toBe(true)
    expect(existsSync(`${env.transcoded}/Other film`)).toBe(true)
    expect(existsSync(`${env.transcoded}/series/Alien`)).toBe(true)
    expect(existsSync(env.transcoded)).toBe(true)
  })

  it('only removes the folder found, not the other form', async () => {
    const [testCase] = CASES
    const otherForm = `${env.transcoded}/Kiki la petite sorci${E_GRAVE_NFC}re`
    addFinished(otherForm)
    addFinished(testCase.folder)

    await service().cleanupTranscoded(testCase.requested)

    expect(findTranscodedDirs(testCase.requested)).toHaveLength(1)
  })
})

describe('getOutputDir: unchanged for new transcodes', () => {
  /** The rule as it was written in getOutputDir before it was shared. */
  function legacyOutputDir(filepath: string): string {
    const filename = path.basename(filepath, path.extname(filepath))
    const safeName = filename.replace(/[^a-zA-Z0-9àâäéèêëïîôùûüç\s\-_.()[\]]/gi, '_')
    const isSeriesEpisode = /S\d{1,2}E\d{1,2}/i.test(filename)
    if (isSeriesEpisode || filepath.includes(env.series)) {
      return path.join(env.transcoded, 'series', safeName)
    }
    return path.join(env.transcoded, safeName)
  }

  const NAMES: Array<[string, string]> = [
    [`${env.films}/Alien (1979).mkv`, 'Alien (1979)'],
    [`${env.films}/Am${E_ACUTE_NFC}lie.mkv`, `Am${E_ACUTE_NFC}lie`],
    [`${env.films}/Am${E_ACUTE_NFD}lie.mkv`, 'Ame_lie'],
    [`${env.films}/Le Seigneur des Anneaux - La Communaut${E_ACUTE_NFC} de l'Anneau.mkv`, `Le Seigneur des Anneaux - La Communaut${E_ACUTE_NFC} de l_Anneau`],
    [`${env.films}/Spider-Man: No Way Home.mp4`, 'Spider-Man_ No Way Home'],
    [`${env.films}/Kiki la petite sorci${E_GRAVE_NFC}re.mkv`, `Kiki la petite sorci${E_GRAVE_NFC}re`],
    [`${env.films}/Kiki la petite sorci${E_GRAVE_NFD}re.mkv`, 'Kiki la petite sorcie_re'],
    [`${env.films}/Œdipe.mkv`, '_dipe'],
    [`${env.films}/Noël à Paris [1080p].mkv`, 'Noël à Paris [1080p]'],
    [`${env.films}/Ça.mkv`, 'Ça'],
    [`${env.films}/L’Été dernier.avi`, 'L_Été dernier'],
  ]

  const EPISODES: Array<[string, string]> = [
    [`${env.series}/Breaking Bad/Breaking Bad S05E14.mkv`, 'Breaking Bad S05E14'],
    [`${env.series}/Les Cit${E_ACUTE_NFC}s/Les Cit${E_ACUTE_NFC}s S01E02.mkv`, `Les Cit${E_ACUTE_NFC}s S01E02`],
    [`${env.series}/Les Cit${E_GRAVE_NFD}s/Les Cit${E_GRAVE_NFD}s S01E02.mkv`, 'Les Cite_s S01E02'],
    // Under the series folder without SxxExx in its name
    [`${env.series}/Show/Pilot.mkv`, 'Pilot'],
    // SxxExx in the name, outside the series folder
    [`${env.films}/Something S01E01.mkv`, 'Something S01E01'],
  ]

  it.each(NAMES)('film %s', (filepath, name) => {
    expect(getOutputDir(filepath)).toBe(`${env.transcoded}/${name}`)
    expect(getOutputDir(filepath)).toBe(legacyOutputDir(filepath))
  })

  it.each(EPISODES)('episode %s', (filepath, name) => {
    expect(getOutputDir(filepath)).toBe(`${env.transcoded}/series/${name}`)
    expect(getOutputDir(filepath)).toBe(legacyOutputDir(filepath))
  })

  it('shares its naming rule with lib/transcoded-dir.ts', () => {
    for (const [filepath, name] of [...NAMES, ...EPISODES]) {
      expect(transcodedDirName(filepath)).toBe(name)
    }
  })

  it('a new transcode with no existing folder writes to getOutputDir', async () => {
    const ctx = queueContext()
    const filepath = `${env.films}/Am${E_ACUTE_NFD}lie.mkv`

    const job = await addToQueue(ctx, filepath)

    expect(job?.outputDir).toBe(`${env.transcoded}/Ame_lie`)
  })
})
