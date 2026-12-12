/**
 * DISPONIBLE-1: available_at follows a title's life, through the real code
 * that marks it (lib/transcoding/db-sync.ts, lib/watcher/movie-importer.ts,
 * lib/availability-store.ts), with an in-memory database and real folders in
 * a temporary directory.
 *
 * - end of a conversion: the time is written;
 * - reconversion of a watchable title: the time stays;
 * - converted folder removed: no longer watchable, no time; converted again:
 *   a new time;
 * - synchronisation and import of a file already converted: the time is
 *   written; an old title hidden on purpose stays hidden (IMPORT-DÉFAUTS);
 * - before the migration: everything works as before, one warning, and the
 *   column is looked for again 10 minutes later.
 */

import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import { createFakeDatabase, type FakeDatabase } from '../fixtures/fake-postgrest'

const env = vi.hoisted(() => {
  const root = `${process.env.TMPDIR || '/tmp'}/leon-availability-${process.pid}-${Date.now()}`.replace(/\/+/g, '/')
  // Read at import time by lib/transcoded-dir.ts and lib/transcoding/types.ts
  process.env.TRANSCODED_DIR = `${root}/transcoded`
  process.env.MEDIA_DIR = `${root}/media/films`
  process.env.PCLOUD_SERIES_PATH = `${root}/media/series`
  return { root, transcoded: `${root}/transcoded`, films: `${root}/media/films`, series: `${root}/media/series` }
})

const fake = vi.hoisted(() => ({ db: null as FakeDatabase | null }))

vi.mock('@/lib/supabase', () => {
  const client = { from: (table: string) => fake.db!.from(table) }
  return { createSupabaseAdmin: () => client }
})
vi.mock('@/lib/cache-invalidation', () => ({ invalidateMediaCaches: () => undefined }))

import { mkdirSync, writeFileSync, rmSync } from 'fs'
import path from 'path'
import { markAsTranscoded, markAsNoLongerTranscoded, syncTranscodedStatus } from '@/lib/transcoding/db-sync'
import { forceMarkAsTranscoded } from '@/lib/watcher/movie-importer'
import {
  AVAILABILITY_RECHECK_MS,
  recordBecameAvailable,
  recordNoLongerAvailable,
  resetAvailabilityColumnState,
} from '@/lib/availability-store'

const DUNE = `${env.films}/Dune.mkv`
const EPISODE = `${env.series}/Severance/Saison 1/Severance S01E02.mkv`

const T0 = '2026-11-20T09:00:00.000Z'
const T1 = new Date('2026-12-10T15:00:00.000Z')
const T2 = new Date('2026-12-12T08:30:00.000Z')

let warn: ReturnType<typeof vi.spyOn>

function film(values: Record<string, unknown> = {}) {
  return { id: 'm1', title: 'Dune', pcloud_fileid: DUNE, created_at: '2026-12-01T10:00:00+00:00', is_transcoded: false, available_at: null, ...values }
}

function episode(values: Record<string, unknown> = {}) {
  return { id: 'e1', filepath: EPISODE, season_number: 1, episode_number: 2, created_at: '2026-12-01T10:00:00', is_transcoded: false, available_at: null, ...values }
}

/** A finished converted folder, as the transcoder leaves it. */
function finishedFolder(name: string, kind: 'movie' | 'episode' = 'movie') {
  const dir = kind === 'movie' ? path.join(env.transcoded, name) : path.join(env.transcoded, 'series', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'playlist.m3u8'), '#EXTM3U\n')
  writeFileSync(path.join(dir, '.done'), '2026-12-10T14:00:00.000Z')
  return dir
}

const row = (table: string, id: string) => fake.db!.tables[table].find((r) => r.id === id)!

