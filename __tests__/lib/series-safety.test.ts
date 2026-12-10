/**
 * Guards of the automatic changes to series and episodes (PROTECTION-SÉRIES),
 * with a simulated database and disk: no real folder, no real base.
 *
 * Found on 2026-12-09: LEON started with the series folder pointed at an
 * empty temporary folder took all 44 series for ghosts. Each case below
 * replays one way the same accident can happen, then the normal cases that
 * must keep working.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MASS_REMOVAL_LIMIT, exceedsMassLimit } from '@/lib/mass-removal-guard'
import {
  getSeriesSafetyReport,
  missingEpisodesRefusal,
  placeSeries,
  recordSeriesSafetyReport,
  seriesFolderRefusal,
  seriesRootOf,
  seriesThresholdRefusal,
  type EpisodeFileCheck,
} from '@/lib/series-safety'
import {
  runGhostSeriesCleanup,
  type EpisodeRow,
  type GhostCleanupDisk,
  type GhostCleanupStore,
  type SeriesRow,
} from '@/lib/watcher/ghost-series-cleanup'

const SERIES_DIR = '/leon/media/series'

// ─── Simulated database and disk ────────────────────────────────────────────

interface Write {
  op: 'move' | 'delete-episode' | 'delete-series'
  id: string
  to?: string
}

class FakeBase implements GhostCleanupStore {
  writes: Write[] = []
  constructor(public series: SeriesRow[], public episodes: EpisodeRow[]) {}

  async listSeries() { return this.series.map((row) => ({ ...row })) }
  async listEpisodes() { return this.episodes.map((row) => ({ ...row })) }
  async countEpisodes(seriesId: string) { return this.episodes.filter((row) => row.series_id === seriesId).length }
  async moveEpisode(episodeId: string, seriesId: string) {
    this.writes.push({ op: 'move', id: episodeId, to: seriesId })
    const row = this.episodes.find((episode) => episode.id === episodeId)
    if (row) row.series_id = seriesId
  }
  async deleteEpisode(episodeId: string) {
    this.writes.push({ op: 'delete-episode', id: episodeId })
    this.episodes = this.episodes.filter((episode) => episode.id !== episodeId)
  }
  async deleteSeries(seriesId: string) {
    this.writes.push({ op: 'delete-series', id: seriesId })
    this.series = this.series.filter((row) => row.id !== seriesId)
    // ON DELETE CASCADE, as in the production database
    this.episodes = this.episodes.filter((row) => row.series_id !== seriesId)
  }
}

/** A disk holding the given folders (with their entries) and files */
function fakeDisk(folders: Record<string, string[]>, files: Iterable<string>): GhostCleanupDisk {
  const onDisk = new Set(files)
  return {
    async readdir(dir) {
      const entries = folders[dir]
      if (!entries) throw Object.assign(new Error(`ENOENT: no such file or directory, scandir '${dir}'`), { code: 'ENOENT' })
      return entries
    },
    async access(file) {
      if (!onDisk.has(file)) throw Object.assign(new Error(`ENOENT: ${file}`), { code: 'ENOENT' })
    },
  }
}

/** A catalogue of `count` normal series of `episodesEach` episodes, all on disk */
function catalogue(count: number, episodesEach = 3) {
  const series: SeriesRow[] = []
  const episodes: EpisodeRow[] = []
  for (let s = 1; s <= count; s++) {
    const folder = `${SERIES_DIR}/Série ${s}`
    series.push({ id: `s${s}`, title: `Série ${s}`, local_folder_path: folder })
    for (let e = 1; e <= episodesEach; e++) {
      episodes.push({
        id: `s${s}e${e}`,
        series_id: `s${s}`,
        season_number: 1,
        episode_number: e,
        filepath: `${folder}/Série ${s} S01E0${e}.mkv`,
      })
    }
  }
  return { series, episodes }
}

/** The disk that matches a catalogue: the series folder lists its series, every episode file exists */
function healthyDisk(series: SeriesRow[], episodes: EpisodeRow[], extraFiles: string[] = []): GhostCleanupDisk {
  const names = series
    .map((row) => row.local_folder_path)
    .filter((folder): folder is string => !!folder && folder.split('/').length === SERIES_DIR.split('/').length + 1)
    .map((folder) => folder.split('/').pop() as string)
  return fakeDisk(
    { [SERIES_DIR]: ['@eaDir', ...names] },
    [...episodes.map((episode) => episode.filepath as string), ...extraFiles]
  )
}

