/**
 * The incidents not settled yet, grouped for the dashboard (ALERTES-3): one
 * group per title and kind of problem, the pages grouped by kind, the counts
 * of times and members, the newest row, and the check of « Réglé ».
 */

import { describe, it, expect } from 'vitest'
import {
  groupIncidents,
  incidentGroupKey,
  isTitleKey,
  parseResolveRequest,
  type IncidentReading,
} from '@/lib/admin-incidents'

const DUNE_ID = '11111111-1111-4111-8111-111111111111'
const EPISODE_ID = '22222222-2222-4222-8222-222222222222'
const SERIES_ID = '33333333-3333-4333-8333-333333333333'

let nextId = 1

function row(overrides: Partial<IncidentReading> = {}): IncidentReading {
  return {
    id: nextId++,
    kind: 'playback_start',
    titleKey: `film:${DUNE_ID}`,
    titleLabel: 'Dune',
    mediaId: DUNE_ID,
    seriesId: null,
    userId: 'marie',
    detail: null,
    occurredAt: '2026-12-16T19:00:00.000000+00:00',
    ...overrides,
  }
}

describe('grouping of the incidents not settled yet', () => {
  it('makes one group per title and kind, with the times, the members and the newest row', () => {
    const rows = [
      row({ id: 10, userId: 'marie', occurredAt: '2026-12-16T19:32:10.123456+00:00', detail: 'manifestLoadError 404' }),
      row({ id: 8, userId: 'paul', occurredAt: '2026-12-16T18:00:00+00:00', detail: 'fragLoadError' }),
      row({ id: 7, userId: 'marie', occurredAt: '2026-12-15T12:00:00+00:00' }),
      // Same title, another problem: another group
      row({ id: 9, kind: 'subtitles', userId: 'marie', occurredAt: '2026-12-16T10:00:00+00:00' }),
    ]

    const groups = groupIncidents(rows)
    expect(groups).toHaveLength(2)
    expect(groups[0]).toEqual({
      kind: 'playback_start',
      titleKey: `film:${DUNE_ID}`,
      titleLabel: 'Dune',
      sheet: { kind: 'film', id: DUNE_ID },
      count: 3,
      members: 2,
      lastAt: '2026-12-16T19:32:10.123456+00:00',
      lastDetail: 'manifestLoadError 404',
      lastId: 10,
    })
    expect(groups[1]).toMatchObject({ kind: 'subtitles', count: 1, members: 1, lastId: 9 })
  })

  it('groups the incidents without a title by kind alone', () => {
    const groups = groupIncidents([
      row({ kind: 'page', titleKey: '', titleLabel: null, mediaId: null, userId: 'marie' }),
      row({ kind: 'page', titleKey: '', titleLabel: null, mediaId: null, userId: 'paul' }),
      row({ kind: 'sheet', titleKey: '', titleLabel: null, mediaId: null, userId: 'paul' }),
    ])
    expect(groups.map((group) => [group.kind, group.titleKey, group.count, group.members, group.titleLabel, group.sheet]))
      .toEqual(expect.arrayContaining([
        ['page', '', 2, 2, null, null],
        ['sheet', '', 1, 1, null, null],
      ]))
    expect(groups).toHaveLength(2)
  })

  it('counts a row without a member in the times only', () => {
    const [group] = groupIncidents([row({ userId: null }), row({ userId: null }), row({ userId: 'marie' })])
    expect(group.count).toBe(3)
    expect(group.members).toBe(1)
  })

  it('links an episode to the sheet of its series, and keeps the last name of a renamed title', () => {
    const [group] = groupIncidents([
      row({ id: 21, titleKey: `episode:${EPISODE_ID}`, titleLabel: 'Kaamelott (S1E3)', mediaId: null, seriesId: SERIES_ID, occurredAt: '2026-12-16T20:00:00+00:00' }),
      row({ id: 20, titleKey: `episode:${EPISODE_ID}`, titleLabel: 'Kamelot (S1E3)', mediaId: null, seriesId: SERIES_ID, occurredAt: '2026-12-16T19:00:00+00:00' }),
    ])
    expect(group.titleLabel).toBe('Kaamelott (S1E3)')
    expect(group.sheet).toEqual({ kind: 'series', id: SERIES_ID })
  })

  it('gives no link once the title left the catalogue, and keeps its name', () => {
    const [group] = groupIncidents([row({ mediaId: null })])
    expect(group.sheet).toBeNull()
    expect(group.titleLabel).toBe('Dune')
  })

  it('takes the newest technical detail there is', () => {
    const [group] = groupIncidents([
      row({ id: 31, occurredAt: '2026-12-16T20:00:00+00:00', detail: null }),
      row({ id: 30, occurredAt: '2026-12-16T19:00:00+00:00', detail: 'bufferStalledError' }),
    ])
    expect(group.lastDetail).toBe('bufferStalledError')
    expect(group.lastAt).toBe('2026-12-16T20:00:00+00:00')
  })

  it('puts the group with the most recent incident first', () => {
    const groups = groupIncidents([
      row({ kind: 'subtitles', occurredAt: '2026-12-16T08:00:00+00:00' }),
      row({ kind: 'audio_track', occurredAt: '2026-12-16T21:00:00+00:00' }),
      row({ kind: 'page', titleKey: '', titleLabel: null, occurredAt: '2026-12-16T12:00:00+00:00' }),
    ])
    expect(groups.map((group) => group.kind)).toEqual(['audio_track', 'page', 'subtitles'])
  })

  it('answers no group when there is nothing to settle', () => {
    expect(groupIncidents([])).toEqual([])
  })

  it('names a group by its kind and title', () => {
    expect(incidentGroupKey({ kind: 'page', titleKey: '' })).toBe('page|')
    expect(incidentGroupKey({ kind: 'subtitles', titleKey: `film:${DUNE_ID}` })).toBe(`subtitles|film:${DUNE_ID}`)
  })
})

