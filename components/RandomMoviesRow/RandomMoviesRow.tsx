/**
 * RandomMoviesRow - "À découvrir": ten films picked at random.
 */

'use client'

import { useState, useEffect, memo } from 'react'
import MovieRow from '@/components/MovieRow/MovieRow'
import type { GroupedMedia } from '@/app/api/media/grouped/route'

interface RandomMoviesRowProps {
  movies: GroupedMedia[]
  onMovieClick: (movie: GroupedMedia) => void
}

function RandomMoviesRowComponent({ movies, onMovieClick }: RandomMoviesRowProps) {
  const [randomMovies, setRandomMovies] = useState<GroupedMedia[]>([])

  useEffect(() => {
    const shuffled = [...movies].sort(() => Math.random() - 0.5)
    setRandomMovies(shuffled.slice(0, 10))
  }, [movies])

  return <MovieRow title="À découvrir" movies={randomMovies} onMovieClick={onMovieClick} />
}

export default memo(RandomMoviesRowComponent)
