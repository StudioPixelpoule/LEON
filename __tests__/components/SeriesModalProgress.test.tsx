// @vitest-environment jsdom
/**
 * The series sheet with its real progress hook, top (with the button) and episodes list:
 * which episode it offers, which episodes it marks as watched ("Vu"), and
 * that it shows what was just watched once the player closes.
 * Only the server (fetch), the player and the trailer are replaced.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import type { ImgHTMLAttributes } from 'react'
import SeriesModal from '@/components/SeriesModal/SeriesModal'

vi.mock('next/image', () => ({
  default: ({ src, alt }: ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={typeof src === 'string' ? src : ''} alt={alt} />
  ),
}))

vi.mock('@/components/SimpleVideoPlayer/SimpleVideoPlayer', () => ({
  default: ({ mediaId, onClose }: { mediaId?: string; onClose: () => void }) => (
    <div data-testid="player" data-media-id={mediaId}>
      <button type="button" onClick={onClose}>close-player</button>
    </div>
  ),
}))

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}))

vi.mock('@/components/SeriesModal/hooks/useSeriesTrailer', () => ({
  useSeriesTrailer: () => ({
    trailerKey: null,
    trailerEnded: false,
    trailerMuted: true,
    trailerRef: { current: null },
    setTrailerEnded: vi.fn(),
    setTrailerMuted: vi.fn(),
  }),
}))

function makeEpisode(season: number, number: number) {
  return {
    id: `s${season}e${number}`,
    season_number: season,
    episode_number: number,
    title: `Episode ${season}.${number}`,
    overview: '',
    still_url: null,
    filepath: `/media/series/s0${season}e0${number}.mkv`,
    air_date: '',
    rating: 0,
    runtime: 40,
  }
}

const serie = {
  id: 'series-1',
  title: 'La Série',
  overview: '',
  poster_url: null,
  backdrop_url: null,
  trailer_url: null,
  rating: 0,
  first_air_date: '',
  genres: [],
  seasons: [
    { season: 1, episodes: [makeEpisode(1, 1), makeEpisode(1, 2), makeEpisode(1, 3)] },
    { season: 2, episodes: [makeEpisode(2, 1)] },
  ],
}

interface ServerPosition { currentTime: number; duration: number | null; updatedAt: string }

/** What the server knows about the signed-in person, changed by the tests like a viewing would */
let positions: Record<string, ServerPosition>
let completed: Record<string, { watchedAt: string }>
let batchCalls: number
let batchFails: boolean

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function pick<T>(source: Record<string, T>, ids: string[]): Record<string, T> {
  const result: Record<string, T> = {}
  for (const id of ids) {
    if (source[id]) result[id] = source[id]
  }
  return result
}

async function openSheet() {
  render(<SeriesModal series={{ id: 'series-1', title: 'La Série' }} onClose={vi.fn()} />)
  // The sheet's title; the "Reprendre / Commencer" button sits under it (SeriesHero)
  await screen.findByRole('heading', { level: 1, name: 'La Série' })
}

/** The "Reprendre / Commencer" button, e.g. "Commencer S1E2" */
function mainButton(name: RegExp) {
  return screen.findByRole('button', { name })
}

function episodeRow(title: string): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(`^Lire ${title.replace('.', '\\.')},`) })
}

