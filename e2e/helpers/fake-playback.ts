/**
 * A fake video for the player's look (FRONT-5), without the NAS's films.
 *
 * The catalogue stays real (pages, sheets, « Lire »); the player's requests
 * are answered here instead:
 *
 * - /api/hls (playlist) and /api/stream: a 6 s video, light on purpose (a
 *   selection outline must show on a light picture), made once with ffmpeg
 *   and kept in e2e/fixtures/player-stream (about 30 KB). With
 *   `{ clip: 'long' }`, a 2 min still of the same picture instead
 *   (e2e/fixtures/player-stream-long, about 55 KB, two 60 s segments): the
 *   next-episode card only comes for a video longer than a minute;
 * - /api/media-info: two audio tracks and two subtitles, so the « Audio et
 *   sous-titres » menu has something to show;
 * - /api/subtitles: an empty WebVTT file;
 * - /api/playback-position: no saved position, and no write reaches the
 *   database (saving, end of playback, the beacon sent when the player
 *   closes). The list of a series' progress (/batch) is a read and goes
 *   through.
 */

import fs from 'fs'
import path from 'path'
import type { Page, Route } from '@playwright/test'

/** Segments end in .mpegts, not .ts: TypeScript would read a .ts file as code */
const FIXTURES = {
  short: path.resolve(__dirname, '..', 'fixtures', 'player-stream'),
  long: path.resolve(__dirname, '..', 'fixtures', 'player-stream-long'),
} as const

export type FakeClip = keyof typeof FIXTURES

export interface FakePlaybackOptions {
  /** 'short' (6 s, the default) or 'long' (2 min, for the next-episode card) */
  clip?: FakeClip
}

/** Never served by LEON: only these routes answer it */
const SEGMENT_PATH = '/e2e-player-stream/'

export const FAKE_AUDIO_TRACKS = [
  { index: 1, language: 'fre', title: 'Français 5.1', codec: 'aac' },
  { index: 2, language: 'eng', title: 'English', codec: 'aac' },
]

export const FAKE_SUBTITLE_TRACKS = [
  { index: 3, language: 'fre', title: 'Français', codec: 'subrip', forced: false },
  { index: 4, language: 'eng', title: 'English', codec: 'subrip', forced: false },
]

function playlist(dir: string): string {
  return fs.readFileSync(path.join(dir, 'stream.m3u8'), 'utf8')
    .replace(/^(segment\d+\.mpegts)$/gm, `${SEGMENT_PATH}$1`)
}

function serveFile(route: Route, dir: string, file: string, contentType: string) {
  return route.fulfill({
    status: 200,
    contentType,
    body: fs.readFileSync(path.join(dir, file)),
  })
}

/** Answers the player's requests of this page with the fake video (see above) */
export async function routeFakePlayback(page: Page, { clip = 'short' }: FakePlaybackOptions = {}): Promise<void> {
  const dir = FIXTURES[clip]

  await page.route(/\/api\/hls\?/, (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('playlist') === 'true') {
      return route.fulfill({ status: 200, contentType: 'application/vnd.apple.mpegurl', body: playlist(dir) })
    }
    return route.fulfill({ status: 404, body: '' })
  })

  await page.route(`**${SEGMENT_PATH}*`, (route) => {
    const file = path.basename(new URL(route.request().url()).pathname)
    return serveFile(route, dir, file, 'video/mp2t')
  })

  await page.route(/\/api\/stream(-audio)?\?/, (route) => serveFile(route, dir, 'clip.mp4', 'video/mp4'))

  await page.route(/\/api\/media-info\?/, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ audioTracks: FAKE_AUDIO_TRACKS, subtitleTracks: FAKE_SUBTITLE_TRACKS }),
  }))

  await page.route(/\/api\/subtitles/, (route) => route.fulfill({
    status: 200,
    contentType: 'text/vtt',
    body: 'WEBVTT\n\n',
  }))

  await page.route(/\/api\/playback-position(\/beacon)?(\?|$)/, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(route.request().method() === 'GET' ? { currentTime: 0, duration: 0 } : { success: true }),
  }))
}
