/**
 * Where /api/subtitles/fetch may write (lib/subtitles/catalogue-video.ts):
 * the films and series folders only, never under /Volumes nor /tmp, and a
 * file name built by the server.
 */

import { describe, it, expect } from 'vitest'
import { subtitleCachePath, subtitleRoots } from '@/lib/subtitles/catalogue-video'

describe('subtitleRoots', () => {
  it('uses the folders of the NAS by default', () => {
    expect(subtitleRoots({})).toEqual(['/leon/media/films', '/leon/media/series'])
  })

  it('follows the films and series settings', () => {
    expect(subtitleRoots({ PCLOUD_LOCAL_PATH: '/data/films', PCLOUD_SERIES_PATH: '/data/series' }))
      .toEqual(['/data/films', '/data/series'])
  })

  it.each([
    ['/Volumes', '/Volumes'],
    ['a folder under /Volumes', '/Volumes/NAS/films'],
    ['/tmp', '/tmp'],
    ['a folder under /tmp', '/tmp/leon-hls'],
    ['a relative folder', 'films'],
  ])('drops %s even when a setting points there', (_label, folder) => {
    expect(subtitleRoots({ PCLOUD_LOCAL_PATH: folder })).toEqual(['/leon/media/series'])
  })
})

describe('subtitleCachePath', () => {
  it('puts « <video name>.<lang>.srt » next to the video', () => {
    expect(subtitleCachePath('/leon/media/films/Film/Film.mkv', 'fr', false)).toBe('/leon/media/films/Film/Film.fr.srt')
  })

  it('marks a forced subtitle', () => {
    expect(subtitleCachePath('/leon/media/films/Film/Film.mkv', 'en', true)).toBe('/leon/media/films/Film/Film.en.forced.srt')
  })

  it.each(['xx', '', '../fr', 'fr/..', 'fr.srt'])('refuses the language %j', (lang) => {
    expect(subtitleCachePath('/leon/media/films/Film/Film.mkv', lang, false)).toBeNull()
  })
})
