// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import SeriesModal from '@/components/SeriesModal/SeriesModal'

interface PlayerStubProps {
  mediaId?: string
  mediaType?: string
  nextEpisode?: { id: string }
  onNextEpisode?: (preferences: Record<string, never>) => void
  onClose: () => void
}

vi.mock('@/components/SimpleVideoPlayer/SimpleVideoPlayer', () => ({
  default: ({ mediaId, mediaType, nextEpisode, onNextEpisode, onClose }: PlayerStubProps) => (
    <div data-testid="player" data-media-id={mediaId} data-media-type={mediaType} data-next-id={nextEpisode?.id}>
      <button type="button" onClick={() => onNextEpisode?.({})}>next</button>
      <button type="button" onClick={onClose}>close-player</button>
    </div>
  ),
}))

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}))

// Stable identity, like the real hook's useCallback: a new function on every
// render would make useSeriesDetails refetch in a loop
const loadProgress = vi.hoisted(() => vi.fn())

vi.mock('@/components/SeriesModal/hooks/useEpisodeProgress', () => ({
  useEpisodeProgress: () => ({
    episodeProgress: new Map(),
    nextToWatch: null,
    loadProgress,
    getEpisodeProgressPercent: () => 0,
    isEpisodeCompleted: () => false,
    formatTimeRemaining: () => '',
  }),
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

vi.mock('@/components/SeriesModal/SeriesHero', () => ({
  SeriesHero: () => <div data-testid="series-sheet" />,
}))
vi.mock('@/components/SeriesModal/SeriesMetadata', () => ({
  SeriesMetadata: () => null,
}))
vi.mock('@/components/SeriesModal/SeriesEpisodesList', () => ({
  SeriesEpisodesList: () => null,
}))

function makeEpisode(id: string, episodeNumber: number) {
  return {
    id,
    season_number: 1,
    episode_number: episodeNumber,
    title: `Episode ${episodeNumber}`,
    overview: '',
    still_url: null,
    filepath: `/media/series/s01e0${episodeNumber}.mkv`,
    air_date: '',
    rating: 0,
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
  seasons: [{ season: 1, episodes: [makeEpisode('ep-1', 1), makeEpisode('ep-2', 2), makeEpisode('ep-3', 3)] }],
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('SeriesModal direct resume', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/series/series-1')) return jsonResponse({ success: true, serie })
      if (url.startsWith('/api/credits-duration')) return jsonResponse({ success: false })
      return new Response('not found', { status: 404 })
    }))
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('opens the player on the requested episode without showing the sheet', async () => {
    const onClose = vi.fn()
    render(<SeriesModal series={{ id: 'series-1', title: 'La Série' }} onClose={onClose} autoPlayEpisodeId="ep-2" />)

    const player = await screen.findByTestId('player')

    expect(player.getAttribute('data-media-id')).toBe('ep-2')
    expect(player.getAttribute('data-media-type')).toBe('episode')
    // Same chaining as when started from the sheet
    expect(player.getAttribute('data-next-id')).toBe('ep-3')
    expect(screen.queryByTestId('series-sheet')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('returns to the page, not to the sheet, when the player is closed', async () => {
    const onClose = vi.fn()
    render(<SeriesModal series={{ id: 'series-1', title: 'La Série' }} onClose={onClose} autoPlayEpisodeId="ep-2" />)

    await screen.findByTestId('player')
    fireEvent.click(screen.getByText('close-player'))

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('series-sheet')).toBeNull()
  })

  it('still returns to the page after moving on to the next episode', async () => {
    const onClose = vi.fn()
    render(<SeriesModal series={{ id: 'series-1', title: 'La Série' }} onClose={onClose} autoPlayEpisodeId="ep-2" />)

    await screen.findByTestId('player')
    fireEvent.click(screen.getByText('next'))

    await vi.waitFor(() => {
      expect(screen.getByTestId('player').getAttribute('data-media-id')).toBe('ep-3')
    })
    expect(screen.queryByTestId('series-sheet')).toBeNull()

    fireEvent.click(screen.getByText('close-player'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows the sheet when the requested episode does not exist', async () => {
    const onClose = vi.fn()
    render(<SeriesModal series={{ id: 'series-1', title: 'La Série' }} onClose={onClose} autoPlayEpisodeId="gone" />)

    expect(await screen.findByTestId('series-sheet')).toBeTruthy()
    expect(screen.queryByTestId('player')).toBeNull()
  })

  it('shows the sheet when opened without direct resume', async () => {
    render(<SeriesModal series={{ id: 'series-1', title: 'La Série' }} onClose={vi.fn()} />)

    expect(await screen.findByTestId('series-sheet')).toBeTruthy()
    expect(screen.queryByTestId('player')).toBeNull()
  })
})
