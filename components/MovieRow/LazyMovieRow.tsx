/**
 * LazyMovieRow - lazy-loaded version of MovieRow.
 * Renders the posters only when the row comes near the viewport; until then,
 * empty cards keep the same footprint.
 */

'use client'

import { useLazyLoad } from '@/lib/hooks/useLazyLoad'
import { PosterRowPlaceholder } from '@/components/PosterRow/PosterRow'
import type { PosterCardItem } from '@/components/PosterCard/PosterCard'
import MovieRow, { type MovieRowProps } from './MovieRow'

export default function LazyMovieRow<T extends PosterCardItem>({
  title,
  movies,
  onMovieClick
}: MovieRowProps<T>) {
  const { ref, isVisible } = useLazyLoad<HTMLDivElement>({
    rootMargin: '200px', // Start loading 200px before the row enters the viewport
    triggerOnce: true
  })

  return (
    <div ref={ref}>
      {isVisible ? (
        <MovieRow title={title} movies={movies} onMovieClick={onMovieClick} />
      ) : (
        <PosterRowPlaceholder title={title} />
      )}
    </div>
  )
}
