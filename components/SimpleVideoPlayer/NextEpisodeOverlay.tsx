/**
 * NextEpisodeOverlay - Overlay pour l'épisode suivant
 * Affiche le compte à rebours et permet de lancer ou annuler l'épisode suivant
 *
 * Look (FRONT-5): a card in the sheets' colour with the episode's 16:9 still
 * (10px radius, 8 % rule), its title and the countdown; the shared pills:
 * « Lire maintenant » light with the rust triangle, « Annuler » outlined.
 */

'use client'

import { memo } from 'react'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import styles from './SimpleVideoPlayer.module.css'
import type { NextEpisodeInfo } from './types'

interface NextEpisodeOverlayProps {
  nextEpisode: NextEpisodeInfo
  countdown: number
  onPlayNow: () => void
  onCancel: () => void
}

/**
 * Overlay pour afficher l'épisode suivant avec compte à rebours
 */
const NextEpisodeOverlay = memo(function NextEpisodeOverlay({
  nextEpisode,
  countdown,
  onPlayNow,
  onCancel
}: NextEpisodeOverlayProps) {
  const code = `S${nextEpisode.seasonNumber} É${nextEpisode.episodeNumber}`

  return (
    <section className={styles.nextEpisodeOverlay} aria-label="Épisode suivant">
      <div className={styles.nextEpisodeCard}>
        {nextEpisode.thumbnail && (
          <div className={styles.nextEpisodeThumbnail}>
            <TmdbImage
              src={nextEpisode.thumbnail}
              kind="still"
              sizes={IMAGE_SIZES.playerNextEpisode}
              alt=""
              fill
              style={{ objectFit: 'cover' }}
            />
          </div>
        )}
        <div className={styles.nextEpisodeInfo}>
          <span className={styles.nextEpisodeLabel}>Épisode suivant</span>
          <span className={styles.nextEpisodeTitle}>
            {nextEpisode.title ? `${code} · ${nextEpisode.title}` : code}
          </span>
        </div>
      </div>

      <div className={styles.nextEpisodeButtons}>
        <button
          type="button"
          className={styles.nextEpisodePlay}
          onClick={onPlayNow}
        >
          <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true">
            <path d="M0 0l10 6-10 6z" className={styles.playIcon} />
          </svg>
          Lire maintenant
        </button>
        <button
          type="button"
          className={styles.nextEpisodeCancel}
          onClick={onCancel}
        >
          Annuler
        </button>
      </div>

      <p className={styles.nextEpisodeCountdown}>
        Lecture dans {countdown} s
      </p>
    </section>
  )
})

export default NextEpisodeOverlay
