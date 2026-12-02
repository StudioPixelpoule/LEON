/**
 * Which episode a series sheet offers, from what the signed-in person did on
 * this series. Pure: no network, no React, no clock.
 *
 * Two sources, both personal:
 * - playback_positions: an episode left in the middle (one row, removed when
 *   the episode is finished);
 * - watch_history: one line per finished viewing.
 *
 * Nothing is guessed: an episode without a position nor a finished viewing is
 * not considered watched, even when it comes before a watched one.
 */

import { resolvePositionAction } from '@/lib/playback-positions'

export interface OrderedEpisode {
  id: string
  season_number: number
  episode_number: number
}

/** 'resume': the offered episode has a position in progress. 'start': it starts from the beginning. */
export type NextEpisodeAction = 'resume' | 'start'

export interface NextEpisodeChoice<E extends OrderedEpisode> {
  episode: E
  action: NextEpisodeAction
}

export type StoredPositionState = 'none' | 'in-progress' | 'completed'

/**
 * Reads a stored position with the server's own rule: at the very beginning
 * it counts for nothing, past the completion threshold of a known duration it
 * is a finished viewing, anything else is in progress. Unknown duration:
 * never finished.
 */
export function classifyStoredPosition(time: number, duration: number | null): StoredPositionState {
  if (!Number.isFinite(time) || time <= 0) return 'none'
  return resolvePositionAction(time, duration) === 'completed' ? 'completed' : 'in-progress'
}

export function sortEpisodes<E extends OrderedEpisode>(episodes: readonly E[]): E[] {
  return [...episodes].sort((a, b) => {
    if (a.season_number !== b.season_number) return a.season_number - b.season_number
    return a.episode_number - b.episode_number
  })
}

/** Milliseconds of an ISO date; an absent or unreadable date counts as the oldest possible. */
function toTime(date: string | null | undefined): number {
  if (!date) return 0
  const time = Date.parse(date)
  return Number.isNaN(time) ? 0 : time
}

/**
 * @param episodes every episode of the series, in any order
 * @param inProgressAt episode id -> date of its position in progress
 * @param completedAt episode id -> date of its last finished viewing
 *
 * Follows the most recent activity:
 * - a position in progress: that episode, to resume;
 * - a finished viewing: the episode after it in series order (to resume if it
 *   has a position in progress itself), or the first episode after the last one;
 * - no activity: the first episode.
 *
 * Activity on an episode that is not in the list is ignored. On identical
 * dates, the position in progress wins.
 */
export function chooseNextEpisode<E extends OrderedEpisode>(
  episodes: readonly E[],
  inProgressAt: ReadonlyMap<string, string>,
  completedAt: ReadonlyMap<string, string>
): NextEpisodeChoice<E> | null {
  const sorted = sortEpisodes(episodes)
  if (sorted.length === 0) return null

  const offer = (episode: E): NextEpisodeChoice<E> => ({
    episode,
    action: inProgressAt.has(episode.id) ? 'resume' : 'start',
  })

  let latestIndex = -1
  let latestTime = -1
  let latestIsInProgress = false

  sorted.forEach((episode, index) => {
    if (inProgressAt.has(episode.id)) {
      const time = toTime(inProgressAt.get(episode.id))
      if (time > latestTime || (time === latestTime && !latestIsInProgress)) {
        latestIndex = index
        latestTime = time
        latestIsInProgress = true
      }
    }
    if (completedAt.has(episode.id)) {
      const time = toTime(completedAt.get(episode.id))
      if (time > latestTime) {
        latestIndex = index
        latestTime = time
        latestIsInProgress = false
      }
    }
  })

  if (latestIndex === -1) return offer(sorted[0])
  if (latestIsInProgress) return { episode: sorted[latestIndex], action: 'resume' }

  const following = latestIndex + 1 < sorted.length ? sorted[latestIndex + 1] : sorted[0]
  return offer(following)
}
