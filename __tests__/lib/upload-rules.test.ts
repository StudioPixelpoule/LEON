/**
 * Pure rules of the upload (TÉLÉVERSEMENT-1): names, season, destination,
 * resume and staleness. No disk here.
 */

import { describe, it, expect } from 'vitest'
import {
  checkEpisodeName,
  checkFileName,
  checkLastModified,
  checkSeason,
  checkSeriesName,
  checkSize,
  chunkLimit,
  episodeFolder,
  episodeMarker,
  findSeriesFolder,
  isSameUpload,
  isSeasonless,
  isStale,
  seasonFolders,
  seasonOfFolder,
} from '@/lib/uploads/rules'
import {
  UPLOAD_CHUNK_SIZE,
  UPLOAD_FREE_SPACE_MARGIN,
  UPLOAD_MIN_FILE_SIZE,
  UPLOAD_STALE_AFTER_MS,
} from '@/lib/uploads/limits'
import { MIN_FILE_SIZE } from '@/lib/watcher/types'

const GB = 1024 * 1024 * 1024

describe('limits', () => {
  it('sends chunks of 25 MiB, keeps 20 GiB free and erases after 48 hours', () => {
    expect(UPLOAD_CHUNK_SIZE).toBe(25 * 1024 * 1024)
    expect(UPLOAD_FREE_SPACE_MARGIN).toBe(20 * GB)
    expect(UPLOAD_STALE_AFTER_MS).toBe(48 * 60 * 60 * 1000)
  })

  it('refuses no file the watcher would import: the smallest size is the watcher one', () => {
    expect(UPLOAD_MIN_FILE_SIZE).toBe(MIN_FILE_SIZE)
  })
})

describe('file names', () => {
  it.each(['Dune (2021).mkv', 'Amélie.mp4', 'film.M4V', 'a.avi', 'Le Fabuleux Destin d\'Amélie Poulain.mov'])('accepts %s', (name) => {
    expect(checkFileName(name)).toEqual({ ok: true, value: name })
  })

  it.each(['Bobby.Kennedy..2024.mkv', 'Asteroid.City..mkv', 'M..Mossback.avi'])('accepts two dots inside a name: %s', (name) => {
    expect(checkFileName(name)).toEqual({ ok: true, value: name })
  })

  it.each([
    ['Dune.txt', 'invalid-extension'],
    ['Dune.mkv.exe', 'invalid-extension'],
    ['Dune', 'invalid-extension'],
    ['Dune.wmv', 'invalid-extension'],
    ['../Dune.mkv', 'invalid-name'],
    ['../x.mkv', 'invalid-name'],
    ['a/../b.mkv', 'invalid-name'],
    ['..\\x.mkv', 'invalid-name'],
    ['films/Dune.mkv', 'invalid-name'],
    ['films\\Dune.mkv', 'invalid-name'],
    ['/etc/passwd.mkv', 'invalid-name'],
    ['Du\u0000ne.mkv', 'invalid-name'],
    ['Du\nne.mkv', 'invalid-name'],
    ['Du\u007fne.mkv', 'invalid-name'],
    ['.hidden.mkv', 'invalid-name'],
    ['@eaDir.mkv', 'invalid-name'],
    [' Dune.mkv', 'invalid-name'],
    ['Dune.mkv ', 'invalid-name'],
    ['Dune|cat.mkv', 'invalid-name'],
    ['Dune$(x).mkv', 'invalid-name'],
    ['', 'invalid-name'],
    [`${'a'.repeat(200)}.mkv`, 'invalid-name'],
    [`${'é'.repeat(130)}.mkv`, 'invalid-name'],
  ])('refuses %j (%s)', (name, code) => {
    const result = checkFileName(name)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe(code)
  })

  it('refuses a name that is not a string', () => {
    expect(checkFileName(42).ok).toBe(false)
    expect(checkFileName(undefined).ok).toBe(false)
  })
})

