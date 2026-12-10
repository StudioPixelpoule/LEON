/**
 * DISPONIBLE-1: filling available_at for the titles already watchable
 * (lib/availability-backfill.ts).
 *
 * - the time comes from the disk (end of the conversion), else from the
 *   arrival, never before the arrival;
 * - only empty times of watchable rows are filled, once, page after page,
 *   and nothing else is written;
 * - an unreadable converted folder, or one with no finished conversion,
 *   blocks its table, with one warning: the files LEON writes at the root
 *   (queue-state.json, watcher-state.json) are not conversions;
 * - before the migration nothing happens;
 * - on disk: the earlier of the master playlist and the `.done` marker,
 *   read only;
 * - the production case of 10 December 2026: GitHub's end-to-end tests ran
 *   LEON on the production database with a converted folder holding only
 *   LEON's state files, and every film waiting got its arrival as its time.
 */

import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'

const env = vi.hoisted(() => {
  const root = `${process.env.TMPDIR || '/tmp'}/leon-backfill-${process.pid}-${Date.now()}`.replace(/\/+/g, '/')
  process.env.TRANSCODED_DIR = `${root}/transcoded`
  process.env.MEDIA_DIR = `${root}/media/films`
  process.env.PCLOUD_SERIES_PATH = `${root}/media/series`
  return { root, transcoded: `${root}/transcoded`, films: `${root}/media/films`, series: `${root}/media/series` }
})

import { mkdirSync, writeFileSync, rmSync, utimesSync, existsSync } from 'fs'
import path from 'path'
import {
  databaseBackfillStore,
  finishedAtOnDisk,
  hasFinishedConversionOnDisk,
  nasBackfillDisk,
  resetAvailabilityBackfillState,
  runAvailabilityBackfill,
  startAvailabilityBackfill,
  type BackfillDisk,
  type BackfillStore,
} from '@/lib/availability-backfill'
import { createFakeDatabase, type FakeDatabase, type Row } from '../fixtures/fake-postgrest'

const ROOT = '/nas/transcoded'
const noPause = { transcodedRoot: ROOT, pauseMs: 0, sleep: async () => undefined }

function movie(id: string, values: Partial<Row> = {}): Row {
  return {
    id,
    title: `Film ${id}`,
    pcloud_fileid: `/leon/media/films/${id}.mkv`,
    created_at: '2026-06-01T10:00:00+00:00',
    is_transcoded: true,
    available_at: null,
    ...values,
  }
}

function episode(id: string, values: Partial<Row> = {}): Row {
  return {
    id,
    filepath: `/leon/media/series/Show/S01/Show S01E${id}.mkv`,
    created_at: '2026-06-01T10:00:00',
    is_transcoded: true,
    available_at: null,
    ...values,
  }
}

/**
 * A disk whose folders all read fine and hold a finished conversion, with
 * the given conversion dates; `folders` overrides a folder (false: no
 * finished conversion, an Error: unreadable).
 */
function disk(dates: Record<string, string> = {}, folders: Record<string, boolean | Error> = {}): BackfillDisk {
  return {
    hasFinishedConversion: async (dir) => {
      const answer = folders[dir] ?? true
      if (answer instanceof Error) throw answer
      return answer
    },
    finishedAt: async (filepath) => (dates[filepath] ? new Date(dates[filepath]) : null),
  }
}

let db: FakeDatabase
let store: BackfillStore

