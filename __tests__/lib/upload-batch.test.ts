/**
 * The files being prepared, taken together (TÉLÉVERSEMENT-3,
 * lib/uploads/batch.ts and the path read by prepareDraft): a file found in
 * a season folder, the order of the lines, « Pour tous les épisodes », and
 * the list of folders arriving late.
 */

import { describe, it, expect } from 'vitest'
import {
  EPISODES_SETTING_FROM,
  applyToEpisodes,
  episodeCount,
  refreshSeries,
  settingProblems,
  sortDrafts,
} from '@/lib/uploads/batch'
import {
  destinationOf,
  detectKind,
  draftProblems,
  prepareDraft,
  type SeriesDestination,
  type UploadDraft,
  type UploadFileLike,
} from '@/lib/uploads/prepare'

const GB = 1024 * 1024 * 1024

function file(name: string): UploadFileLike {
  return { name, size: 2 * GB, lastModified: 1_700_000_000_000, slice: () => new Blob() }
}

const DESTINATIONS: SeriesDestination[] = [
  { folder: 'Kaamelott', seasons: [{ number: 1, folder: 'Kaamelott S01' }], seasonless: false },
  { folder: 'Severance', seasons: [], seasonless: false },
]

let keys = 0
function draft(relativePath: string, destinations: readonly SeriesDestination[] = DESTINATIONS): UploadDraft {
  keys += 1
  const name = relativePath.split('/').pop() ?? relativePath
  return prepareDraft(`d${keys}`, file(name), destinations, relativePath)
}

const names = (drafts: readonly UploadDraft[]) => drafts.map((entry) => entry.fileName)

describe('a file found in a folder', () => {
  it('is an episode when it lies in a season folder, even without « SxxEyy »', () => {
    expect(detectKind('Episode 3.mkv', 'Kaamelott/Saison 2/Episode 3.mkv')).toBe('episode')
    expect(detectKind('Episode 3.mkv', 'Kaamelott/Episode 3.mkv')).toBe('film')
    expect(detectKind('Episode 3.mkv')).toBe('film')
  })

  it('takes the season of its folder and the series above it when its name has no mark', () => {
    const prepared = draft('Kaamelott/Saison 2/Episode 3.mkv')
    expect(prepared).toMatchObject({ kind: 'episode', season: '2', series: { mode: 'existing', folder: 'Kaamelott' }, seriesChosenByHand: false })
    expect(destinationOf(prepared, DESTINATIONS)).toBe('Kaamelott / Kaamelott S02')
    // The name still has to carry the mark, as the server requires: the line says so
    expect(draftProblems(prepared, DESTINATIONS)).toEqual(['Le nom d\'un épisode doit contenir sa saison et son numéro sous la forme S01E02.'])

    expect(draft('Mad Men/Season 03/E1.mkv')).toMatchObject({ season: '3', series: { mode: 'new', name: 'Mad Men' } })
    expect(draft('Saison 2/E1.mkv')).toMatchObject({ season: '2', series: { mode: 'new', name: '' } })
  })

  it('trusts the « SxxEyy » mark of the name before the folder', () => {
    expect(draft('Kaamelott/Saison 2/Kaamelott S01E04.mkv')).toMatchObject({ season: '1', series: { mode: 'existing', folder: 'Kaamelott' } })
  })

  it('takes the series from the folders when the name says nothing of it', () => {
    expect(draft('Kaamelott/S01E04.mkv')).toMatchObject({ season: '1', series: { mode: 'existing', folder: 'Kaamelott' } })
    // A name that matches no folder, under a folder that does
    expect(draft('Severance/Season 1/svrnc.S01E04.mkv')).toMatchObject({ series: { mode: 'existing', folder: 'Severance' } })
    // A name that matches no folder, under a folder that does not either: the name wins
    expect(draft('Downloads/Season 1/Mad.Men.S01E04.mkv')).toMatchObject({ series: { mode: 'new', name: 'Mad Men' } })
  })

  it('is prepared as before when given alone', () => {
    expect(draft('Kaamelott S01E03.mkv')).toMatchObject({ kind: 'episode', season: '1', relativePath: 'Kaamelott S01E03.mkv', series: { mode: 'existing', folder: 'Kaamelott' } })
    expect(draft('Dune (2021).mkv')).toMatchObject({ kind: 'film', season: '1' })
  })
})