describe('new series names', () => {
  it('removes the spaces around and in excess', () => {
    expect(checkSeriesName('  Better   Call Saul ')).toEqual({ ok: true, value: 'Better Call Saul' })
  })

  it.each(['../Kaamelott', 'Kaa/melott', 'Kaa\u0001melott', '.cache', '@eaDir', '#recycle', '', '   ', 'x'.repeat(101)])('refuses %j', (name) => {
    const result = checkSeriesName(name)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('invalid-series')
  })
})

describe('episode mark and season', () => {
  it('reads « SxxEyy » whatever the case', () => {
    expect(episodeMarker('Kaamelott S01E02.mkv')).toEqual({ season: 1, episode: 2 })
    expect(episodeMarker('show.s10e100.mkv')).toEqual({ season: 10, episode: 100 })
    expect(episodeMarker('Kaamelott 1x02.mkv')).toBeNull()
  })

  it('accepts a season from 0 to 99', () => {
    expect(checkSeason(0).ok).toBe(true)
    expect(checkSeason(99).ok).toBe(true)
    for (const value of [-1, 100, 1.5, '1', null]) expect(checkSeason(value).ok).toBe(false)
  })

  it('refuses an episode without « SxxEyy »', () => {
    const result = checkEpisodeName('Kaamelott episode 2.mkv', 1)
    expect(result).toMatchObject({ ok: false, code: 'missing-episode-marker' })
  })

  it('refuses a season other than the one of the name', () => {
    expect(checkEpisodeName('Kaamelott S02E01.mkv', 1)).toMatchObject({ ok: false, code: 'season-mismatch' })
    expect(checkEpisodeName('Kaamelott S02E01.mkv', 2)).toEqual({ ok: true, value: { season: 2, episode: 1 } })
  })
})

describe('size and date', () => {
  it('refuses a size below the watcher minimum, not a whole number or absurd', () => {
    expect(checkSize(MIN_FILE_SIZE).ok).toBe(true)
    for (const value of [MIN_FILE_SIZE - 1, 0, -5, 1.5, '100', 501 * GB, Number.MAX_SAFE_INTEGER + 1]) {
      expect(checkSize(value)).toMatchObject({ ok: false, code: 'invalid-size' })
    }
  })

  it('accepts a date in milliseconds only', () => {
    expect(checkLastModified(1_700_000_000_000).ok).toBe(true)
    for (const value of [-1, 1.5, '2024-01-01', null]) expect(checkLastModified(value).ok).toBe(false)
  })
})

describe('season folders', () => {
  it('recognises « SNN » at the end of the name, whatever the case', () => {
    expect(seasonOfFolder('Kaamelott S01')).toBe(1)
    expect(seasonOfFolder('Better Call Saul s06')).toBe(6)
    expect(seasonOfFolder('S03')).toBe(3)
    expect(seasonOfFolder('Kaamelott.S02')).toBe(2)
    expect(seasonOfFolder('Saison 1')).toBeNull()
    expect(seasonOfFolder('KaamelottS01')).toBeNull()
    expect(seasonOfFolder('Kaamelott S01 bonus')).toBeNull()
  })

  it('lists the season folders by number, without hidden folders', () => {
    const content = { folders: ['Kaamelott S02', 'Kaamelott S01', 'Bonus', '.leon-uploads', '@eaDir'], files: [] }
    expect(seasonFolders(content)).toEqual([
      { number: 1, folder: 'Kaamelott S01' },
      { number: 2, folder: 'Kaamelott S02' },
    ])
  })

  it('takes a series without season folder but with videos at its root for a mini-series', () => {
    expect(isSeasonless({ folders: [], files: ['Chernobyl S01E01.mkv'] })).toBe(true)
    expect(isSeasonless({ folders: ['Extras'], files: ['Chernobyl S01E01.mkv', 'notes.txt'] })).toBe(true)
    expect(isSeasonless({ folders: ['Chernobyl S01'], files: ['Chernobyl S01E01.mkv'] })).toBe(false)
    expect(isSeasonless({ folders: [], files: ['poster.jpg'] })).toBe(false)
    expect(isSeasonless({ folders: [], files: [] })).toBe(false)
  })
})

