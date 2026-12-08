/**
 * The staging folder of the uploads (.leon-uploads) is never seen as media:
 * not by the watcher (scan, watch, events, polling), not by the Médiathèque
 * scanner, not by the safety check of the removal of missing films.
 *
 * Even a video file put in it is ignored: a file being sent is incomplete,
 * and only its move out of .leon-uploads makes it a film or an episode.
 * Real temporary folders stand for the films and series folders.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { FSWatcher } from 'fs'
import { mkdtemp, mkdir, rm, writeFile } from 'fs/promises'
import os from 'os'
import path from 'path'
import { isInUploadStaging, UPLOAD_STAGING_DIR } from '@/lib/upload-staging'

let base = ''
let films = ''
let series = ''

beforeAll(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), 'leon-staging-'))
  films = path.join(base, 'films')
  series = path.join(base, 'series')
  for (const dir of [
    path.join(films, UPLOAD_STAGING_DIR),
    path.join(series, 'Kaamelott', 'Kaamelott S01'),
    path.join(series, UPLOAD_STAGING_DIR),
  ]) {
    await mkdir(dir, { recursive: true })
  }
  await writeFile(path.join(films, 'Dune.mkv'), 'film')
  await writeFile(path.join(films, UPLOAD_STAGING_DIR, '11111111-1111-4111-8111-111111111111.part'), 'bytes')
  await writeFile(path.join(films, UPLOAD_STAGING_DIR, '11111111-1111-4111-8111-111111111111.json'), '{}')
  await writeFile(path.join(films, UPLOAD_STAGING_DIR, 'Hostile.mkv'), 'not a film')
  await writeFile(path.join(series, 'Kaamelott', 'Kaamelott S01', 'Kaamelott S01E01.mkv'), 'episode')
  await writeFile(path.join(series, UPLOAD_STAGING_DIR, 'Kaamelott S01E02.mkv'), 'not an episode')
  // Read once by lib/watcher/types when the watcher modules are imported below
  process.env.MEDIA_DIR = films
  process.env.PCLOUD_SERIES_PATH = series
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

describe('isInUploadStaging', () => {
  it('recognises the folder and anything in it, and nothing else', () => {
    expect(isInUploadStaging('/leon/media/films/.leon-uploads')).toBe(true)
    expect(isInUploadStaging('/leon/media/films/.leon-uploads/x.part')).toBe(true)
    expect(isInUploadStaging('/leon/media/series/.leon-uploads/Kaamelott S01E01.mkv')).toBe(true)
    expect(isInUploadStaging('/leon/media/films/Dune.mkv')).toBe(false)
    expect(isInUploadStaging('/leon/media/films/.leon-uploads-old/Dune.mkv')).toBe(false)
    expect(isInUploadStaging('/leon/media/films/my.leon-uploads/Dune.mkv')).toBe(false)
  })
})

describe('the watcher', () => {
  it('finds no file of .leon-uploads in its scan', async () => {
    const { scanDirectory } = await import('@/lib/watcher/file-monitor')
    expect((await scanDirectory(films)).sort()).toEqual([path.join(films, 'Dune.mkv')])
    expect(await scanDirectory(series)).toEqual([path.join(series, 'Kaamelott', 'Kaamelott S01', 'Kaamelott S01E01.mkv')])
  })

  it('reports no file of .leon-uploads when polling', async () => {
    const { findNewFiles } = await import('@/lib/watcher/file-monitor')
    expect((await findNewFiles(new Set())).sort()).toEqual([
      path.join(films, 'Dune.mkv'),
      path.join(series, 'Kaamelott', 'Kaamelott S01', 'Kaamelott S01E01.mkv'),
    ])
  })

  it('ignores an event about a file of .leon-uploads, even a video', async () => {
    const { isValidFileEvent } = await import('@/lib/watcher/file-monitor')
    expect(isValidFileEvent(path.join(films, UPLOAD_STAGING_DIR, 'Hostile.mkv'), new Set())).toBe(false)
    expect(isValidFileEvent(path.join(films, UPLOAD_STAGING_DIR, '11111111-1111-4111-8111-111111111111.part'), new Set())).toBe(false)
    expect(isValidFileEvent(path.join(films, 'Dune 2.mkv'), new Set())).toBe(true)
  })

  it('does not watch .leon-uploads', async () => {
    const { watchDirectoryRecursive } = await import('@/lib/watcher/file-monitor')
    const watchedDirs = new Set<string>()
    const watchers: FSWatcher[] = []
    try {
      await watchDirectoryRecursive(films, watchedDirs, watchers, () => {})
      await watchDirectoryRecursive(series, watchedDirs, watchers, () => {})
      await watchDirectoryRecursive(path.join(films, UPLOAD_STAGING_DIR), watchedDirs, watchers, () => {})
    } finally {
      watchers.forEach((watcher) => watcher.close())
    }
    expect([...watchedDirs].sort()).toEqual([
      films,
      series,
      path.join(series, 'Kaamelott'),
      path.join(series, 'Kaamelott', 'Kaamelott S01'),
    ].sort())
  })
})

describe('the Médiathèque scanner', () => {
  it('finds no file of .leon-uploads', async () => {
    const { scanLocalFolder } = await import('@/lib/localScanner')
    expect((await scanLocalFolder(films)).map((file) => file.filepath)).toEqual([path.join(films, 'Dune.mkv')])
  })
})

describe('the removal of missing films', () => {
  it('takes a films folder holding only .leon-uploads for an empty folder', async () => {
    const { folderRefusal } = await import('@/lib/missing-films-guard')
    const onlyStaging = path.join(base, 'only-staging')
    await mkdir(path.join(onlyStaging, UPLOAD_STAGING_DIR), { recursive: true })
    expect(await folderRefusal(onlyStaging)).toMatchObject({ reason: 'folder' })
    expect(await folderRefusal(films)).toBeNull()
  })
})
