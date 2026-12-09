/**
 * MovieRow - a titled row of film or series posters, scrolling sideways.
 * A click (or Enter, Space) on a poster hands the title to onMovieClick.
 */

'use client'

import { memo } from 'react'
import PosterRow from '@/components/PosterRow/PosterRow'
import PosterCard, { type PosterCardItem } from '@/components/PosterCard/PosterCard'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'

export type MovieRowProps<T extends PosterCardItem> = {
  title: string
  movies: T[]
  onMovieClick: (movie: T) => void
}

function MovieRowComponent<T extends PosterCardItem>({ title, movies, onMovieClick }: MovieRowProps<T>) {
  if (movies.length === 0) return null

  return (
    <PosterRow title={title} itemCount={movies.length}>
      {movies.map((movie) => (
        <PosterCard key={movie.id} item={movie} onSelect={onMovieClick} sizes={IMAGE_SIZES.rowPoster} />
      ))}
    </PosterRow>
  )
}

export default memo(MovieRowComponent) as typeof MovieRowComponent
