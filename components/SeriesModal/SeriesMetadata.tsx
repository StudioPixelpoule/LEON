/**
 * Facts of the series sheet: year, seasons, episodes and rating, the
 * synopsis, and on the right « Création » and « Genres ». Same block as the
 * film sheet (components/Sheet).
 */

'use client'

import { SheetFacts } from '@/components/Sheet/Sheet'
import type { SeriesDetails } from './hooks/useSeriesDetails'

interface SeriesMetadataProps {
  seriesDetails: SeriesDetails
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count > 1 ? 's' : ''}`
}

export function SeriesMetadata({ seriesDetails }: SeriesMetadataProps) {
  const year = seriesDetails.first_air_date
    ? new Date(seriesDetails.first_air_date).getFullYear()
    : null
  const seasonCount = seriesDetails.seasons.length
  const totalEpisodes = seriesDetails.seasons.reduce((acc, s) => acc + s.episodes.length, 0)

  const meta: string[] = []
  if (year) meta.push(String(year))
  if (seasonCount > 0) meta.push(plural(seasonCount, 'saison'))
  if (totalEpisodes > 0) meta.push(plural(totalEpisodes, 'épisode'))

  return (
    <SheetFacts
      meta={meta}
      rating={seriesDetails.rating > 0 ? seriesDetails.rating : null}
      overview={seriesDetails.overview || null}
      credits={[
        { label: 'Création', value: (seriesDetails.created_by ?? []).join(', ') },
        { label: 'Genres', value: (seriesDetails.genres ?? []).slice(0, 3).join(', ') },
      ]}
    />
  )
}