describe('destination of an episode', () => {
  it('goes to the existing season folder, even written with another case', () => {
    const content = { folders: ['Better Call Saul S01', 'Better Call Saul S02'], files: [] }
    expect(episodeFolder('Better call saul', 2, content)).toEqual({
      relativeDir: 'Better call saul/Better Call Saul S02',
      createsSeasonFolder: false,
    })
  })

  it('prefers the folder named exactly « <series> SNN » when two match', () => {
    const content = { folders: ['kaamelott s01', 'Kaamelott S01'], files: [] }
    expect(episodeFolder('Kaamelott', 1, content).relativeDir).toBe('Kaamelott/Kaamelott S01')
  })

  it('creates « <series folder> SNN » for a new season', () => {
    const content = { folders: ['Kaamelott S01'], files: [] }
    expect(episodeFolder('Kaamelott', 3, content)).toEqual({ relativeDir: 'Kaamelott/Kaamelott S03', createsSeasonFolder: true })
  })

  it('creates the series and the season for a new series', () => {
    expect(episodeFolder('Severance', 1, null)).toEqual({ relativeDir: 'Severance/Severance S01', createsSeasonFolder: true })
  })

  it('goes to the root of a mini-series kept without season folders', () => {
    const content = { folders: [], files: ['Chernobyl S01E01.mkv'] }
    expect(episodeFolder('Chernobyl', 1, content)).toEqual({ relativeDir: 'Chernobyl', createsSeasonFolder: false })
  })

  it('creates a season folder in an empty series folder', () => {
    expect(episodeFolder('Severance', 1, { folders: [], files: [] }).relativeDir).toBe('Severance/Severance S01')
  })
})

describe('series folder of a name', () => {
  const existing = ['Kaamelott', 'Better call saul', 'Amélie', '.leon-uploads']

  it('finds the same name, then the same name whatever the case and accents', () => {
    expect(findSeriesFolder('Kaamelott', existing)).toBe('Kaamelott')
    expect(findSeriesFolder('better Call Saul', existing)).toBe('Better call saul')
    expect(findSeriesFolder('Amélie', existing)).toBe('Amélie')
    expect(findSeriesFolder('Severance', existing)).toBeNull()
    expect(findSeriesFolder('.leon-uploads', existing)).toBeNull()
  })
})

describe('resume and staleness', () => {
  const upload = { kind: 'film' as const, fileName: 'Amélie.mkv', size: 100, lastModified: 5, relativePath: 'Amélie.mkv' }

  it('recognises the same file sent to the same place, whatever the writing of accents', () => {
    expect(isSameUpload(upload, { ...upload, fileName: 'Amélie.mkv', relativePath: 'Amélie.mkv' })).toBe(true)
    expect(isSameUpload(upload, { ...upload, size: 101 })).toBe(false)
    expect(isSameUpload(upload, { ...upload, lastModified: 6 })).toBe(false)
    expect(isSameUpload(upload, { ...upload, kind: 'episode' })).toBe(false)
    expect(isSameUpload(upload, { ...upload, relativePath: 'x/Amélie.mkv' })).toBe(false)
  })

  it('erases after 48 hours without activity, not before', () => {
    const now = 1_000_000_000_000
    expect(isStale(now - UPLOAD_STALE_AFTER_MS, now)).toBe(false)
    expect(isStale(now - UPLOAD_STALE_AFTER_MS - 1, now)).toBe(true)
  })

  it('never lets a chunk go past the end of the file', () => {
    expect(chunkLimit(0, 100, 30)).toBe(30)
    expect(chunkLimit(90, 100, 30)).toBe(10)
    expect(chunkLimit(100, 100, 30)).toBe(0)
  })
})
