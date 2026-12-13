/**
 * Top of the series sheet: trailer or picture, « Fermer », the title and the
 * actions (« Reprendre » or « Commencer » with the episode, « Ma liste »,
 * sound). Same blocks, in the same order, as the film sheet (components/Sheet).
 */

'use client'

import type { RefObject } from 'react'
import type { TrailerPlayerRef } from '@/components/TrailerPlayer/TrailerPlayer'
import { SheetHero, SheetHeroMedia, SheetPlayButton, SheetSoundButton } from '@/components/Sheet/Sheet'
import FavoriteButton from '@/components/FavoriteButton/FavoriteButton'
import type { NextEpisodeAction } from '@/lib/series-next-episode'
import type { SeriesDetails, Episode } from './hooks/useSeriesDetails'

interface SeriesHeroProps {
  seriesDetails: SeriesDetails
  titleId: string
  onClose: () => void
  trailerKey: string | null
  trailerEnded: boolean
  trailerMuted: boolean
  trailerRef: RefObject<TrailerPlayerRef>
  onTrailerEnded: () => void
  onMuteChange: (muted: boolean) => void
  /** Episode the sheet offers; none, no play button (as before FRONT-4) */
  nextToWatch: Episode | null
  /** 'resume' when nextToWatch has a position in progress */
  nextAction: NextEpisodeAction
  onPlayEpisode: (episode: Episode) => void
}

export function SeriesHero({
  seriesDetails,
  titleId,
  onClose,
  trailerKey,
  trailerEnded,
  trailerMuted,
  trailerRef,
  onTrailerEnded,
  onMuteChange,
  nextToWatch,
  nextAction,
  onPlayEpisode,
}: SeriesHeroProps) {
  return (
    <SheetHero
      title={seriesDetails.title}
      titleId={titleId}
      onClose={onClose}
      media={
        <SheetHeroMedia
          trailerKey={trailerKey}
          trailerEnded={trailerEnded}
          trailerRef={trailerRef}
          onTrailerEnded={onTrailerEnded}
          onMuteChange={onMuteChange}
          imageUrl={seriesDetails.backdrop_url || seriesDetails.poster_url}
          imageKind={seriesDetails.backdrop_url ? 'backdrop' : 'poster'}
        />
      }
      actions={
        <>
          {nextToWatch && (
            <SheetPlayButton
              label={nextAction === 'resume' ? 'Reprendre' : 'Commencer'}
              detail={`S${nextToWatch.season_number}E${nextToWatch.episode_number}`}
              onClick={() => onPlayEpisode(nextToWatch)}
            />
          )}
          <FavoriteButton mediaId={seriesDetails.id} mediaType="series" />
          {trailerKey && !trailerEnded && (
            <SheetSoundButton muted={trailerMuted} onToggle={() => trailerRef.current?.toggleMute()} />
          )}
        </>
      }
    />
  )
}
