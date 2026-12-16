// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import SeriesModal from '@/components/SeriesModal/SeriesModal'
import { INCIDENTS_URL, resetIncidentReports } from '@/lib/incidents/report'

interface PlayerStubProps {
  mediaId?: string
  mediaType?: string
  nextEpisode?: { id: string }
  onNextEpisode?: (preferences: Record<string, never>) => void
  onClose: () => void
  src?: string
  title?: string
  subtitle?: string
  allSeasons?: { seasonNumber: number }[]
}

vi.mock('@/components/SimpleVideoPlayer/SimpleVideoPlayer', () => ({
  default: ({ mediaId, mediaType, nextEpisode, onNextEpisode, onClose, src, title, subtitle, allSeasons }: PlayerStubProps) => (
    <div
      data-testid="player"
      data-media-id={mediaId}
      data-media-type={mediaType}
      data-next-id={nextEpisode?.id}
      data-src={src}
      data-title={title}
      data-subtitle={subtitle}
      data-seasons={allSeasons ? allSeasons.length : undefined}
    >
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
    nextAction: 'start',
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

// What the "Continuer le visionnage" row holds about the episode (/api/media/in-progress)
const knownEpisode = {
  id: 'ep-2',
  title: 'La Série',
  subtitle: 'S1E2 · Episode 2',
  filepath: '/media/series/s01e02.mkv',
  still_url: null,
  backdrop_url: null,
  series_id: 'series-1',
  season_number: 1,
  episode_number: 2,
}

/** A series request the test answers when it chooses to */
function deferredSeries() {
  let settle: (response: Response | Error) => void = () => {}
  const pending = new Promise<Response>((resolve, reject) => {
    settle = value => (value instanceof Error ? reject(value) : resolve(value))
  })
  return { pending, settle }
}

describe('SeriesModal direct resume with a known episode', () => {
  let seriesRequests: ReturnType<typeof deferredSeries>[]
  let seriesCalls: number

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    seriesRequests = []
    seriesCalls = 0
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/series/series-1')) {
        seriesCalls += 1
        const request = deferredSeries()
        seriesRequests.push(request)
        return request.pending
      }
      if (url.startsWith('/api/credits-duration')) return Promise.resolve(jsonResponse({ success: false }))
      return Promise.resolve(new Response('not found', { status: 404 }))
    }))
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function renderResume(onClose = vi.fn()) {
    render(
      <SeriesModal
        series={{ id: 'series-1', title: 'La Série' }}
        onClose={onClose}
        autoPlayEpisodeId={knownEpisode.id}
        autoPlayEpisode={knownEpisode}
      />
    )
    return onClose
  }

  async function answerSeries(response: Response | Error, index = 0) {
    await act(async () => {
      seriesRequests[index].settle(response)
      await Promise.resolve()
    })
  }

  it('renders the player on the first render, before the series is loaded', () => {
    renderResume()

    // Synchronous: no intermediate "Chargement..." screen
    const player = screen.getByTestId('player')
    expect(screen.queryByText('Chargement...')).toBeNull()
    expect(player.getAttribute('data-media-id')).toBe('ep-2')
    expect(player.getAttribute('data-media-type')).toBe('episode')
    expect(player.getAttribute('data-src')).toBe(
      `/api/hls?path=${encodeURIComponent('/media/series/s01e02.mkv')}&playlist=true`
    )
    expect(player.getAttribute('data-title')).toBe('La Série')
    expect(player.getAttribute('data-subtitle')).toBe('S1E2 · Episode 2')
    // The series is being loaded behind the player, and is not there yet
    expect(seriesCalls).toBe(1)
    expect(player.getAttribute('data-next-id')).toBeNull()
    expect(player.getAttribute('data-seasons')).toBeNull()
  })

  it('offers the next episode and the episodes list once the series is loaded, without restarting the player', async () => {
    renderResume()
    const player = screen.getByTestId('player')
    const srcBefore = player.getAttribute('data-src')

    await answerSeries(jsonResponse({ success: true, serie }))

    await vi.waitFor(() => {
      expect(screen.getByTestId('player').getAttribute('data-next-id')).toBe('ep-3')
    })
    // Same player element, same source: playback was not interrupted
    expect(screen.getByTestId('player')).toBe(player)
    expect(player.getAttribute('data-src')).toBe(srcBefore)
    expect(player.getAttribute('data-media-id')).toBe('ep-2')
    expect(player.getAttribute('data-seasons')).toBe('1')
    expect(screen.queryByTestId('series-sheet')).toBeNull()

    // Chaining works as when started from the sheet
    fireEvent.click(screen.getByText('next'))
    await vi.waitFor(() => {
      expect(screen.getByTestId('player').getAttribute('data-media-id')).toBe('ep-3')
    })
  })

  it('returns to the page when the player is closed, before or after the series is loaded', async () => {
    const onClose = renderResume()
    fireEvent.click(screen.getByText('close-player'))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('series-sheet')).toBeNull()
    cleanup()

    const onCloseLoaded = renderResume()
    await answerSeries(jsonResponse({ success: true, serie }), 1)
    await vi.waitFor(() => {
      expect(screen.getByTestId('player').getAttribute('data-next-id')).toBe('ep-3')
    })
    fireEvent.click(screen.getByText('close-player'))
    expect(onCloseLoaded).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('series-sheet')).toBeNull()
  })

  it('keeps playing, without a next episode, when the series cannot be loaded', async () => {
    const onClose = renderResume()
    const player = screen.getByTestId('player')

    await answerSeries(new Error('network down'))

    expect(screen.getByTestId('player')).toBe(player)
    expect(player.getAttribute('data-media-id')).toBe('ep-2')
    expect(player.getAttribute('data-next-id')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()

    // And the player still closes back to the page
    fireEvent.click(screen.getByText('close-player'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps playing when the server refuses the series', async () => {
    renderResume()
    const player = screen.getByTestId('player')

    await answerSeries(new Response(JSON.stringify({ error: 'Erreur serveur' }), { status: 500 }))

    expect(screen.getByTestId('player')).toBe(player)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('waits for the series when the known episode has no file to play', async () => {
    render(
      <SeriesModal
        series={{ id: 'series-1', title: 'La Série' }}
        onClose={vi.fn()}
        autoPlayEpisodeId="ep-2"
        autoPlayEpisode={{ ...knownEpisode, filepath: undefined }}
      />
    )
    expect(screen.queryByTestId('player')).toBeNull()

    await answerSeries(jsonResponse({ success: true, serie }))

    const player = await screen.findByTestId('player')
    expect(player.getAttribute('data-media-id')).toBe('ep-2')
    expect(player.getAttribute('data-next-id')).toBe('ep-3')
  })
})

describe('SeriesModal when the series cannot be loaded', () => {
  const MESSAGE = 'Cette série ne peut pas être chargée pour l\'instant.'
  let failing: boolean
  let seriesCalls: number

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    failing = true
    seriesCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/series/series-1')) {
        seriesCalls += 1
        if (failing) throw new Error('network down')
        return jsonResponse({ success: true, serie })
      }
      if (url.startsWith('/api/credits-duration')) return jsonResponse({ success: false })
      return new Response('not found', { status: 404 })
    }))
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('shows a clear message with two keyboard-reachable buttons (sheet opened from "i")', async () => {
    render(<SeriesModal series={{ id: 'series-1', title: 'La Série' }} onClose={vi.fn()} />)

    expect((await screen.findByRole('alert')).textContent).toContain(MESSAGE)
    expect(screen.queryByText('Chargement...')).toBeNull()
    expect(screen.queryByTestId('series-sheet')).toBeNull()

    const retry = screen.getByRole('button', { name: 'Réessayer' })
    const close = screen.getByRole('button', { name: 'Fermer' })
    // Focus lands on "Réessayer": OK on a TV remote acts at once
    expect(document.activeElement).toBe(retry)
    for (const button of [retry, close]) {
      // Native buttons: Enter and Space activate them, on a keyboard as on a TV remote
      expect(button.tagName).toBe('BUTTON')
      expect(button.getAttribute('type')).toBe('button')
      expect(button.tabIndex).toBe(0)
      button.focus()
      expect(document.activeElement).toBe(button)
    }
  })

  it('"Réessayer" loads the series again and shows the sheet', async () => {
    render(<SeriesModal series={{ id: 'series-1', title: 'La Série' }} onClose={vi.fn()} />)
    const retry = await screen.findByRole('button', { name: 'Réessayer' })
    expect(seriesCalls).toBe(1)

    // Still failing: the message comes back
    fireEvent.click(retry)
    await vi.waitFor(() => expect(seriesCalls).toBe(2))
    expect(await screen.findByRole('alert')).toBeTruthy()

    failing = false
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))

    expect(await screen.findByTestId('series-sheet')).toBeTruthy()
    expect(seriesCalls).toBe(3)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('reports the message once as a sheet incident, naming the series, even when « Réessayer » fails again (ALERTES-2)', async () => {
    resetIncidentReports()
    const fetchMock = vi.mocked(fetch)
    const reports = () => fetchMock.mock.calls
      .filter(([url]) => String(url) === INCIDENTS_URL)
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)))
    render(<SeriesModal series={{ id: 'series-1', title: 'La Série' }} onClose={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Réessayer' }))
    await vi.waitFor(() => expect(seriesCalls).toBe(2))
    expect(await screen.findByRole('alert')).toBeTruthy()

    expect(reports()).toEqual([{
      kind: 'sheet',
      detail: 'Série « La Série » (series-1) : /api/series/series-1 : network down',
    }])
  })

  it('"Fermer" closes the modal', async () => {
    const onClose = vi.fn()
    render(<SeriesModal series={{ id: 'series-1', title: 'La Série' }} onClose={onClose} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Fermer' }))

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows the same message when the server answers with an error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Série introuvable' }), { status: 404 })))
    render(<SeriesModal series={{ id: 'series-1', title: 'La Série' }} onClose={vi.fn()} />)

    expect((await screen.findByRole('alert')).textContent).toContain(MESSAGE)
  })

  it('direct resume with nothing started: the message, then "Réessayer" starts the episode', async () => {
    const onClose = vi.fn()
    render(<SeriesModal series={{ id: 'series-1', title: 'La Série' }} onClose={onClose} autoPlayEpisodeId="ep-2" />)

    expect((await screen.findByRole('alert')).textContent).toContain(MESSAGE)
    expect(screen.queryByTestId('player')).toBeNull()
    expect(screen.queryByTestId('series-sheet')).toBeNull()

    failing = false
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))

    const player = await screen.findByTestId('player')
    expect(player.getAttribute('data-media-id')).toBe('ep-2')
    expect(player.getAttribute('data-next-id')).toBe('ep-3')
    expect(screen.queryByTestId('series-sheet')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })
})
