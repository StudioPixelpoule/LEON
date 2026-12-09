// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
import type { ImgHTMLAttributes } from 'react'
import ContinueWatchingRow from '@/components/ContinueWatchingRow/ContinueWatchingRow'

vi.mock('next/image', () => ({
  default: ({ src, alt }: ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={typeof src === 'string' ? src : ''} alt={alt} />
  ),
}))

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}))

const movie = {
  id: 'movie-1',
  title: 'Le Film',
  year: 2020,
  poster_url: '/film.jpg',
  content_type: 'movie',
  position: 600,
  saved_duration: 6000,
  progress_percent: 10,
  playback_updated_at: '2026-12-01T10:00:00Z',
}

const episode = {
  id: 'episode-7',
  title: 'La Série',
  subtitle: 'S1E3 · Le Pilote',
  poster_url: '/serie.jpg',
  content_type: 'episode',
  series_id: 'series-1',
  season_number: 1,
  episode_number: 3,
  filepath: '/media/series/s01e03.mkv',
  still_url: '/still.jpg',
  position: 300,
  saved_duration: 3000,
  progress_percent: 10,
  playback_updated_at: '2026-12-01T11:00:00Z',
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()

function setup() {
  const handlers = {
    onMovieClick: vi.fn(),
    onMoviePlay: vi.fn(),
    onEpisodePlay: vi.fn(),
    onEpisodeInfo: vi.fn(),
    onRefresh: vi.fn(),
  }
  render(<ContinueWatchingRow {...handlers} />)
  return handlers
}

describe('ContinueWatchingRow', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.startsWith('/api/media/in-progress')) {
        return jsonResponse({ success: true, media: [movie, episode] })
      }
      if (url.startsWith('/api/playback-position') && init?.method === 'DELETE') {
        return jsonResponse({ success: true })
      }
      return new Response('not found', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('resumes a movie directly when its poster is clicked', async () => {
    const handlers = setup()

    fireEvent.click(await screen.findByRole('button', { name: 'Reprendre la lecture de Le Film' }))

    expect(handlers.onMoviePlay).toHaveBeenCalledTimes(1)
    expect(handlers.onMoviePlay.mock.calls[0][0]).toMatchObject({ id: 'movie-1' })
    expect(handlers.onMovieClick).not.toHaveBeenCalled()
    expect(handlers.onEpisodePlay).not.toHaveBeenCalled()
  })

  it('resumes an episode directly when its poster is clicked', async () => {
    const handlers = setup()

    fireEvent.click(
      await screen.findByRole('button', { name: 'Reprendre la lecture de La Série, S1E3 · Le Pilote' })
    )

    expect(handlers.onEpisodePlay).toHaveBeenCalledTimes(1)
    expect(handlers.onEpisodePlay.mock.calls[0][0]).toMatchObject({
      id: 'episode-7',
      series_id: 'series-1',
    })
    expect(handlers.onEpisodeInfo).not.toHaveBeenCalled()
    expect(handlers.onMoviePlay).not.toHaveBeenCalled()
  })

  it('hands over what it knows of the episode, enough to start the player at once', async () => {
    const handlers = setup()

    fireEvent.click(
      await screen.findByRole('button', { name: 'Reprendre la lecture de La Série, S1E3 · Le Pilote' })
    )

    // Everything SeriesModal needs to open the player without loading the series first
    expect(handlers.onEpisodePlay.mock.calls[0][0]).toMatchObject({
      id: 'episode-7',
      filepath: '/media/series/s01e03.mkv',
      subtitle: 'S1E3 · Le Pilote',
      season_number: 1,
      episode_number: 3,
      still_url: '/still.jpg',
    })
  })

  it('opens the details sheet from the "i" button without starting playback', async () => {
    const handlers = setup()

    fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir la fiche de Le Film' }))
    expect(handlers.onMovieClick).toHaveBeenCalledTimes(1)
    expect(handlers.onMovieClick.mock.calls[0][0]).toMatchObject({ id: 'movie-1' })

    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la fiche de La Série' }))
    expect(handlers.onEpisodeInfo).toHaveBeenCalledTimes(1)
    expect(handlers.onEpisodeInfo.mock.calls[0][0]).toMatchObject({ series_id: 'series-1' })

    expect(handlers.onMoviePlay).not.toHaveBeenCalled()
    expect(handlers.onEpisodePlay).not.toHaveBeenCalled()
  })

  it('removes the title from the list with the cross, without playing or opening it', async () => {
    const handlers = setup()

    fireEvent.click(await screen.findByRole('button', { name: 'Retirer Le Film de la liste' }))

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Reprendre la lecture de Le Film' })).toBeNull()
    })
    const deleteCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE')
    expect(deleteCall).toBeDefined()
    expect(String(deleteCall?.[0])).toBe('/api/playback-position?mediaId=movie-1')

    // The other card is untouched
    expect(screen.getByRole('button', { name: /^Reprendre la lecture de La Série/ })).toBeTruthy()
    expect(handlers.onMoviePlay).not.toHaveBeenCalled()
    expect(handlers.onMovieClick).not.toHaveBeenCalled()
  })

  it('exposes poster, "i" and cross as three separate keyboard-reachable buttons', async () => {
    setup()

    const play = await screen.findByRole('button', { name: 'Reprendre la lecture de Le Film' })
    const card = play.parentElement as HTMLElement
    const buttons = within(card).getAllByRole('button')

    // Tab order follows the DOM: poster, then "i", then the cross
    expect(buttons.map(b => b.getAttribute('aria-label'))).toEqual([
      'Reprendre la lecture de Le Film',
      'Ouvrir la fiche de Le Film',
      'Retirer Le Film de la liste',
    ])

    for (const button of buttons) {
      // Native buttons: Enter and Space activate them, on a keyboard as on a TV remote
      expect(button.tagName).toBe('BUTTON')
      expect(button.getAttribute('type')).toBe('button')
      expect(button.tabIndex).toBe(0)
      // No button nested in another interactive element
      expect(button.querySelector('button, a, [role="button"]')).toBeNull()
      expect(button.parentElement?.closest('button, a, [role="button"]')).toBeNull()

      button.focus()
      expect(document.activeElement).toBe(button)
    }
  })

  it('writes the title or « Série, S1 É3 » and the time left under each poster', async () => {
    setup()

    await screen.findByRole('button', { name: 'Reprendre la lecture de Le Film' })
    // 600 s watched out of 6000 s: 90 minutes left
    expect(screen.getByText('Le Film')).toBeTruthy()
    expect(screen.getByText('reste 1 h 30')).toBeTruthy()
    // 300 s watched out of 3000 s: 45 minutes left
    expect(screen.getByText('La Série, S1 É3')).toBeTruthy()
    expect(screen.getByText('reste 45 min')).toBeTruthy()
  })

  it('shows the title on the dark card when a poster is missing', async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ success: true, media: [{ ...movie, poster_url: null }] })
    )
    setup()

    const play = await screen.findByRole('button', { name: 'Reprendre la lecture de Le Film' })
    const poster = play.parentElement as HTMLElement
    expect(poster.querySelector('img')).toBeNull()
    expect(within(poster).getByText('Le Film')).toBeTruthy()
  })

  it('falls back to the details sheet when no direct playback handler is given', async () => {
    const onMovieClick = vi.fn()
    render(<ContinueWatchingRow onMovieClick={onMovieClick} onRefresh={vi.fn()} filter="movies" />)

    fireEvent.click(await screen.findByRole('button', { name: 'Reprendre la lecture de Le Film' }))

    expect(onMovieClick).toHaveBeenCalledTimes(1)
    // filter="movies" hides the episode
    expect(screen.queryByRole('button', { name: /La Série/ })).toBeNull()
  })
})