describe('order', () => {
  it('puts films first, then episodes by series, season and episode number', () => {
    const sorted = sortDrafts([
      draft('Severance S01E02.mkv'),
      draft('Kaamelott S02E10.mkv'),
      draft('Heat.mkv'),
      draft('Kaamelott S01E02.mkv'),
      draft('Kaamelott S02E02.mkv'),
      draft('Dune.mkv'),
      draft('Kaamelott S02E01.mkv'),
    ])
    expect(names(sorted)).toEqual([
      'Dune.mkv',
      'Heat.mkv',
      'Kaamelott S01E02.mkv',
      'Kaamelott S02E01.mkv',
      'Kaamelott S02E02.mkv',
      'Kaamelott S02E10.mkv',
      'Severance S01E02.mkv',
    ])
  })

  it('orders the episodes without a mark by name, numbers read as numbers', () => {
    const sorted = sortDrafts([
      draft('Mad Men/Saison 1/Episode 10.mkv'),
      draft('Mad Men/Saison 1/Episode 2.mkv'),
      draft('Mad Men/Saison 1/episode 1.mkv'),
    ])
    expect(names(sorted)).toEqual(['episode 1.mkv', 'Episode 2.mkv', 'Episode 10.mkv'])
  })

  it('does not change the drafts it is given', () => {
    const given = [draft('Kaamelott S01E02.mkv'), draft('Kaamelott S01E01.mkv')]
    sortDrafts(given)
    expect(names(given)).toEqual(['Kaamelott S01E02.mkv', 'Kaamelott S01E01.mkv'])
  })
})

describe('« Pour tous les épisodes »', () => {
  it('is offered from two episodes on, films not counted', () => {
    expect(EPISODES_SETTING_FROM).toBe(2)
    expect(episodeCount([draft('Dune.mkv'), draft('Kaamelott S01E01.mkv')])).toBe(1)
    expect(episodeCount([draft('Kaamelott S01E01.mkv'), draft('Saison 1/E2.mkv')])).toBe(2)
  })

  it('sets the series and the season on every episode, counted as chosen by hand; films stay as they are', () => {
    const film = draft('Dune.mkv')
    const drafts = [draft('Kaamelot.S03E01.mkv'), film, draft('Saison 3/Kaamelott S03E02.mkv')]
    const applied = applyToEpisodes(drafts, { series: { mode: 'existing', folder: 'Kaamelott' }, season: ' 3 ' })

    expect(applied[1]).toBe(film)
    for (const episode of [applied[0], applied[2]]) {
      expect(episode).toMatchObject({ series: { mode: 'existing', folder: 'Kaamelott' }, season: '3', seriesChosenByHand: true })
      expect(draftProblems(episode, DESTINATIONS)).toEqual([])
      expect(destinationOf(episode, DESTINATIONS)).toBe('Kaamelott / Kaamelott S03')
    }
    // The drafts given are not changed
    expect(drafts[0].seriesChosenByHand).toBe(false)
  })

  it('leaves each line its own checks: a mark that says another season is still refused', () => {
    const [episode] = applyToEpisodes([draft('Kaamelott S01E01.mkv')], { series: { mode: 'new', name: 'Kaamelott Résistance' }, season: '2' })
    expect(episode.series).toEqual({ mode: 'new', name: 'Kaamelott Résistance' })
    expect(draftProblems(episode, DESTINATIONS).length).toBeGreaterThan(0)
  })

  it('cannot be applied with a season that is not a number, an empty new series or a folder that is gone', () => {
    expect(settingProblems({ series: { mode: 'existing', folder: 'Kaamelott' }, season: '2' }, DESTINATIONS)).toEqual([])
    expect(settingProblems({ series: { mode: 'new', name: 'Mad Men' }, season: '0' }, DESTINATIONS)).toEqual([])
    expect(settingProblems({ series: { mode: 'existing', folder: 'Kaamelott' }, season: 'deux' }, DESTINATIONS))
      .toEqual(['Le numéro de saison doit être un nombre entier de 0 à 99.'])
    expect(settingProblems({ series: { mode: 'new', name: '  ' }, season: '1' }, DESTINATIONS)).toEqual(['Le nom est vide.'])
    expect(settingProblems({ series: { mode: 'existing', folder: 'Lost' }, season: '1' }, DESTINATIONS))
      .toEqual(['Cette série n\'existe pas dans le dossier des séries.'])
  })
})

describe('the list of series folders, arriving late', () => {
  it('finds the series again, from the name and the path, except where it was chosen by hand', () => {
    // Chosen before the list came: no folder known yet, new series everywhere
    const early = [draft('Kaamelott S01E01.mkv', []), draft('Kaamelott/Saison 1/E2.mkv', []), draft('Kaamelott S01E03.mkv', [])]
    expect(early.every((entry) => entry.series.mode === 'new')).toBe(true)
    const byHand = applyToEpisodes([early[2]], { series: { mode: 'new', name: 'Kaamelott (version longue)' }, season: '1' })[0]

    const refreshed = refreshSeries([early[0], early[1], byHand], DESTINATIONS)
    expect(refreshed[0].series).toEqual({ mode: 'existing', folder: 'Kaamelott' })
    expect(refreshed[1].series).toEqual({ mode: 'existing', folder: 'Kaamelott' })
    expect(refreshed[2]).toBe(byHand)
  })
})
