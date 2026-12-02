/**
 * Which episode the series sheet offers: follows the most recent activity of
 * the person on the series, and never guesses that an episode was watched.
 */

import { describe, it, expect } from 'vitest'
import {
  chooseNextEpisode,
  classifyStoredPosition,
  sortEpisodes,
  type OrderedEpisode,
} from '@/lib/series-next-episode'

function episode(season: number, number: number): OrderedEpisode {
  return { id: `s${season}e${number}`, season_number: season, episode_number: number }
}

// Two seasons of three episodes, deliberately out of order
const EPISODES: OrderedEpisode[] = [
  episode(2, 2), episode(1, 3), episode(1, 1), episode(2, 3), episode(2, 1), episode(1, 2),
]

const OLD = '2026-11-20T20:00:00Z'
const RECENT = '2026-12-01T20:00:00Z'
const NEWEST = '2026-12-02T20:00:00Z'

function choose(inProgress: Record<string, string>, completed: Record<string, string>) {
  const choice = chooseNextEpisode(
    EPISODES,
    new Map(Object.entries(inProgress)),
    new Map(Object.entries(completed))
  )
  return choice ? `${choice.action} ${choice.episode.id}` : null
}

describe('chooseNextEpisode', () => {
  it('offers to start the first episode when there is no activity', () => {
    expect(choose({}, {})).toBe('start s1e1')
  })

  it('returns nothing for a series without episodes', () => {
    expect(chooseNextEpisode([], new Map(), new Map())).toBeNull()
  })

  it('offers to resume the episode left in the middle', () => {
    expect(choose({ s1e2: RECENT }, {})).toBe('resume s1e2')
  })

  it('offers to start the episode after a finished one', () => {
    expect(choose({}, { s1e1: RECENT })).toBe('start s1e2')
  })

  it('follows the finished episode when it is more recent than an old position in progress', () => {
    expect(choose({ s1e1: OLD }, { s2e1: RECENT })).toBe('start s2e2')
  })

  it('follows the position in progress when it is more recent than a finished episode', () => {
    expect(choose({ s1e2: RECENT }, { s2e1: OLD })).toBe('resume s1e2')
  })

  it('offers to resume the following episode when it has a position in progress itself', () => {
    expect(choose({ s1e3: OLD }, { s1e2: RECENT })).toBe('resume s1e3')
  })

  it('goes back to the first episode after the last one', () => {
    expect(choose({}, { s2e3: RECENT, s1e1: OLD })).toBe('start s1e1')
  })

  it('moves from the last episode of a season to the first of the next', () => {
    expect(choose({}, { s1e3: RECENT })).toBe('start s2e1')
  })

  it('offers to resume an episode finished earlier and started again since', () => {
    expect(choose({ s1e2: NEWEST }, { s1e1: OLD, s1e2: RECENT })).toBe('resume s1e2')
  })

  it('does not guess that the episodes between two watched ones were watched', () => {
    // Episodes 1 and 3 of season 1 watched, 2 never opened: the latest
    // activity decides, the gap is neither filled nor offered
    expect(choose({}, { s1e1: OLD, s1e3: RECENT })).toBe('start s2e1')
    expect(choose({}, { s1e1: RECENT, s1e3: OLD })).toBe('start s1e2')
  })

  it('follows the latest of several finished episodes, whatever their order in the series', () => {
    expect(choose({}, { s2e2: OLD, s1e2: NEWEST, s2e1: RECENT })).toBe('start s1e3')
  })

  it('ignores activity on an episode that is not in the series', () => {
    expect(choose({ gone: NEWEST }, { removed: NEWEST })).toBe('start s1e1')
    expect(choose({ gone: NEWEST }, { s1e1: OLD })).toBe('start s1e2')
  })

  it('still counts an activity whose date is missing, as the oldest one', () => {
    expect(choose({ s1e2: '' }, {})).toBe('resume s1e2')
    expect(choose({}, { s1e2: '' })).toBe('start s1e3')
    expect(choose({ s1e2: '' }, { s2e1: OLD })).toBe('start s2e2')
  })

  it('prefers the position in progress on identical dates', () => {
    expect(choose({ s1e2: RECENT }, { s2e1: RECENT })).toBe('resume s1e2')
  })
})

describe('classifyStoredPosition', () => {
  it('counts a position at the very beginning for nothing', () => {
    expect(classifyStoredPosition(0, 2400)).toBe('none')
  })

  it('reads a position in the middle as in progress', () => {
    expect(classifyStoredPosition(600, 2400)).toBe('in-progress')
  })

  it('reads a position past 95 % of a known duration as finished', () => {
    expect(classifyStoredPosition(2280, 2400)).toBe('completed')
    expect(classifyStoredPosition(2279, 2400)).toBe('in-progress')
  })

  it('never calls finished a position whose duration is unknown', () => {
    expect(classifyStoredPosition(5000, null)).toBe('in-progress')
  })
})

describe('sortEpisodes', () => {
  it('orders by season then episode, without changing the list received', () => {
    const before = EPISODES.map((item) => item.id)
    expect(sortEpisodes(EPISODES).map((item) => item.id)).toEqual(['s1e1', 's1e2', 's1e3', 's2e1', 's2e2', 's2e3'])
    expect(EPISODES.map((item) => item.id)).toEqual(before)
  })
})
