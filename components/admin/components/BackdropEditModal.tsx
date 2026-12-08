'use client'

import { useState, useCallback } from 'react'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import { X, RefreshCw, ImageIcon } from 'lucide-react'
import styles from './BackdropEditModal.module.css'
import { useAdminDialog } from '../hooks/useAdminDialog'
import { sessionFetch } from '@/lib/session-client'

// ─── Types ───────────────────────────────────────────────────────────────────

interface BackdropOption {
  url: string
  thumbnail: string
  width: number
  height: number
  voteAverage: number
  language: string | null
}

interface BackdropEditModalProps {
  tmdbId: number
  type: 'movie' | 'series'
  title: string
  currentBackdropUrl?: string
  onSelect: (url: string) => void
  onClose: () => void
}

// ─── Composant ───────────────────────────────────────────────────────────────

/**
 * Background image choice of the Fiche ("Modifier" tab): the current image
 * and the TMDB images of the media; choosing one hands its address back.
 */

export function BackdropEditModal({
  tmdbId,
  type,
  title,
  currentBackdropUrl,
  onSelect,
  onClose,
}: BackdropEditModalProps) {
  // Opened inside the Fiche: Escape closes this window only (ADMIN-6D)
  const dialog = useAdminDialog<HTMLDivElement>({ onClose })
  const [backdrops, setBackdrops] = useState<BackdropOption[]>([])
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const loadBackdrops = useCallback(async () => {
    setLoading(true)
    try {
      const response = await sessionFetch(
        `/api/admin/tmdb-images?tmdbId=${tmdbId}&type=${type}`,
        { credentials: 'include' }
      )
      const data = await response.json()
      if (data.success) {
        setBackdrops(data.backdrops)
      }
    } catch (error) {
      console.error('[BACKDROP] Erreur chargement:', error)
    } finally {
      setLoading(false)
      setLoaded(true)
    }
  }, [tmdbId, type])

  if (!loaded && !loading) {
    loadBackdrops()
  }

  const hasCurrentBackdrop = currentBackdropUrl && !currentBackdropUrl.includes('placeholder')
  const count = `${backdrops.length} image${backdrops.length !== 1 ? 's' : ''} disponible${backdrops.length !== 1 ? 's' : ''} sur TMDB`

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        ref={dialog.ref}
        className={styles.window}
        role="dialog"
        aria-modal="true"
        aria-labelledby="backdrop-window-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={dialog.onKeyDown}
      >
        <button type="button" className={styles.close} onClick={onClose} aria-label="Fermer le choix d'image">
          <X size={18} aria-hidden="true" />
        </button>

        <h3 id="backdrop-window-title" className={styles.title}>Choisir l&apos;image de fond</h3>
        <p className={styles.subtitle}>{title} — {count}</p>

        {/* Image actuelle */}
        {hasCurrentBackdrop && (
          <>
            <p className={styles.label}>Image actuelle</p>
            <div className={styles.current}>
              <TmdbImage
                src={currentBackdropUrl!}
                kind="backdrop"
                sizes={IMAGE_SIZES.adminBackdropPreview}
                alt="Image de fond actuelle"
                width={400}
                height={225}
                className={styles.image}
              />
            </div>
          </>
        )}

        {/* Grille de sélection */}
        {loading ? (
          <div className={styles.placeholder} role="status">
            <RefreshCw size={24} className={styles.spin} aria-hidden="true" />
            <p>Chargement des images TMDB...</p>
          </div>
        ) : backdrops.length > 0 ? (
          <>
            <p className={styles.label}>Choisir une autre image</p>
            <ul className={styles.choices}>
              {backdrops.map((backdrop, index) => {
                const isSelected = backdrop.url === currentBackdropUrl
                return (
                  <li key={index}>
                    <button
                      type="button"
                      className={styles.choice}
                      disabled={isSelected}
                      aria-label={isSelected ? `Image ${index + 1}, actuelle` : `Image ${index + 1}`}
                      onClick={() => {
                        if (!isSelected) onSelect(backdrop.url)
                      }}
                    >
                      <TmdbImage
                        src={backdrop.thumbnail!}
                        kind="backdrop"
                        sizes={IMAGE_SIZES.adminBackdropChoice}
                        alt=""
                        width={400}
                        height={225}
                        className={styles.image}
                      />
                      <span className={styles.choiceMeta}>
                        <span>{backdrop.width}×{backdrop.height}</span>
                        {backdrop.language && <span>{backdrop.language.toUpperCase()}</span>}
                        {isSelected && <span className={styles.choiceCurrent}>Actuelle</span>}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        ) : (
          <div className={styles.placeholder}>
            <ImageIcon size={28} aria-hidden="true" />
            <p>Aucune image de fond disponible sur TMDB</p>
          </div>
        )}
      </div>
    </div>
  )
}