describe('the « Réglé » request', () => {
  it('accepts a kind of the closed list, a title key and the newest row shown', () => {
    expect(parseResolveRequest({ kind: 'playback_start', titleKey: `film:${DUNE_ID}`, throughId: 42 }))
      .toEqual({ kind: 'playback_start', titleKey: `film:${DUNE_ID}`, throughId: 42 })
    expect(parseResolveRequest({ kind: 'page', titleKey: '', throughId: 1 }))
      .toEqual({ kind: 'page', titleKey: '', throughId: 1 })
  })

  it('refuses anything else', () => {
    expect(parseResolveRequest(null)).toBeNull()
    expect(parseResolveRequest('page')).toBeNull()
    expect(parseResolveRequest({ kind: 'drop_table', titleKey: '', throughId: 1 })).toBeNull()
    expect(parseResolveRequest({ kind: 'page', titleKey: 'film:dune', throughId: 1 })).toBeNull()
    expect(parseResolveRequest({ kind: 'page', titleKey: "' or 1=1 --", throughId: 1 })).toBeNull()
    expect(parseResolveRequest({ kind: 'page', titleKey: '', throughId: 0 })).toBeNull()
    expect(parseResolveRequest({ kind: 'page', titleKey: '', throughId: 1.5 })).toBeNull()
    expect(parseResolveRequest({ kind: 'page', titleKey: '', throughId: '12' })).toBeNull()
    expect(parseResolveRequest({ kind: 'page', titleKey: '' })).toBeNull()
  })

  it('knows the title keys of the table', () => {
    expect(isTitleKey('')).toBe(true)
    expect(isTitleKey(`episode:${EPISODE_ID}`)).toBe(true)
    expect(isTitleKey(`series:${SERIES_ID}`)).toBe(false)
    expect(isTitleKey(null)).toBe(false)
  })
})
