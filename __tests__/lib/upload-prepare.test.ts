/**
 * Preparation of a file before it is sent (TÉLÉVERSEMENT-2,
 * lib/uploads/prepare.ts): film or episode, closest series, the server's
 * checks run as the name is typed, where the file will arrive, the check of
 * the file chosen again to resume, and the figures shown.
 */

import { describe, it, expect } from 'vitest'
import {
  FILMS_DESTINATION,
  LOOKS_LIKE_EPISODE_MESSAGE,
  closestSeries,
  destinationOf,
  destinationOfView,
  detectKind,
  draftProblems,
  formatBytes,
  formatRemaining,
  formatSpeed,
  percentOf,
  prepareDraft,
  resumeProblem,
  seriesNameOf,
  targetOf,
  type SeriesDestination,
  type UploadDraft,
  type UploadFileLike,
} from '@/lib/uploads/prepare'

const MB = 1024 * 1024
const GB = 1024 * MB

function file(name: string, size = 2 * GB, lastModified = 1_700_000_000_000): UploadFileLike {
  return { name, size, lastModified, slice: () => new Blob() }
}

const DESTINATIONS: SeriesDestination[] = [
  { folder: 'Better call saul', seasons: [{ number: 1, folder: 'Better Call Saul S01' }], seasonless: false },
  { folder: 'Chernobyl', seasons: [], seasonless: true },
  { folder: 'Kaamelott', seasons: [{ number: 1, folder: 'Kaamelott S01' }, { number: 2, folder: 'Kaamelott S02' }], seasonless: false },
  { folder: 'Le Bureau des légendes (2015)', seasons: [{ number: 1, folder: 'Le Bureau des légendes S01' }], seasonless: false },
  { folder: 'Lost', seasons: [{ number: 1, folder: 'Lost S01' }], seasonless: false },
  { folder: 'The Office US', seasons: [], seasonless: false },
]
const FOLDERS = DESTINATIONS.map((entry) => entry.folder)

function draft(name: string, extra: Partial<UploadDraft> = {}, size = 2 * GB): UploadDraft {
  return { ...prepareDraft('d1', file(name, size), DESTINATIONS), ...extra }
}

describe('film or episode', () => {
  it('is an episode with the « SxxEyy » mark, whatever the case, a film otherwise', () => {
    expect(detectKind('Kaamelott S01E02.mkv')).toBe('episode')
    expect(detectKind('kaamelott.s1e2.mkv')).toBe('episode')
    expect(detectKind('Dune (2021).mkv')).toBe('film')
    expect(detectKind('Saison 1 épisode 2.mkv')).toBe('film')
  })

  it('reads the series name before the mark', () => {
    expect(seriesNameOf('Kaamelott.S01E02.mkv')).toBe('Kaamelott')
    expect(seriesNameOf('Better_Call_Saul - S01E03 - Nacho.mkv')).toBe('Better Call Saul')
    expect(seriesNameOf('S01E01.mkv')).toBe('')
  })
})

describe('closest series', () => {
  it('takes the folder of the same name, whatever the case and the accents', () => {
    expect(closestSeries('Kaamelott S01E02.mkv', FOLDERS)).toBe('Kaamelott')
    expect(closestSeries('Better.Call.Saul.S01E01.mkv', FOLDERS)).toBe('Better call saul')
  })

  it('takes a close folder: a year in brackets, a missing accent, a short addition', () => {
    expect(closestSeries('Le Bureau des legendes S01E04.mkv', FOLDERS)).toBe('Le Bureau des légendes (2015)')
    expect(closestSeries('The Office S02E01.mkv', FOLDERS)).toBe('The Office US')
    expect(closestSeries('Kamelott S02E01.mkv', FOLDERS)).toBe('Kaamelott')
  })

  it('takes none when nothing is close enough', () => {
    expect(closestSeries('Lost in Space S01E01.mkv', FOLDERS)).toBeNull()
    expect(closestSeries('Severance S01E01.mkv', FOLDERS)).toBeNull()
    expect(closestSeries('S01E01.mkv', FOLDERS)).toBeNull()
  })
})