describe('series sheet: episode offered and episodes watched', () => {
  beforeEach(() => {
    positions = {}
    completed = {}
    batchCalls = 0
    batchFails = false
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/series/series-1')) return jsonResponse({ success: true, serie })
      if (url.startsWith('/api/credits-duration')) return jsonResponse({ success: false })
      if (url.startsWith('/api/playback-position/batch')) {
        batchCalls += 1
        if (batchFails) return jsonResponse({ error: 'Erreur serveur' }, 500)
        const ids = (new URL(url, 'http://localhost').searchParams.get('mediaIds') ?? '').split(',')
        return jsonResponse({ success: true, positions: pick(positions, ids), completed: pick(completed, ids) })
      }
      return new Response('not found', { status: 404 })
    }))
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('offers to start the first episode of a series never opened, and marks nothing as watched', async () => {
    await openSheet()

    expect(await mainButton(/^Commencer\s*S1E1$/)).toBeTruthy()
    expect(screen.queryByLabelText('Vu')).toBeNull()
  })

  it('marks a finished episode as watched and offers the next one', async () => {
    completed = { s1e1: { watchedAt: '2026-12-02T20:00:00Z' } }
    await openSheet()

    expect(await mainButton(/^Commencer\s*S1E2$/)).toBeTruthy()
    expect(within(episodeRow('Episode 1.1')).getByLabelText('Vu')).toBeTruthy()
    // Only that one: the others are not guessed
    expect(screen.getAllByLabelText('Vu')).toHaveLength(1)
    expect(within(episodeRow('Episode 1.2')).queryByLabelText('Vu')).toBeNull()
  })

  it('offers to resume the episode left in the middle, with its time remaining', async () => {
    positions = { s1e2: { currentTime: 600, duration: 2400, updatedAt: '2026-12-02T20:00:00Z' } }
    await openSheet()

    expect(await mainButton(/^Reprendre\s*S1E2$/)).toBeTruthy()
    expect(within(episodeRow('Episode 1.2')).getByText('30 min restantes')).toBeTruthy()
    expect(screen.queryByLabelText('Vu')).toBeNull()
  })

  it('shows the progress in progress, not "watched", for an episode finished then started again', async () => {
    completed = { s1e1: { watchedAt: '2026-12-01T20:00:00Z' } }
    positions = { s1e1: { currentTime: 1200, duration: 2400, updatedAt: '2026-12-02T20:00:00Z' } }
    await openSheet()

    expect(await mainButton(/^Reprendre\s*S1E1$/)).toBeTruthy()
    const row = episodeRow('Episode 1.1')
    expect(within(row).queryByLabelText('Vu')).toBeNull()
    expect(within(row).getByText('20 min restantes')).toBeTruthy()
  })

  it('offers the first episode of the next season after the last one of a season', async () => {
    completed = { s1e3: { watchedAt: '2026-12-02T20:00:00Z' } }
    await openSheet()

    expect(await mainButton(/^Commencer\s*S2E1$/)).toBeTruthy()
  })

  it('shows what was just watched when the player closes, without reloading the page', async () => {
    await openSheet()
    fireEvent.click(await mainButton(/^Commencer\s*S1E1$/))
    await screen.findByTestId('player')

    // The episode is watched to the end: history line, no position
    completed = { s1e1: { watchedAt: '2026-12-02T21:00:00Z' } }
    const callsBefore = batchCalls
    fireEvent.click(screen.getByText('close-player'))

    expect(await mainButton(/^Commencer\s*S1E2$/)).toBeTruthy()
    expect(within(episodeRow('Episode 1.1')).getByLabelText('Vu')).toBeTruthy()
    expect(batchCalls).toBeGreaterThan(callsBefore)
  })

  it('also shows a last position that reaches the server just after the player closed', async () => {
    await openSheet()
    fireEvent.click(await mainButton(/^Commencer\s*S1E1$/))
    await screen.findByTestId('player')

    fireEvent.click(screen.getByText('close-player'))
    // First reading: the server does not know yet
    expect(await mainButton(/^Commencer\s*S1E1$/)).toBeTruthy()

    // The message sent on leaving (sendBeacon) lands
    positions = { s1e1: { currentTime: 900, duration: 2400, updatedAt: '2026-12-02T21:00:00Z' } }

    expect(await screen.findByRole('button', { name: /^Reprendre\s*S1E1$/ }, { timeout: 4000 })).toBeTruthy()
  })

  it('keeps what the sheet shows when the refresh after the player fails', async () => {
    completed = { s1e1: { watchedAt: '2026-12-02T20:00:00Z' } }
    await openSheet()
    fireEvent.click(await mainButton(/^Commencer\s*S1E2$/))
    await screen.findByTestId('player')

    batchFails = true
    const callsBefore = batchCalls
    fireEvent.click(screen.getByText('close-player'))
    await vi.waitFor(() => expect(batchCalls).toBeGreaterThan(callsBefore))

    expect(await mainButton(/^Commencer\s*S1E2$/)).toBeTruthy()
    expect(within(episodeRow('Episode 1.1')).getByLabelText('Vu')).toBeTruthy()
  })
})
