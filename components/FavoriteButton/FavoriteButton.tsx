/**
 * FavoriteButton: « Ma liste » in a film or series sheet. Outlined pill shared
 * with the featured film's « Plus d'infos » (styles/actions.module.css); a plus
 * while the title is not in the list, a check once it is. The state is also given to
 * screen readers (aria-pressed).
 */

'use client'

import { useFavorites } from '@/lib/hooks/useFavorites'
import styles from './FavoriteButton.module.css'

interface FavoriteButtonProps {
  mediaId: string
  mediaType?: 'movie' | 'series'
  onToggle?: (isFavorite: boolean) => void
}

export default function FavoriteButton({
  mediaId,
  mediaType = 'movie',
  onToggle
}: FavoriteButtonProps) {
  const { isFavorite, loading, toggleFavorite } = useFavorites({ mediaId, mediaType })

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation() // Empêcher la propagation au parent (card)
    if (loading) return
    await toggleFavorite()
    onToggle?.(!isFavorite)
  }

  return (
    <button
      type="button"
      className={styles.button}
      onClick={handleClick}
      // aria-disabled rather than disabled: a disabled button would drop the
      // keyboard or TV remote selection while the list is being updated
      aria-disabled={loading}
      aria-pressed={isFavorite}
      title={isFavorite ? 'Retirer de ma liste' : 'Ajouter à ma liste'}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {isFavorite ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : <path d="M12 5v14M5 12h14" />}
      </svg>
      Ma liste
    </button>
  )
}