beforeEach(() => {
  db = createFakeDatabase({ media: [], episodes: [] })
  store = databaseBackfillStore(db as never)
  resetAvailabilityBackfillState()
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(() => {
  rmSync(env.root, { recursive: true, force: true })
})

const value = (table: string, id: string) => db.tables[table].find((row) => row.id === id)!.available_at

describe('where the time comes from', () => {
  it('takes the end of the conversion read on disk', async () => {
    db.tables.media = [movie('a')]
    const report = await runAvailabilityBackfill(store, disk({ '/leon/media/films/a.mkv': '2026-09-14T21:30:00Z' }), noPause)
    expect(value('media', 'a')).toBe('2026-09-14T21:30:00.000Z')
    expect(report).toMatchObject({ status: 'done', filled: { media: 1, episodes: 0 }, fromDisk: 1, fromArrival: 0 })
  })

  it('takes the arrival when the disk does not know', async () => {
    db.tables.media = [movie('a')]
    const report = await runAvailabilityBackfill(store, disk(), noPause)
    expect(value('media', 'a')).toBe('2026-06-01T10:00:00.000Z')
    expect(report).toMatchObject({ fromDisk: 0, fromArrival: 1 })
  })

  it('never goes before the arrival (a film recreated over an old conversion)', async () => {
    db.tables.media = [movie('a', { created_at: '2026-11-02T08:00:00+00:00' })]
    await runAvailabilityBackfill(store, disk({ '/leon/media/films/a.mkv': '2026-03-01T00:00:00Z' }), noPause)
    expect(value('media', 'a')).toBe('2026-11-02T08:00:00.000Z')
  })

  it('reads an episode arrival without offset as UTC', async () => {
    db.tables.episodes = [episode('01')]
    await runAvailabilityBackfill(store, disk(), noPause)
    expect(value('episodes', '01')).toBe('2026-06-01T10:00:00.000Z')
  })

  it('leaves a row with no date at all empty', async () => {
    db.tables.media = [movie('a', { created_at: null })]
    const report = await runAvailabilityBackfill(store, disk(), noPause)
    expect(value('media', 'a')).toBeNull()
    expect(report.left).toBe(1)
  })
})

describe('what is filled', () => {
  it('fills only empty times of watchable titles, and nothing else', async () => {
    db.tables.media = [
      movie('a'),
      movie('b', { available_at: '2026-12-05T10:00:00+00:00' }),
      movie('c', { is_transcoded: false }),
      movie('d', { is_transcoded: null }),
    ]
    const before = db.tables.media.map((row) => ({ ...row }))
    await runAvailabilityBackfill(store, disk(), noPause)

    expect(value('media', 'a')).toBe('2026-06-01T10:00:00.000Z')
    expect(value('media', 'b')).toBe('2026-12-05T10:00:00+00:00')
    expect(value('media', 'c')).toBeNull()
    expect(value('media', 'd')).toBeNull()
    // Only available_at was written, and only on « a »
    db.tables.media.forEach((row, index) => {
      expect({ ...row, available_at: before[index].available_at }).toEqual(before[index])
    })
    const writes = db.requests.filter((request) => request.kind === 'update')
    expect(writes.every((request) => Object.keys(request.values as Row).join() === 'available_at')).toBe(true)
  })

  it('fills each title once: a second run writes nothing', async () => {
    db.tables.media = [movie('a'), movie('b')]
    await runAvailabilityBackfill(store, disk(), noPause)
    const writes = db.requests.filter((request) => request.kind === 'update').length
    const again = await runAvailabilityBackfill(store, disk(), noPause)
    expect(db.requests.filter((request) => request.kind === 'update').length).toBe(writes)
    expect(again.filled).toEqual({ media: 0, episodes: 0 })
  })

  it('goes page after page, with a pause between pages, and reaches every row', async () => {
    db.tables.media = ['a', 'b', 'c', 'd', 'e'].map((id) => movie(id))
    db.tables.episodes = ['01', '02', '03'].map((id) => episode(id))
    const sleep = vi.fn(async () => undefined)
    const report = await runAvailabilityBackfill(store, disk(), { transcodedRoot: ROOT, pageSize: 2, pauseMs: 7, sleep })
    expect(report.filled).toEqual({ media: 5, episodes: 3 })
    expect(sleep).toHaveBeenCalledWith(7)
    const reads = db.requests.filter((request) => request.kind === 'select')
    expect(reads.length).toBe(3 + 2)
  })

  it('does not loop on rows it cannot fill', async () => {
    db.tables.media = ['a', 'b', 'c'].map((id) => movie(id, { created_at: null }))
    const report = await runAvailabilityBackfill(store, disk(), { ...noPause, pageSize: 2 })
    expect(report.left).toBe(3)
    // Two pages of films, one (empty) of episodes: each row is read once
    expect(db.requests.filter((request) => request.kind === 'select').length).toBe(3)
  })
})

describe('guards', () => {
  it('fills nothing for films when the converted folder cannot be read', async () => {
    db.tables.media = [movie('a')]
    db.tables.episodes = [episode('01')]
    const report = await runAvailabilityBackfill(store, disk({}, { [ROOT]: new Error('EACCES') }), noPause)
    expect(value('media', 'a')).toBeNull()
    expect(report.refused).toEqual({ media: 'unreadable' })
    // The series folder is judged on its own
    expect(value('episodes', '01')).toBe('2026-06-01T10:00:00.000Z')
  })

  it('fills nothing when the folder holds no finished conversion (GitHub, a developer machine)', async () => {
    db.tables.media = [movie('a')]
    db.tables.episodes = [episode('01')]
    const report = await runAvailabilityBackfill(store, disk({}, { [ROOT]: false, [`${ROOT}/series`]: false }), noPause)
    expect(report.refused).toEqual({ media: 'empty', episodes: 'empty' })
    expect(db.requests.filter((request) => request.kind === 'update')).toEqual([])
  })

  it('does not even read the folder when nothing waits', async () => {
    const hasFinishedConversion = vi.fn(async () => true)
    await runAvailabilityBackfill(store, { hasFinishedConversion, finishedAt: async () => null }, noPause)
    expect(hasFinishedConversion).not.toHaveBeenCalled()
  })

  it('does nothing before the migration', async () => {
    db.tables.media = [movie('a')]
    db.missingColumns.add('available_at')
    const report = await runAvailabilityBackfill(store, disk(), noPause)
    expect(report.status).toBe('missing-column')
    expect(db.requests.filter((request) => request.kind === 'update')).toEqual([])
  })

  it('warns once about a folder it cannot trust, and logs no path', async () => {
    db.tables.media = [movie('a')]
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const unreadable = disk({}, { [ROOT]: new Error('EACCES') })
    await startAvailabilityBackfill(store, unreadable, { transcodedRoot: ROOT, pauseMs: 0 })
    await startAvailabilityBackfill(store, unreadable, { transcodedRoot: ROOT, pauseMs: 0 })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).not.toContain('/')
  })

  it('never runs twice at the same time', async () => {
    db.tables.media = [movie('a')]
    const [first, second] = await Promise.all([
      startAvailabilityBackfill(store, disk(), { transcodedRoot: ROOT, pauseMs: 0 }),
      startAvailabilityBackfill(store, disk(), { transcodedRoot: ROOT, pauseMs: 0 }),
    ])
    expect(first?.filled.media).toBe(1)
    expect(second).toBeNull()
  })
})

describe('end of a conversion on disk', () => {
  const folder = (name: string, kind: 'movie' | 'episode' = 'movie') => {
    const dir = kind === 'movie' ? path.join(env.transcoded, name) : path.join(env.transcoded, 'series', name)
    mkdirSync(dir, { recursive: true })
    return dir
  }

  beforeEach(() => {
    rmSync(env.root, { recursive: true, force: true })
  })

  it('takes the earlier of the master playlist and the .done marker', async () => {
    const dir = folder('Heat')
    writeFileSync(path.join(dir, 'playlist.m3u8'), '#EXTM3U\n')
    utimesSync(path.join(dir, 'playlist.m3u8'), new Date('2026-08-01T12:00:00Z'), new Date('2026-08-01T12:00:00Z'))
    // A marker added much later to an old folder
    writeFileSync(path.join(dir, '.done'), '2026-12-03T23:00:00.000Z')
    await expect(finishedAtOnDisk(`${env.films}/Heat.mkv`, 'movie')).resolves.toEqual(new Date('2026-08-01T12:00:00Z'))
  })

  it('takes the date written in .done when it is the earlier', async () => {
    const dir = folder('Show S01E01', 'episode')
    writeFileSync(path.join(dir, '.done'), '2026-12-09T04:12:00.000Z')
    await expect(finishedAtOnDisk(`${env.series}/Show/Show S01E01.mkv`, 'episode')).resolves.toEqual(new Date('2026-12-09T04:12:00.000Z'))
  })

  it('falls back on the date of the .done file when it holds no date', async () => {
    const dir = folder('Alien')
    writeFileSync(path.join(dir, '.done'), '')
    utimesSync(path.join(dir, '.done'), new Date('2026-07-07T07:07:07Z'), new Date('2026-07-07T07:07:07Z'))
    await expect(finishedAtOnDisk(`${env.films}/Alien.mkv`, 'movie')).resolves.toEqual(new Date('2026-07-07T07:07:07Z'))
  })

  it('knows nothing without a folder, and never creates a marker', async () => {
    const dir = folder('Ran')
    await expect(finishedAtOnDisk(`${env.films}/Ran.mkv`, 'movie')).resolves.toBeNull()
    await expect(finishedAtOnDisk(`${env.films}/Absent.mkv`, 'movie')).resolves.toBeNull()
    expect(existsSync(path.join(dir, '.done'))).toBe(false)
  })
})

describe('a folder holds a finished conversion', () => {
  beforeEach(() => {
    rmSync(env.root, { recursive: true, force: true })
    mkdirSync(env.transcoded, { recursive: true })
  })

  it('not with the state files LEON writes at the root, nor hidden or skipped folders', async () => {
    writeFileSync(path.join(env.transcoded, 'queue-state.json'), '{}')
    writeFileSync(path.join(env.transcoded, 'watcher-state.json'), '{}')
    mkdirSync(path.join(env.transcoded, '.Trash'), { recursive: true })
    writeFileSync(path.join(env.transcoded, '.Trash', '.done'), '')
    mkdirSync(path.join(env.transcoded, 'series', 'Show S01E01'), { recursive: true })
    writeFileSync(path.join(env.transcoded, 'series', 'Show S01E01', '.done'), '')
    await expect(hasFinishedConversionOnDisk(env.transcoded, ['series'])).resolves.toBe(false)
  })

  it('not with a folder still converting (no playlist, no marker)', async () => {
    mkdirSync(path.join(env.transcoded, 'Ran'), { recursive: true })
    writeFileSync(path.join(env.transcoded, 'Ran', 'segment_000.ts'), '')
    await expect(hasFinishedConversionOnDisk(env.transcoded, ['series'])).resolves.toBe(false)
  })

  it('with a folder holding a master playlist or a .done marker', async () => {
    mkdirSync(path.join(env.transcoded, 'Heat'), { recursive: true })
    writeFileSync(path.join(env.transcoded, 'Heat', 'playlist.m3u8'), '#EXTM3U\n')
    await expect(hasFinishedConversionOnDisk(env.transcoded, ['series'])).resolves.toBe(true)
  })

  it('throws when the folder cannot be read', async () => {
    await expect(hasFinishedConversionOnDisk(path.join(env.root, 'absent'), [])).rejects.toThrow()
  })
})

describe('the films of 10 December 2026 (a film already converted takes its time from the disk)', () => {
  const FILM = 'You Can See Everything'
  const ARRIVAL = '2026-12-10T00:05:40.411+00:00'
  const FINISHED = new Date('2026-12-10T01:34:48Z')
  const realDisk = { transcodedRoot: env.transcoded, pauseMs: 0, sleep: async () => undefined }

  beforeEach(() => {
    rmSync(env.root, { recursive: true, force: true })
    mkdirSync(env.transcoded, { recursive: true })
    // What LEON writes at the root as soon as it starts, on GitHub as on the NAS
    writeFileSync(path.join(env.transcoded, 'queue-state.json'), '{"queue":[]}')
    writeFileSync(path.join(env.transcoded, 'watcher-state.json'), '{"files":[]}')
    db.tables.media = [movie('ycse', { title: FILM, pcloud_fileid: `${env.films}/${FILM}.mkv`, created_at: ARRIVAL })]
  })

  it('a LEON started without the conversions (GitHub) leaves the time empty', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const report = await startAvailabilityBackfill(store, nasBackfillDisk, realDisk)
    expect(report?.refused).toEqual({ media: 'empty' })
    expect(value('media', 'ycse')).toBeNull()
    expect(db.requests.filter((request) => request.kind === 'update')).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('then the NAS gives it the end of its conversion, not its arrival', async () => {
    const dir = path.join(env.transcoded, FILM)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'playlist.m3u8'), '#EXTM3U\n')
    writeFileSync(path.join(dir, '.done'), '')
    utimesSync(path.join(dir, 'playlist.m3u8'), FINISHED, FINISHED)
    utimesSync(path.join(dir, '.done'), FINISHED, FINISHED)

    const report = await startAvailabilityBackfill(store, nasBackfillDisk, realDisk)
    expect(report).toMatchObject({ filled: { media: 1, episodes: 0 }, fromDisk: 1, fromArrival: 0 })
    expect(value('media', 'ycse')).toBe('2026-12-10T01:34:48.000Z')
  })
})
