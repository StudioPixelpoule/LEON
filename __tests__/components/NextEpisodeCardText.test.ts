/**
 * Words and ring of the player's next-episode card: how far the ring is filled
 * for the seconds left, the episode's line, the card's accessible name and the
 * episode's length.
 */

import { describe, it, expect } from 'vitest'
import {
  NEXT_EPISODE_COUNTDOWN_SECONDS,
  countdownRingProgress,
  formatEpisodeRuntime,
  nextEpisodeAccessibleName,
  nextEpisodeHeading,
} from '@/components/SimpleVideoPlayer/utils/nextEpisodeCard'

describe('countdownRingProgress', () => {
  it('empty when the countdown starts, full when it reaches zero', () => {
    expect(countdownRingProgress(5, 5)).toBe(0)
    expect(countdownRingProgress(0, 5)).toBe(1)
  })

  it('one equal step per second', () => {
    expect([5, 4, 3, 2, 1, 0].map((left) => countdownRingProgress(left, 5)))
      .toEqual([0, 0.2, 0.4, 0.6, 0.8, 1])
    expect(countdownRingProgress(6, 8)).toBe(0.25)
  })

  it('never outside the ring: before the start or past the end', () => {
    expect(countdownRingProgress(7, 5)).toBe(0)
    expect(countdownRingProgress(-1, 5)).toBe(1)
  })

  it('an unusable length or time leaves the ring empty', () => {
    expect(countdownRingProgress(3, 0)).toBe(0)
    expect(countdownRingProgress(3, -5)).toBe(0)
    expect(countdownRingProgress(3, Number.NaN)).toBe(0)
    expect(countdownRingProgress(Number.NaN, 5)).toBe(0)
    expect(countdownRingProgress(3, Number.POSITIVE_INFINITY)).toBe(0)
  })

  it('the countdown keeps its length of 5 seconds', () => {
    expect(NEXT_EPISODE_COUNTDOWN_SECONDS).toBe(5)
  })
})

describe('nextEpisodeHeading', () => {
  it('« S2 · É2 Titre »', () => {
    expect(nextEpisodeHeading({ seasonNumber: 2, episodeNumber: 2, title: 'Le Gepan' }))
      .toBe('S2 · É2 Le Gepan')
  })

  it('a generic title is shown as it is', () => {
    expect(nextEpisodeHeading({ seasonNumber: 2, episodeNumber: 2, title: 'Épisode 2' }))
      .toBe('S2 · É2 Épisode 2')
  })

  it('no title, or only spaces: the code alone', () => {
    expect(nextEpisodeHeading({ seasonNumber: 1, episodeNumber: 10, title: '' })).toBe('S1 · É10')
    expect(nextEpisodeHeading({ seasonNumber: 1, episodeNumber: 10, title: '   ' })).toBe('S1 · É10')
    expect(nextEpisodeHeading({ seasonNumber: 12, episodeNumber: 3 })).toBe('S12 · É3')
  })
})

describe('nextEpisodeAccessibleName', () => {
  it('« Lire l\'épisode suivant : S2 É2, titre »', () => {
    expect(nextEpisodeAccessibleName({ seasonNumber: 2, episodeNumber: 2, title: 'Le Gepan' }))
      .toBe('Lire l\'épisode suivant : S2 É2, Le Gepan')
  })

  it('no title: the code alone', () => {
    expect(nextEpisodeAccessibleName({ seasonNumber: 3, episodeNumber: 1, title: '' }))
      .toBe('Lire l\'épisode suivant : S3 É1')
  })
})

describe('formatEpisodeRuntime', () => {
  it('minutes, like the series sheet', () => {
    expect(formatEpisodeRuntime(22)).toBe('22 min')
    expect(formatEpisodeRuntime(62)).toBe('62 min')
    expect(formatEpisodeRuntime(44.6)).toBe('45 min')
  })

  it('nothing when the length is unknown', () => {
    expect(formatEpisodeRuntime(undefined)).toBe('')
    expect(formatEpisodeRuntime(null)).toBe('')
    expect(formatEpisodeRuntime(0)).toBe('')
    expect(formatEpisodeRuntime(Number.NaN)).toBe('')
  })
})