describe('a prepared file', () => {
  it('a film goes to the films folder, with its own name', () => {
    const prepared = draft('Dune (2021).mkv')
    expect(prepared).toMatchObject({ kind: 'film', fileName: 'Dune (2021).mkv' })
    expect(destinationOf(prepared, DESTINATIONS)).toBe(FILMS_DESTINATION)
    expect(draftProblems(prepared, DESTINATIONS)).toEqual([])
    expect(targetOf(prepared)).toEqual({ kind: 'film' })
  })

  it('an episode gets the closest series and the season of its mark', () => {
    const prepared = draft('Kaamelott S02E05.mkv')
    expect(prepared).toMatchObject({ kind: 'episode', series: { mode: 'existing', folder: 'Kaamelott' }, season: '2' })
    expect(destinationOf(prepared, DESTINATIONS)).toBe('Kaamelott / Kaamelott S02')
    expect(draftProblems(prepared, DESTINATIONS)).toEqual([])
    expect(targetOf(prepared)).toEqual({ kind: 'episode', season: 2, seriesFolder: 'Kaamelott' })
  })

  it('an episode of an unknown series is a new series named after the file', () => {
    const prepared = draft('Severance.S01E01.mkv')
    expect(prepared.series).toEqual({ mode: 'new', name: 'Severance' })
    expect(destinationOf(prepared, DESTINATIONS)).toBe('Severance / Severance S01')
    expect(targetOf(prepared)).toEqual({ kind: 'episode', season: 1, newSeriesName: 'Severance' })
  })

  it('follows the server for the folder: a new season, a series without season folders, a new series named like an old one', () => {
    expect(destinationOf(draft('Kaamelott S03E01.mkv'), DESTINATIONS)).toBe('Kaamelott / Kaamelott S03')
    expect(destinationOf(draft('Chernobyl S01E02.mkv'), DESTINATIONS)).toBe('Chernobyl')
    expect(destinationOf(draft('Better Call Saul S01E02.mkv'), DESTINATIONS)).toBe('Better call saul / Better Call Saul S01')
    expect(destinationOf(draft('The Office S01E01.mkv'), DESTINATIONS)).toBe('The Office US / The Office US S01')
    expect(destinationOf(draft('X S01E01.mkv', { series: { mode: 'new', name: 'kaamelott' } }), DESTINATIONS)).toBe('Kaamelott / Kaamelott S01')
  })

  it('has no destination while the series or the season is not valid', () => {
    expect(destinationOf(draft('Kaamelott S01E01.mkv', { season: 'un' }), DESTINATIONS)).toBeNull()
    expect(destinationOf(draft('X S01E01.mkv', { series: { mode: 'new', name: '  ' } }), DESTINATIONS)).toBeNull()
  })
})

