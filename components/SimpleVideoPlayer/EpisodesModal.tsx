/**
 * EpisodesModal - Modale de sélection d'épisodes (séries uniquement)
 * Affiche les saisons et épisodes avec thumbnails, durée et synopsis
 *
 * Look (FRONT-5): a window like the sheets over the video, and the season
 * pills and episode lines of the series sheet (FRONT-4), whose styles are
 * reused as they are (components/SeriesModal/SeriesModal.module.css).
 */

'use client'

import { memo } from 'react'
import { X } from 'lucide-react'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import seriesStyles from '@/components/SeriesModal/SeriesModal.module.css'
import styles from './SimpleVideoPlayer.module.css'
import type { SeasonInfo } from './types'

interface EpisodesModalProps {
  allSeasons: SeasonInfo[]
  selectedSeasonNumber: number
  onSeasonChange: (seasonNumber: number) => void
  currentEpisodeId?: string
  title?: string
  onEpisodeSelect: (episodeId: string) => void
  onClose: () => void
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count > 1 ? 's' : ''}`
}

/**
 * Modale de sélection d'épisodes par saison
 */
const EpisodesModal = memo(function EpisodesModal({
  allSeasons,
  selectedSeasonNumber,
  onSeasonChange,
  currentEpisodeId,
  title,
  onEpisodeSelect,
  onClose
}: EpisodesModalProps) {
  const season = allSeasons.find(s => s.seasonNumber === selectedSeasonNumber)

  return (
    <div
      className={styles.episodesModalOverlay}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        className={styles.episodesModal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="player-episodes-title"
      >
        {/* Titre, fermeture et saisons */}
        <div className={styles.episodesModalHeader}>
          <div className={styles.episodesModalTop}>
            <h3 id="player-episodes-title" className={styles.episodesModalTitle}>
              {title || 'Épisodes'}
            </h3>
            <button
              type="button"
              className={styles.closeModalBtn}
              onClick={onClose}
              aria-label="Fermer la liste des épisodes"
            >
              <X size={20} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          {/* Season pills: scroll sideways when there are many */}
          <div className={seriesStyles.seasons} role="group" aria-label="Saisons">
            {allSeasons.map(({ seasonNumber }) => {
              const chosen = seasonNumber === selectedSeasonNumber
              return (
                <button
                  key={seasonNumber}
                  type="button"
                  className={`${seriesStyles.seasonButton} ${chosen ? seriesStyles.active : ''}`}
                  aria-pressed={chosen}
                  onClick={() => onSeasonChange(seasonNumber)}
                >
                  Saison {seasonNumber}
                </button>
              )
            })}
          </div>

          {season && (
            <p className={seriesStyles.seasonCount}>
              Saison {season.seasonNumber} · {plural(season.episodes.length, 'épisode')}
            </p>
          )}
        </div>

        {/* Liste des épisodes */}
        <div className={styles.episodesList}>
          <ul className={seriesStyles.episodeList}>
            {season?.episodes.map(episode => {
              const isCurrent = episode.id === currentEpisodeId
              const time = isCurrent ? 'En cours' : episode.runtime ? `${episode.runtime} min` : null
              return (
                <li key={episode.id}>
                  <button
                    type="button"
                    className={[
                      styles.episodeButton,
                      seriesStyles.episode,
                      isCurrent ? `${seriesStyles.unplayable} ${styles.currentEpisode}` : '',
                    ].join(' ')}
                    onClick={() => {
                      if (!isCurrent) {
                        onEpisodeSelect(episode.id)
                      }
                    }}
                    aria-current={isCurrent || undefined}
                    aria-label={isCurrent
                      ? `${episode.title}, Saison ${episode.seasonNumber} Épisode ${episode.episodeNumber}, en cours`
                      : `Lire ${episode.title}, Saison ${episode.seasonNumber} Épisode ${episode.episodeNumber}`}
                  >
                    <span className={`${seriesStyles.still} ${isCurrent ? styles.currentStill : ''}`}>
                      {episode.thumbnail ? (
                        <TmdbImage
                          src={episode.thumbnail}
                          kind="still"
                          sizes={IMAGE_SIZES.playerEpisodeThumbnail}
                          alt=""
                          fill
                          className={seriesStyles.stillImage}
                        />
                      ) : (
                        <span className={seriesStyles.stillNumber} aria-hidden="true">{episode.episodeNumber}</span>
                      )}
                    </span>

                    <span className={seriesStyles.episodeInfo}>
                      <span className={seriesStyles.episodeTitle}>
                        <span>{episode.episodeNumber}. {episode.title}</span>
                      </span>
                      {episode.overview && (
                        <span className={seriesStyles.episodeOverview}>{episode.overview}</span>
                      )}
                      {time && <span className={seriesStyles.episodeTime}>{time}</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </div>
  )
})

export default EpisodesModal