beforeEach(() => {
  rmSync(env.root, { recursive: true, force: true })
  mkdirSync(env.transcoded, { recursive: true })
  fake.db = createFakeDatabase({ media: [film()], episodes: [episode()] })
  resetAvailabilityColumnState()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T1)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

afterAll(() => {
  rmSync(env.root, { recursive: true, force: true })
})

describe('end of a conversion', () => {
  it('writes the time a film becomes watchable', async () => {
    await expect(markAsTranscoded(DUNE)).resolves.toBe(true)
    expect(row('media', 'm1')).toMatchObject({ is_transcoded: true, available_at: T1.toISOString() })
  })

  it('writes the time of an episode, found by its exact path', async () => {
    await expect(markAsTranscoded(EPISODE)).resolves.toBe(true)
    expect(row('episodes', 'e1')).toMatchObject({ is_transcoded: true, available_at: T1.toISOString() })
  })

  it('writes the time of a film found by its file name only (fallback)', async () => {
    fake.db!.tables.media = [film({ pcloud_fileid: '/autre/chemin/Dune.mkv' })]
    await expect(markAsTranscoded(DUNE)).resolves.toBe(true)
    expect(row('media', 'm1').available_at).toBe(T1.toISOString())
  })

  it('touches nothing but is_transcoded and available_at', async () => {
    const before = { ...row('media', 'm1') }
    await markAsTranscoded(DUNE)
    expect(row('media', 'm1')).toEqual({ ...before, is_transcoded: true, available_at: T1.toISOString() })
  })
})

describe('reconversion of a title already watchable', () => {
  it('keeps the time it had', async () => {
    fake.db!.tables.media = [film({ is_transcoded: true, available_at: T0 })]
    await expect(markAsTranscoded(DUNE)).resolves.toBe(true)
    expect(row('media', 'm1')).toMatchObject({ is_transcoded: true, available_at: T0 })
  })

  it('keeps it for an episode too', async () => {
    fake.db!.tables.episodes = [episode({ is_transcoded: true, available_at: T0 })]
    await markAsTranscoded(EPISODE)
    expect(row('episodes', 'e1').available_at).toBe(T0)
  })
})

describe('converted folder removed, then converted again', () => {
  it('empties the time, then writes the new one', async () => {
    fake.db!.tables.media = [film({ is_transcoded: true, available_at: T0 })]

    await expect(markAsNoLongerTranscoded(DUNE)).resolves.toBe(1)
    expect(row('media', 'm1')).toMatchObject({ is_transcoded: false, available_at: null })

    vi.setSystemTime(T2)
    await markAsTranscoded(DUNE)
    expect(row('media', 'm1')).toMatchObject({ is_transcoded: true, available_at: T2.toISOString() })
  })

  it('changes nothing while another finished folder of the title is on disk', async () => {
    fake.db!.tables.media = [film({ is_transcoded: true, available_at: T0 })]
    finishedFolder('Dune')
    await expect(markAsNoLongerTranscoded(DUNE)).resolves.toBe(0)
    expect(row('media', 'm1')).toMatchObject({ is_transcoded: true, available_at: T0 })
  })

  it('only touches the row at that exact path', async () => {
    fake.db!.tables.media = [
      film({ is_transcoded: true, available_at: T0 }),
      film({ id: 'm2', title: 'Dune 2', pcloud_fileid: `${env.films}/Dune 2.mkv`, is_transcoded: true, available_at: T0 }),
    ]
    await markAsNoLongerTranscoded(DUNE)
    expect(row('media', 'm2')).toMatchObject({ is_transcoded: true, available_at: T0 })
  })
})

describe('synchronisation with the disk', () => {
  it('writes the time of a title whose finished folder it finds', async () => {
    finishedFolder('Dune')
    await expect(syncTranscodedStatus()).resolves.toBe(1)
    expect(row('media', 'm1')).toMatchObject({ is_transcoded: true, available_at: T1.toISOString() })
  })

  it('does the same for an episode', async () => {
    finishedFolder('Severance S01E02', 'episode')
    await syncTranscodedStatus()
    expect(row('episodes', 'e1')).toMatchObject({ is_transcoded: true, available_at: T1.toISOString() })
  })

  it('leaves an old title hidden on purpose hidden, film or episode (no more « Legacy fix »)', async () => {
    // Created before 2026-02-06, hidden while it is converted again: no finished folder on disk
    fake.db!.tables.media = [film({ created_at: '2026-01-10T10:00:00+00:00' })]
    fake.db!.tables.episodes = [episode({ created_at: '2026-01-10T10:00:00' })]
    await expect(syncTranscodedStatus()).resolves.toBe(0)
    expect(row('media', 'm1')).toMatchObject({ is_transcoded: false, available_at: null })
    expect(row('episodes', 'e1')).toMatchObject({ is_transcoded: false, available_at: null })
    expect(fake.db!.requests.filter((request) => request.kind === 'update')).toEqual([])
  })

  it('makes the old title watchable again once its new conversion is finished', async () => {
    fake.db!.tables.media = [film({ created_at: '2026-01-10T10:00:00+00:00' })]
    finishedFolder('Dune')
    await expect(syncTranscodedStatus()).resolves.toBe(1)
    expect(row('media', 'm1')).toMatchObject({ is_transcoded: true, available_at: T1.toISOString() })
  })
})

describe('import of a file already converted', () => {
  it('writes the time when the watcher marks it', async () => {
    await forceMarkAsTranscoded(DUNE)
    expect(row('media', 'm1')).toMatchObject({ is_transcoded: true, available_at: T1.toISOString() })
  })

  it('writes the time of a row inserted as already converted, found by its path', async () => {
    fake.db!.tables.media = [film({ is_transcoded: true })]
    await expect(recordBecameAvailable('media', { path: DUNE })).resolves.toBe(1)
    expect(row('media', 'm1').available_at).toBe(T1.toISOString())
  })

  it('never writes a time on a row that is not watchable', async () => {
    await expect(recordBecameAvailable('media', { path: DUNE })).resolves.toBe(0)
    expect(row('media', 'm1').available_at).toBeNull()
  })
})

describe('before the migration', () => {
  beforeEach(() => {
    fake.db!.missingColumns.add('available_at')
    for (const r of [...fake.db!.tables.media, ...fake.db!.tables.episodes]) delete r.available_at
  })

  it('still marks a converted film watchable, with a single warning', async () => {
    await expect(markAsTranscoded(DUNE)).resolves.toBe(true)
    await expect(markAsTranscoded(EPISODE)).resolves.toBe(true)
    expect(row('media', 'm1').is_transcoded).toBe(true)
    expect(row('media', 'm1')).not.toHaveProperty('available_at')
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('still hides a title whose folder was removed', async () => {
    fake.db!.tables.media = [film({ is_transcoded: true })]
    delete row('media', 'm1').available_at
    await expect(recordNoLongerAvailable('media', { path: DUNE })).resolves.toBe(1)
    expect(row('media', 'm1').is_transcoded).toBe(false)
  })

  it('does not ask the database again for 10 minutes, then picks the column up', async () => {
    await markAsTranscoded(DUNE)
    const asked = fake.db!.requests.filter((request) => request.values && 'available_at' in (request.values as object)).length

    fake.db!.tables.media.push(film({ id: 'm2', pcloud_fileid: `${env.films}/Heat.mkv` }))
    await markAsTranscoded(`${env.films}/Heat.mkv`)
    expect(fake.db!.requests.filter((request) => request.values && 'available_at' in (request.values as object)).length).toBe(asked)

    // The migration is applied; 10 minutes later the time is written again
    fake.db!.missingColumns.clear()
    fake.db!.tables.media.push(film({ id: 'm3', pcloud_fileid: `${env.films}/Alien.mkv`, available_at: null }))
    vi.setSystemTime(new Date(T1.getTime() + AVAILABILITY_RECHECK_MS))
    await markAsTranscoded(`${env.films}/Alien.mkv`)
    expect(row('media', 'm3').available_at).toBe(new Date(T1.getTime() + AVAILABILITY_RECHECK_MS).toISOString())
  })
})
