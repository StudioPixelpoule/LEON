/**
 * SearchResultsGrid - Grille de résultats de recherche
 * Style identique à MovieRow mais en grille responsive
 */

'use client'

import { memo } from 'react'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import type { GroupedMedia } from '@/app/api/media/grouped/route'
import styles from './SearchResultsGrid.module.css'

interface SearchResultsGridProps {
  movies: GroupedMedia[]
  query: string
  onMovieClick: (movie: GroupedMedia) => void
}

function SearchResultsGridComponent({ movies, query, onMovieClick }: SearchResultsGridProps) {
  if (movies.length === 0) {
    return (
      <div className={styles.container}>
        <h2 className={styles.title}>Résultats pour &quot;{query}&quot;</h2>
        <div className={styles.noResults}>
          <h3>Aucun résultat trouvé</h3>
          <p>Essayez avec un autre titre, acteur ou genre.</p>
        </div>
      </div>
    )
  }

  return (
    <section className={styles.container}>
      <h2 className={styles.title}>Résultats pour &quot;{query}&quot; ({movies.length})</h2>
      <div className={styles.grid}>
        {movies.map((movie) => (
          <div
            key={movie.id}
            className={styles.card}
            onClick={() => onMovieClick(movie)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onMovieClick(movie)
              }
            }}
            role="button"
            tabIndex={0}
            aria-label={`Lire ${movie.title}`}
          >
            <TmdbImage
              src={movie.poster_url || '/placeholder-poster.svg'}
              kind="poster"
              sizes={IMAGE_SIZES.searchGridPoster}
              alt={movie.title}
              width={240}
              height={360}
              className={styles.poster}
            />
            <div className={styles.cardHover}>
              <h3 className={styles.cardTitle}>{movie.title}</h3>
              <div className={styles.cardMeta}>
                {movie.year && <span>{movie.year}</span>}
                {movie.formatted_runtime && (
                  <>
                    <span>·</span>
                    <span>{movie.formatted_runtime}</span>
                  </>
                )}
              </div>
              {movie.rating && movie.rating > 0 && (
                <div className={styles.cardRating}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z"/>
                  </svg>
                  <span>{movie.rating.toFixed(1)}</span>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

export default memo(SearchResultsGridComponent)