describe('checks of the server, before sending', () => {
  it('accepts two dots inside a name, as the server does (POINTS-DOUBLES)', () => {
    expect(draftProblems(draft('Bobby.Kennedy..2024.mkv'), DESTINATIONS)).toEqual([])
  })

  it('refuses a character the server refuses', () => {
    expect(draftProblems(draft('Dune|cut.mkv'), DESTINATIONS)).toEqual(['Le nom contient un caractère non autorisé (< > | ` $().'])
  })

  it('refuses a film named like an episode', () => {
    expect(draftProblems(draft('Kaamelott S01E01.mkv', { kind: 'film' }), DESTINATIONS)).toEqual([LOOKS_LIKE_EPISODE_MESSAGE])
  })

  it('refuses an episode without « SxxEyy », or whose mark says another season', () => {
    expect(draftProblems(draft('Kaamelott épisode 1.mkv', { kind: 'episode', series: { mode: 'existing', folder: 'Kaamelott' } }), DESTINATIONS))
      .toEqual(['Le nom d\'un épisode doit contenir sa saison et son numéro sous la forme S01E02.'])
    expect(draftProblems(draft('Kaamelott S01E01.mkv', { season: '2' }), DESTINATIONS))
      .toEqual(['Le nom du fichier indique la saison 1, pas la saison 2 choisie.'])
  })

  it('refuses a file under 50 MB', () => {
    expect(draftProblems(draft('Court.mkv', {}, 10 * MB), DESTINATIONS)).toEqual(['Le fichier est trop petit pour être un film ou un épisode (50 Mo au moins).'])
  })

  it('refuses another extension', () => {
    expect(draftProblems(draft('Affiche.jpg'), DESTINATIONS)).toEqual(['Seuls les fichiers vidéo sont acceptés (.mkv, .mp4, .m4v, .avi, .mov).'])
  })

  it('refuses a season that is not a whole number from 0 to 99, an empty new series, an unknown folder', () => {
    expect(draftProblems(draft('Kaamelott S01E01.mkv', { season: '1,5' }), DESTINATIONS)).toEqual(['Le numéro de saison doit être un nombre entier de 0 à 99.'])
    expect(draftProblems(draft('Severance S01E01.mkv', { series: { mode: 'new', name: '' } }), DESTINATIONS)).toEqual(['Le nom est vide.'])
    expect(draftProblems(draft('Severance S01E01.mkv', { series: { mode: 'existing', folder: 'Severance' } }), DESTINATIONS))
      .toEqual(['Cette série n\'existe pas dans le dossier des séries.'])
  })

  it('accepts the name once corrected', () => {
    const wrong = draft('Dune|cut.mkv')
    expect(draftProblems({ ...wrong, fileName: 'Dune (2021).mkv' }, DESTINATIONS)).toEqual([])
  })
})

describe('interrupted upload, the file chosen again', () => {
  const view = { size: 2 * GB, lastModified: 1_700_000_000_000 }

  it('accepts the same name, size and date', () => {
    expect(resumeProblem(view, 'Dune.mkv', file('Dune.mkv'))).toBeNull()
  })

  it('refuses another name, size or date, saying which', () => {
    expect(resumeProblem(view, 'Dune.mkv', file('Heat.mkv'))).toBe('Ce n\'est pas le même fichier : choisissez « Dune.mkv ».')
    expect(resumeProblem(view, 'Dune.mkv', file('Dune.mkv', GB))).toMatch(/^Ce fichier ne fait pas la même taille \(1,0 Go au lieu de 2,0 Go\)/)
    expect(resumeProblem(view, 'Dune.mkv', file('Dune.mkv', 2 * GB, 1_800_000_000_000))).toMatch(/a été modifié depuis le début de l'envoi/)
  })

  it('writes the destination of a listed upload for a person', () => {
    expect(destinationOfView({ kind: 'film', destination: 'Dune.mkv' })).toBe('Films')
    expect(destinationOfView({ kind: 'episode', destination: 'Kaamelott/Kaamelott S01/Kaamelott S01E01.mkv' })).toBe('Kaamelott / Kaamelott S01')
  })
})

describe('figures', () => {
  it('writes sizes, speeds, time left and percentages in French', () => {
    expect(formatBytes(4.25 * GB)).toBe('4,3 Go')
    expect(formatBytes(812 * MB)).toBe('812 Mo')
    expect(formatSpeed(3.2 * MB)).toBe('3,2 Mo/s')
    expect(formatRemaining(30)).toBe('moins d\'une minute')
    expect(formatRemaining(12 * 60)).toBe('12 min')
    expect(formatRemaining(65 * 60)).toBe('1 h 05')
    expect(percentOf(43, 100)).toBe(43)
    expect(percentOf(999, 1000)).toBe(99)
    expect(percentOf(1000, 1000)).toBe(100)
  })
})
