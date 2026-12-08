'use client'

import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import {
  RefreshCw,
  Search,
  X,
  Image as ImageIcon
} from 'lucide-react'
import styles from './PosterEditModal.module.css'
import { useAdminDialog } from '../hooks/useAdminDialog'
import type { TMDBResult } from '@/types/admin'

// ─── Types ───────────────────────────────────────────────────────────────────

interface PosterEditModalProps {
  type: 'movie' | 'series'
  title: string
  year?: number
  posterUrl?: string
  searchQuery: string
  setSearchQuery: (query: string) => void
  suggestions: TMDBResult[]
  searching: boolean
  saving: boolean
  onSearch: () => void
  onSelect: (tmdbId: number) => void
  onClose: () => void
}

// ─── Component ───────────────────────────────────────────────────────────────

/**
 * "Affiche" window of the Médiathèque: the current poster, a TMDB search and
 * its suggestions; choosing one hands its TMDB id to the screen.
 */
export function PosterEditModal({
  type,
  title,
  year,
  posterUrl,
  searchQuery,
  setSearchQuery,
  suggestions,
  searching,
  saving,
  onSearch,
  onSelect,
  onClose,
}: PosterEditModalProps) {
  // Escape closes, except while the poster is saved; the focus stays inside (ADMIN-6D)
  const dialog = useAdminDialog<HTMLDivElement>({ onClose, busy: saving })
  const hasPoster = posterUrl && !posterUrl.includes('placeholder')
  const placeholder = type === 'movie' ? 'Titre du film...' : 'Titre de la série...'
  const emptyLabel = type === 'movie'
    ? 'Recherchez le film pour voir les suggestions'
    : 'Recherchez la série pour voir les suggestions'

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        ref={dialog.ref}
        className={styles.window}
        role="dialog"
        aria-modal="true"
        aria-labelledby="poster-window-search"
        aria-busy={saving || undefined}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={dialog.onKeyDown}
      >
        <button type="button" className={styles.close} onClick={onClose} aria-label="Fermer la fenêtre">
          <X size={18} aria-hidden="true" />
        </button>

        <div className={styles.grid}>
          {/* Affiche actuelle */}
          <div className={styles.currentBlock}>
            <h3 className={styles.heading}>Affiche actuelle</h3>
            <div className={styles.current}>
              {hasPoster ? (
                <TmdbImage
                  src={posterUrl!}
                  kind="poster"
                  sizes={IMAGE_SIZES.adminPosterPreview}
                  alt={title}
                  width={280}
                  height={420}
                  className={styles.currentImage}
                />
              ) : (
                <div className={styles.empty}>
                  <ImageIcon size={40} aria-hidden="true" />
                </div>
              )}
            </div>
            <div>
              <h4 className={styles.mediaTitle}>{title}</h4>
              {year && <p className={styles.mediaYear}>{year}</p>}
            </div>
          </div>

          {/* Recherche TMDB */}
          <div>
            <h3 id="poster-window-search" className={styles.heading}>Rechercher sur TMDB</h3>
            <div className={styles.searchRow}>
              <input
                type="text"
                placeholder={placeholder}
                aria-label={type === 'movie' ? 'Titre du film' : 'Titre de la série'}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyPress={(e) => e.key === 'Enter' && onSearch()}
                className={styles.input}
              />
              <button
                type="button"
                className={styles.button}
                onClick={onSearch}
                disabled={searching || !searchQuery}
              >
                {searching ? <RefreshCw size={16} className={styles.spin} aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
                Rechercher
              </button>
            </div>

            {/* Résultats TMDB */}
            {suggestions.length > 0 && (
              <ul className={styles.choices}>
                {suggestions.map((result) => {
                  const displayTitle = type === 'series'
                    ? (result.name || result.title)
                    : result.title
                  const displayDate = type === 'series'
                    ? (result.first_air_date ? new Date(result.first_air_date).getFullYear() : 'N/A')
                    : new Date(result.release_date).getFullYear()

                  return (
                    <li key={result.id}>
                      <button type="button" className={styles.choice} onClick={() => onSelect(result.id)}>
                        <span className={styles.choicePoster}>
                          {result.poster_path ? (
                            <TmdbImage
                              src={`https://image.tmdb.org/t/p/w300${result.poster_path}`}
                              kind="poster"
                              sizes={IMAGE_SIZES.adminPosterChoice}
                              alt=""
                              width={120}
                              height={180}
                              className={styles.choiceImage}
                            />
                          ) : (
                            <span className={styles.empty}>
                              <ImageIcon size={24} aria-hidden="true" />
                            </span>
                          )}
                        </span>
                        <span className={styles.choiceTitle}>{displayTitle}</span>
                        <span className={styles.choiceYear}>{displayDate}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}

            {/* État vide */}
            {suggestions.length === 0 && !searching && (
              <div className={styles.placeholder}>
                <Search size={28} aria-hidden="true" />
                <p>{emptyLabel}</p>
              </div>
            )}
          </div>
        </div>

        {/* Overlay de sauvegarde */}
        {saving && (
          <div className={styles.saving} role="status">
            <RefreshCw size={28} className={styles.spin} aria-hidden="true" />
            <p>Validation en cours...</p>
          </div>
        )}
      </div>
    </div>
  )
}
