/**
 * PosterCard - a film or series poster that opens its details sheet.
 * Used by the rows (MovieRow) and the search results grid. A fine outline
 * frames it; on hover or when selected (keyboard, TV remote) the outline
 * brightens and the title, year, runtime and rating appear over the bottom of
 * the poster. Without a poster, the card shows its title on a dark ground.
 */

'use client'

import { useState, memo } from 'react'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { formatRating } from '@/lib/media-format'
import styles from './PosterCard.module.css'

export interface PosterCardItem {
  id: string
  title: string
  poster_url: string | null
  year?: number | null
  rating?: number | null
  formatted_runtime?: string | null
}

type PosterCardProps<T extends PosterCardItem> = {
  item: T
  onSelect: (item: T) => void
  /** `sizes` of the poster image, from IMAGE_SIZES, matching the layout */
  sizes: string
  /** 'row': fixed size from the tokens; 'grid': fills its grid cell (2:3) */
  layout?: 'row' | 'grid'
}

function PosterCardComponent<T extends PosterCardItem>({ item, onSelect, sizes, layout = 'row' }: PosterCardProps<T>) {
  // A poster that fails to load falls back to the title card, not a broken frame
  const [posterFailed, setPosterFailed] = useState(false)
  const hasPoster = Boolean(item.poster_url) && !posterFailed
  const rating = item.rating ?? 0

  const className = [
    styles.card,
    layout === 'grid' ? styles.grid : '',
    hasPoster ? '' : styles.noPoster,
  ].filter(Boolean).join(' ')

  return (
    <div
      className={className}
      onClick={() => onSelect(item)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect(item)
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={`Lire ${item.title}`}
    >
      {hasPoster && item.poster_url && (
        <TmdbImage
          src={item.poster_url}
          kind="poster"
          sizes={sizes}
          alt={item.title}
          width={240}
          height={360}
          className={styles.poster}
          onError={() => setPosterFailed(true)}
        />
      )}
      <div className={styles.info}>
        <h3 className={styles.infoTitle}>{item.title}</h3>
        {(item.year || item.formatted_runtime) && (
          <div className={styles.infoMeta}>
            {[item.year, item.formatted_runtime].filter(Boolean).join(' · ')}
          </div>
        )}
        {rating > 0 && (
          <div className={styles.infoRating}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z"/>
            </svg>
            {formatRating(rating)}
          </div>
        )}
      </div>
    </div>
  )
}

export default memo(PosterCardComponent) as typeof PosterCardComponent
