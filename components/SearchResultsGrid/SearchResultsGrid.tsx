/**
 * SearchResultsGrid - Grille de résultats de recherche
 * Mêmes cartes d'affiche que les rangées (PosterCard), en grille responsive
 */

'use client'

import { memo } from 'react'
import PosterCard from '@/components/PosterCard/PosterCard'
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
          <PosterCard
            key={movie.id}
            item={movie}
            onSelect={onMovieClick}
            sizes={IMAGE_SIZES.searchGridPoster}
            layout="grid"
          />
        ))}
      </div>
    </section>
  )
}

export default memo(SearchResultsGridComponent)