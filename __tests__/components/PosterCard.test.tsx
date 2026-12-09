// @vitest-environment jsdom
/**
 * FRONT-3: poster card of the rows and of the search results. Same action as
 * before the restyle (Enter, Space or a click opens the title); the details
 * shown over the poster; a readable title when the poster is missing.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import type { ImgHTMLAttributes } from 'react'
import PosterCard from '@/components/PosterCard/PosterCard'
import MovieRow from '@/components/MovieRow/MovieRow'

vi.mock('next/image', () => ({
  default: ({ src, alt, onError }: ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={typeof src === 'string' ? src : ''} alt={alt} onError={onError} />
  ),
}))

const movie = {
  id: 'movie-1',
  title: 'Mickey 17',
  poster_url: '/mickey.jpg',
  year: 2025,
  formatted_runtime: '2h 17min',
  rating: 6.967,
}

afterEach(cleanup)

describe('PosterCard', () => {
  it('opens the title on a click, on Enter and on Space', () => {
    const onSelect = vi.fn()
    render(<PosterCard item={movie} onSelect={onSelect} sizes="240px" />)

    const card = screen.getByRole('button', { name: 'Lire Mickey 17' })
    expect(card.tabIndex).toBe(0)
    fireEvent.click(card)
    fireEvent.keyDown(card, { key: 'Enter' })
    fireEvent.keyDown(card, { key: ' ' })
    expect(onSelect).toHaveBeenCalledTimes(3)
    expect(onSelect.mock.calls[0][0]).toBe(movie)
  })

  it('carries the title, the year and runtime, and the rating with one decimal and a comma', () => {
    render(<PosterCard item={movie} onSelect={vi.fn()} sizes="240px" />)

    expect(screen.getByRole('heading', { level: 3, name: 'Mickey 17' })).toBeTruthy()
    expect(screen.getByText('2025 · 2h 17min')).toBeTruthy()
    expect(screen.getByText('7,0')).toBeTruthy()
  })

  it('shows no rating line for an unrated title, not a stray 0', () => {
    const { container } = render(<PosterCard item={{ ...movie, rating: 0 }} onSelect={vi.fn()} sizes="240px" />)

    expect(container.textContent).not.toMatch(/0,0|17min0/)
    expect(container.querySelector('svg')).toBeNull()
  })

  it('shows the title without an image when the poster is missing or fails to load', () => {
    const { rerender, container } = render(
      <PosterCard item={{ ...movie, poster_url: null }} onSelect={vi.fn()} sizes="240px" />
    )
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('Mickey 17')).toBeTruthy()

    rerender(<PosterCard key="other" item={{ ...movie, id: 'movie-2' }} onSelect={vi.fn()} sizes="240px" />)
    fireEvent.error(container.querySelector('img') as HTMLImageElement)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('Mickey 17')).toBeTruthy()
  })
})

describe('MovieRow', () => {
  it('renders its title and one card per title, nothing when empty', () => {
    const { container, rerender } = render(
      <MovieRow title="Derniers ajouts" movies={[movie, { ...movie, id: 'movie-2', title: 'Anora' }]} onMovieClick={vi.fn()} />
    )
    expect(screen.getByRole('heading', { level: 2, name: 'Derniers ajouts' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /^Lire / })).toHaveLength(2)

    rerender(<MovieRow title="Derniers ajouts" movies={[]} onMovieClick={vi.fn()} />)
    expect(container.innerHTML).toBe('')
  })
})