/** A ghost of `main` (".../Série 1/Saison 1") holding the given episode numbers */
function addGhost(base: { series: SeriesRow[]; episodes: EpisodeRow[] }, main: SeriesRow, numbers: number[]) {
  const folder = `${main.local_folder_path}/Saison 1`
  const ghost: SeriesRow = { id: `ghost-${main.id}`, title: 'Saison 1', local_folder_path: folder }
  base.series.push(ghost)
  for (const number of numbers) {
    base.episodes.push({
      id: `ghost-${main.id}-e${number}`,
      series_id: ghost.id,
      season_number: 1,
      episode_number: number,
      filepath: `${folder}/${main.title} S01E0${number}.mkv`,
    })
  }
  return ghost
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  globalThis.__leonSeriesSafetyReport = null
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ─── Shared limit ───────────────────────────────────────────────────────────

describe('exceedsMassLimit (same limit as the films)', () => {
  it('lets through nothing, and a small share', () => {
    expect(exceedsMassLimit(0, 0)).toBe(false)
    expect(exceedsMassLimit(4, 44)).toBe(false)
    expect(exceedsMassLimit(MASS_REMOVAL_LIMIT.count, 2211)).toBe(false)
  })

  it('stops more than 10 % or more than 25', () => {
    expect(exceedsMassLimit(5, 44)).toBe(true)
    expect(exceedsMassLimit(26, 2211)).toBe(true)
    expect(exceedsMassLimit(1, 0)).toBe(true)
  })
})

// ─── Where a series stands ──────────────────────────────────────────────────

describe('seriesRootOf', () => {
  it('finds the folder of the series for any depth', () => {
    expect(seriesRootOf(`${SERIES_DIR}/Kaamelott`, SERIES_DIR)).toBe(`${SERIES_DIR}/Kaamelott`)
    expect(seriesRootOf(`${SERIES_DIR}/Kaamelott/Kaamelott S01`, SERIES_DIR)).toBe(`${SERIES_DIR}/Kaamelott`)
    expect(seriesRootOf(`${SERIES_DIR}/Kaamelott/a/b/c`, `${SERIES_DIR}/`)).toBe(`${SERIES_DIR}/Kaamelott`)
  })

  it('answers at once, null, for a folder out of the series folder (the former endless climb to "/")', () => {
    expect(seriesRootOf('/tmp/leon-test/Kaamelott', SERIES_DIR)).toBeNull()
    expect(seriesRootOf(`${SERIES_DIR}/Kaamelott`, '/tmp/leon-test')).toBeNull()
    expect(seriesRootOf('/', SERIES_DIR)).toBeNull()
    expect(seriesRootOf(SERIES_DIR, SERIES_DIR)).toBeNull()
    // A sibling whose name starts like the series folder is not inside it
    expect(seriesRootOf('/leon/media/series-old/Kaamelott', SERIES_DIR)).toBeNull()
    expect(seriesRootOf(`${SERIES_DIR}/../films/Dune`, SERIES_DIR)).toBeNull()
  })

  it('keeps a folder whose name starts with two dots', () => {
    expect(seriesRootOf(`${SERIES_DIR}/..Show/S01`, SERIES_DIR)).toBe(`${SERIES_DIR}/..Show`)
  })
})

describe('placeSeries', () => {
  it('tells a normal series, a ghost, a series out of the folder and one without folder', () => {
    expect(placeSeries(`${SERIES_DIR}/Kaamelott`, SERIES_DIR)).toEqual({ kind: 'root' })
    expect(placeSeries(`${SERIES_DIR}/Kaamelott/Livre I`, SERIES_DIR)).toEqual({ kind: 'ghost', rootFolder: `${SERIES_DIR}/Kaamelott` })
    expect(placeSeries('/volume1/Kaamelott', SERIES_DIR)).toEqual({ kind: 'outside' })
    expect(placeSeries(null, SERIES_DIR)).toEqual({ kind: 'no-folder' })
  })
})

// ─── Guards one by one ──────────────────────────────────────────────────────

describe('seriesFolderRefusal', () => {
  it('refuses a folder that does not exist', async () => {
    const refusal = await seriesFolderRefusal('/absent', 44, fakeDisk({}, []).readdir)
    expect(refusal?.reason).toBe('folder')
    expect(refusal?.message).toBe(
      "Le dossier des séries est illisible : aucune série ni aucun épisode n'est touché. " +
      'Vérifiez que le dossier des séries est bien accessible sur le NAS.'
    )
  })

  it('refuses an empty folder while the base holds series', async () => {
    const refusal = await seriesFolderRefusal(SERIES_DIR, 44, async () => ['.DS_Store', '@eaDir', '.leon-uploads'])
    expect(refusal?.reason).toBe('folder')
    expect(refusal?.message).toContain('Le dossier des séries est vide alors que la base compte 44 séries')
  })

  it('accepts an empty folder with an empty catalogue, and a folder with series', async () => {
    expect(await seriesFolderRefusal(SERIES_DIR, 0, async () => [])).toBeNull()
    expect(await seriesFolderRefusal(SERIES_DIR, 44, async () => ['Kaamelott'])).toBeNull()
  })
})

describe('seriesThresholdRefusal', () => {
  it('lets one ghost or one stray series through', () => {
    expect(seriesThresholdRefusal({ ghosts: 1, outside: 1, total: 44 })).toBeNull()
  })

  it('takes many series out of the folder for a wrong setting', () => {
    const refusal = seriesThresholdRefusal({ ghosts: 0, outside: 44, total: 44 })
    expect(refusal?.reason).toBe('outside')
    expect(refusal?.message).toContain('44 séries ne sont pas rangées sous le dossier des séries configuré, sur 44 séries')
  })

  it('takes many ghosts at once for an accident', () => {
    const refusal = seriesThresholdRefusal({ ghosts: 5, outside: 0, total: 44 })
    expect(refusal?.reason).toBe('threshold')
    expect(refusal?.message).toContain("5 séries seraient retirées d'un coup comme doublons, sur 44 séries")
    expect(refusal?.message).toContain('10 % ou 25 séries')
  })
})

describe('missingEpisodesRefusal', () => {
  const checks = (seriesId: string, total: number, missing: number): EpisodeFileCheck[] =>
    Array.from({ length: total }, (_, index) => ({ seriesId, seriesTitle: `Titre ${seriesId}`, missing: index < missing }))

  it('lets one episode really deleted through', () => {
    expect(missingEpisodesRefusal([...checks('a', 10, 1), ...checks('b', 2, 0)])).toBeNull()
    // Even the only episode of a series: one file is never a bulk removal
    expect(missingEpisodesRefusal([...checks('a', 1, 1), ...checks('b', 40, 0)])).toBeNull()
  })

  it('refuses when every episode of one series vanished at once', () => {
    const refusal = missingEpisodesRefusal([...checks('a', 6, 6), ...checks('b', 300, 0)])
    expect(refusal?.reason).toBe('episodes')
    expect(refusal?.message).toBe(
      "Tous les épisodes de « Titre a » (6) semblent disparus : aucune série ni aucun épisode n'est touché. " +
      'Vérifiez que le dossier des séries est bien accessible sur le NAS.'
    )
  })

  it('applies the limit within a series', () => {
    expect(missingEpisodesRefusal([...checks('a', 10, 2), ...checks('b', 300, 0)])?.message)
      .toContain('2 épisodes de « Titre a » sur 10 semblent disparus')
    expect(missingEpisodesRefusal([...checks('a', 50, 2), ...checks('b', 300, 0)])).toBeNull()
  })

  it('applies the limit to the whole catalogue', () => {
    const many = Array.from({ length: 30 }, (_, index) => checks(`s${index}`, 80, 1)).flat()
    expect(missingEpisodesRefusal(many)?.message).toContain('30 épisodes semblent disparus sur 2400 épisodes vérifiés')
  })

  it('names several struck series', () => {
    const refusal = missingEpisodesRefusal([...checks('a', 4, 4), ...checks('b', 4, 4), ...checks('c', 400, 0)])
    expect(refusal?.message).toContain('Une grande part des épisodes de « Titre a » et « Titre b » semble disparue')
  })
})

// ─── The cleanup, accident by accident ──────────────────────────────────────

describe('ghost series cleanup: the accident cases change nothing', () => {
  it('series folder absent', async () => {
    const base = catalogue(44)
    const ghost = addGhost(base, base.series[0], [1])
    const db = new FakeBase(base.series, base.episodes)
    const result = await runGhostSeriesCleanup({ store: db, disk: fakeDisk({}, []), seriesDir: SERIES_DIR })
    expect(result.status).toBe('refused')
    expect(result.refusal?.reason).toBe('folder')
    expect(db.writes).toEqual([])
    expect(db.series.some((row) => row.id === ghost.id)).toBe(true)
  })

  it('series folder empty (the NAS disk not mounted)', async () => {
    const base = catalogue(44)
    addGhost(base, base.series[0], [1])
    const db = new FakeBase(base.series, base.episodes)
    const disk = fakeDisk({ [SERIES_DIR]: ['@eaDir'] }, [])
    const result = await runGhostSeriesCleanup({ store: db, disk, seriesDir: SERIES_DIR })
    expect(result.refusal?.message).toContain('Le dossier des séries est vide alors que la base compte 45 séries')
    expect(db.writes).toEqual([])
  })

  it('series folder wrongly set: the incident of 2026-12-09, an empty temporary folder', async () => {
    const base = catalogue(44, 50)
    const db = new FakeBase(base.series, base.episodes)
    const disk = fakeDisk({ '/tmp/leon-test-series': [] }, base.episodes.map((episode) => episode.filepath as string))
    const result = await runGhostSeriesCleanup({ store: db, disk, seriesDir: '/tmp/leon-test-series' })
    expect(result.status).toBe('refused')
    expect(db.writes).toEqual([])
    expect(db.series).toHaveLength(44)
    expect(db.episodes).toHaveLength(2200)
  })

  it('series folder wrongly set to another folder that is not empty', async () => {
    const base = catalogue(44)
    const db = new FakeBase(base.series, base.episodes)
    const disk = fakeDisk({ '/leon/media/films': ['Dune.mkv'] }, [])
    const result = await runGhostSeriesCleanup({ store: db, disk, seriesDir: '/leon/media/films' })
    expect(result.refusal?.reason).toBe('outside')
    expect(result.refusal?.message).toContain('le réglage du dossier semble faux')
    expect(db.writes).toEqual([])
  })

  it('every series looks like a ghost (series folder set one level too high)', async () => {
    const base = catalogue(44)
    const db = new FakeBase(base.series, base.episodes)
    const disk = fakeDisk({ '/leon/media': ['films', 'series'] }, base.episodes.map((episode) => episode.filepath as string))
    const result = await runGhostSeriesCleanup({ store: db, disk, seriesDir: '/leon/media' })
    expect(result.refusal?.reason).toBe('threshold')
    expect(result.refusal?.message).toContain("44 séries seraient retirées d'un coup comme doublons")
    expect(db.writes).toEqual([])
  })

  it('every episode of one series gone from the disk', async () => {
    const base = catalogue(44)
    addGhost(base, base.series[0], [1])
    const db = new FakeBase(base.series, base.episodes)
    const lost = new Set(base.episodes.filter((episode) => episode.series_id === 's7').map((episode) => episode.filepath))
    const disk = healthyDisk(base.series, base.episodes.filter((episode) => !lost.has(episode.filepath)))
    const result = await runGhostSeriesCleanup({ store: db, disk, seriesDir: SERIES_DIR })
    expect(result.refusal?.reason).toBe('episodes')
    expect(result.refusal?.message).toContain('Tous les épisodes de « Série 7 » (3) semblent disparus')
    expect(db.writes).toEqual([])
  })
})

describe('ghost series cleanup: the normal cases still work', () => {
  it('merges a real duplicate series into its main series', async () => {
    const base = catalogue(44)
    const main = base.series[0]
    // Episode 3 is already in the main series, episodes 4 and 5 only in the ghost
    const ghost = addGhost(base, main, [3, 4, 5])
    const db = new FakeBase(base.series, base.episodes)
    const result = await runGhostSeriesCleanup({ store: db, disk: healthyDisk(base.series, base.episodes), seriesDir: SERIES_DIR })

    expect(result).toMatchObject({ status: 'done', refusal: null, removedSeries: 1, movedEpisodes: 2, deletedDuplicates: 1 })
    expect(db.writes).toEqual([
      { op: 'delete-episode', id: `${ghost.id}-e3` },
      { op: 'move', id: `${ghost.id}-e4`, to: main.id },
      { op: 'move', id: `${ghost.id}-e5`, to: main.id },
      { op: 'delete-series', id: ghost.id },
    ])
    expect(db.episodes.filter((episode) => episode.series_id === main.id)).toHaveLength(5)
    expect(db.series).toHaveLength(44)
  })

  it('goes on when one episode file was really deleted', async () => {
    const base = catalogue(44)
    const ghost = addGhost(base, base.series[0], [4])
    const db = new FakeBase(base.series, base.episodes)
    const gone = 's12e2'
    const disk = healthyDisk(base.series, base.episodes.filter((episode) => episode.id !== gone))
    const result = await runGhostSeriesCleanup({ store: db, disk, seriesDir: SERIES_DIR })
    expect(result.status).toBe('done')
    expect(db.writes).toContainEqual({ op: 'delete-series', id: ghost.id })
  })

  it('finds an episode file stored with decomposed accents', async () => {
    const base = catalogue(10)
    addGhost(base, base.series[0], [4])
    const db = new FakeBase(base.series, base.episodes)
    const disk = healthyDisk(base.series, [])
    const nfd = fakeDisk(
      { [SERIES_DIR]: ['Série 1'] },
      base.episodes.map((episode) => (episode.filepath as string).normalize('NFD'))
    )
    expect((await runGhostSeriesCleanup({ store: db, disk: { readdir: disk.readdir, access: nfd.access }, seriesDir: SERIES_DIR })).status).toBe('done')
  })

  it('does nothing, and reads no episode, when there is no ghost', async () => {
    const base = catalogue(44)
    const db = new FakeBase(base.series, base.episodes)
    const listEpisodes = vi.spyOn(db, 'listEpisodes')
    const result = await runGhostSeriesCleanup({ store: db, disk: fakeDisk({}, []), seriesDir: SERIES_DIR })
    expect(result.status).toBe('nothing-to-do')
    expect(listEpisodes).not.toHaveBeenCalled()
    expect(db.writes).toEqual([])
  })
})

describe('ghost series cleanup: series left alone and reported', () => {
  it('a series out of the configured folder is never a ghost', async () => {
    const base = catalogue(44)
    base.series.push({ id: 'stray', title: 'Égarée', local_folder_path: '/volume1/autres/Égarée/Saison 1' })
    const ghost = addGhost(base, base.series[0], [4])
    const db = new FakeBase(base.series, base.episodes)
    const result = await runGhostSeriesCleanup({ store: db, disk: healthyDisk(base.series, base.episodes), seriesDir: SERIES_DIR })
    expect(result.status).toBe('done')
    expect(result.ignored).toEqual([{ title: 'Égarée', folder: '/volume1/autres/Égarée/Saison 1', reason: 'outside' }])
    expect(db.writes.filter((write) => write.op === 'delete-series')).toEqual([{ op: 'delete-series', id: ghost.id }])
  })

  it('a ghost without main series is kept, with its episodes', async () => {
    const base = catalogue(44)
    const orphan: SeriesRow = { id: 'orphan', title: 'Saison 2', local_folder_path: `${SERIES_DIR}/Absente/Saison 2` }
    base.series.push(orphan)
    base.episodes.push({ id: 'orphan-e1', series_id: 'orphan', season_number: 2, episode_number: 1, filepath: `${SERIES_DIR}/Absente/Saison 2/Absente S02E01.mkv` })
    const db = new FakeBase(base.series, base.episodes)
    const result = await runGhostSeriesCleanup({ store: db, disk: healthyDisk(base.series, base.episodes), seriesDir: SERIES_DIR })
    expect(result.ignored).toEqual([{ title: 'Saison 2', folder: orphan.local_folder_path, reason: 'no-parent' }])
    expect(db.writes).toEqual([])
    expect(db.episodes.some((episode) => episode.id === 'orphan-e1')).toBe(true)
  })

  it('a ghost that still holds episodes after the moves is not deleted', async () => {
    const base = catalogue(44)
    const ghost = addGhost(base, base.series[0], [4])
    const db = new FakeBase(base.series, base.episodes)
    // An episode attached to the ghost after the list was read
    vi.spyOn(db, 'countEpisodes').mockResolvedValue(1)
    const result = await runGhostSeriesCleanup({ store: db, disk: healthyDisk(base.series, base.episodes), seriesDir: SERIES_DIR })
    expect(result.removedSeries).toBe(0)
    expect(db.writes).not.toContainEqual({ op: 'delete-series', id: ghost.id })
  })

  it('a failed move keeps the ghost and its other episodes', async () => {
    const base = catalogue(44)
    const ghost = addGhost(base, base.series[0], [4, 5])
    const db = new FakeBase(base.series, base.episodes)
    vi.spyOn(db, 'moveEpisode').mockRejectedValueOnce(new Error('network'))
    const result = await runGhostSeriesCleanup({ store: db, disk: healthyDisk(base.series, base.episodes), seriesDir: SERIES_DIR })
    expect(result.removedSeries).toBe(0)
    expect(db.series.some((row) => row.id === ghost.id)).toBe(true)
    expect(db.episodes.filter((episode) => episode.series_id === ghost.id)).toHaveLength(2)
  })
})

describe('report for the Tableau de bord', () => {
  it('keeps a refusal or series left aside, and forgets a check with nothing to say', () => {
    const refusal = { reason: 'folder' as const, message: 'Le dossier des séries est vide.' }
    recordSeriesSafetyReport({ checkedAt: '2026-12-09T10:00:00Z', refusal, ignored: [] })
    expect(getSeriesSafetyReport()?.refusal).toEqual(refusal)

    recordSeriesSafetyReport({ checkedAt: '2026-12-09T10:05:00Z', refusal: null, ignored: [] })
    expect(getSeriesSafetyReport()).toBeNull()
  })
})
