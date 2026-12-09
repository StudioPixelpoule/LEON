// @vitest-environment jsdom
/**
 * FRONT-2: featured film. Content and buttons are unchanged by the restyle;
 * the rating reads "7,0/10" and the synopsis opens with its first sentence.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import type { ImgHTMLAttributes } from 'react'
import HeroSection from '@/components/HeroSection/HeroSection'

vi.mock('next/image', () => ({
  default: ({ src, alt }: ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={typeof src === 'string' ? src : ''} alt={alt} />
  ),
}))

const movie = {
  id: 'movie-1',
  title: 'Le Flambeau, les aventuriers de Chupacabra',
  overview: 'Au revoir la villa et bonjour Chupacabra. Après LA FLAMME, Marc et 15 autres partent.',
  backdrop_url: '/backdrop.jpg',
  poster_url: '/poster.jpg',
  rating: 6.967,
  year: 2022,
  genres: null,
  formatted_runtime: '1h 28min',
}

afterEach(cleanup)

describe('HeroSection', () => {
  it('shows the title, the year, the runtime and the rating with one decimal and a comma', () => {
    render(<HeroSection movie={movie} onPlayClick={vi.fn()} onInfoClick={vi.fn()} />)

    expect(screen.getByRole('heading', { level: 1, name: movie.title })).toBeTruthy()
    expect(screen.getByText('2022')).toBeTruthy()
    expect(screen.getByText('1h 28min')).toBeTruthy()
    expect(screen.getByText('7,0/10')).toBeTruthy()
  })

  it('sets the first sentence of the synopsis apart from the rest', () => {
    render(<HeroSection movie={movie} onPlayClick={vi.fn()} onInfoClick={vi.fn()} />)

    const lead = screen.getByText('Au revoir la villa et bonjour Chupacabra.')
    expect(lead.tagName).toBe('SPAN')
    expect(lead.parentElement?.textContent).toBe(movie.overview)
  })

  it('keeps a one-sentence synopsis whole, with nothing set apart (FRONT-4)', () => {
    render(<HeroSection movie={{ ...movie, overview: 'Une seule phrase' }} onInfoClick={vi.fn()} />)

    const synopsis = screen.getByText('Une seule phrase')
    expect(synopsis.tagName).toBe('P')
    expect(synopsis.querySelector('span')).toBeNull()
  })

  it('wires « Lire » and « Plus d’infos » to their handlers', () => {
    const onPlayClick = vi.fn()
    const onInfoClick = vi.fn()
    render(<HeroSection movie={movie} onPlayClick={onPlayClick} onInfoClick={onInfoClick} />)

    fireEvent.click(screen.getByRole('button', { name: 'Lire' }))
    fireEvent.click(screen.getByRole('button', { name: "Plus d'infos" }))
    expect(onPlayClick).toHaveBeenCalledTimes(1)
    expect(onInfoClick).toHaveBeenCalledTimes(1)
  })

  it('shows no « Lire » when the page asks for none (series)', () => {
    render(<HeroSection movie={movie} onInfoClick={vi.fn()} showPlayButton={false} />)

    expect(screen.queryByRole('button', { name: 'Lire' })).toBeNull()
    expect(screen.getByRole('button', { name: "Plus d'infos" })).toBeTruthy()
  })
})
