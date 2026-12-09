/**
 * « Épisodes » section of the series sheet: a row of season pills (the chosen
 * one light), then one line per episode with its 16:9 still, « 1. Titre », a
 * two-line summary, the time and, for an episode started, a 3px progress bar
 * on the still. Generic titles (« Épisode 3 ») are shown as they come.
 */

'use client'

import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { SheetSection } from '@/components/Sheet/Sheet'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import type { Season, Episode } from './hooks/useSeriesDetails'
import styles from './SeriesModal.module.css'

interface SeriesEpisodesListProps {
  seasons: Season[]
  selectedSeason: number
  onSeasonChange: (season: number) => void
  currentSeasonData: Season | undefined
  onPlayEpisode: (episode: Episode) => void
  getEpisodeProgressPercent: (episodeId: string) => number
  isEpisodeCompleted: (episodeId: string) => boolean
  formatTimeRemaining: (episodeId: string, runtime?: number) => string
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count > 1 ? 's' : ''}`
}

export function SeriesEpisodesList({
  seasons,
  selectedSeason,
  onSeasonChange,
  currentSeasonData,
  onPlayEpisode,
  getEpisodeProgressPercent,
  isEpisodeCompleted,
  formatTimeRemaining,
}: SeriesEpisodesListProps) {
  return (
    <SheetSection title="Épisodes">
      {/* Season pills: scroll sideways when there are many */}
      <div className={styles.seasons} role="group" aria-label="Saisons">
        {seasons.map((season) => {
          const chosen = selectedSeason === season.season
          return (
            <button
              key={season.season}
              type="button"
              className={`${styles.seasonButton} ${chosen ? styles.active : ''}`}
              aria-pressed={chosen}
              onClick={() => onSeasonChange(season.season)}
            >
              Saison {season.season}
            </button>
          )
        })}
      </div>

      {currentSeasonData && (
        <>
          <p className={styles.seasonCount}>
            Saison {selectedSeason} · {plural(currentSeasonData.episodes.length, 'épisode')}
          </p>

          <ul className={styles.episodeList}>
            {currentSeasonData.episodes.map((episode) => {
              const progressPercent = getEpisodeProgressPercent(episode.id)
              const completed = isEpisodeCompleted(episode.id)
              const playable = Boolean(episode.filepath)
              const time = formatTimeRemaining(episode.id, episode.runtime)

              return (
                <li key={episode.id}>
                  <div
                    className={`${styles.episode} ${playable ? '' : styles.unplayable}`}
                    onClick={() => playable && onPlayEpisode(episode)}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && playable) {
                        e.preventDefault()
                        onPlayEpisode(episode)
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    aria-disabled={!playable || undefined}
                    aria-label={`Lire ${episode.title}, Saison ${episode.season_number} Épisode ${episode.episode_number}`}
                  >
                    <div className={styles.still}>
                      {episode.still_url ? (
                        <TmdbImage
                          src={episode.still_url}
                          kind="still"
                          sizes={IMAGE_SIZES.episodeStill}
                          alt=""
                          fill
                          className={styles.stillImage}
                        />
                      ) : (
                        <span className={styles.stillNumber} aria-hidden="true">{episode.episode_number}</span>
                      )}
                      {progressPercent > 0 && (
                        <div className={styles.progressBar}>
                          <div className={styles.progressFill} style={{ width: `${progressPercent}%` }} />
                        </div>
                      )}
                    </div>

                    <div className={styles.episodeInfo}>
                      <p className={styles.episodeTitle}>
                        <span>{episode.episode_number}. {episode.title}</span>
                        {completed && (
                          <span className={styles.watched} role="img" aria-label="Vu" title="Vu">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M5 12.5l4.5 4.5L19 7.5" />
                            </svg>
                          </span>
                        )}
                      </p>
                      {episode.overview && (
                        <p className={styles.episodeOverview}>{episode.overview}</p>
                      )}
                      {time && <p className={styles.episodeTime}>{time}</p>}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </SheetSection>
  )
}
