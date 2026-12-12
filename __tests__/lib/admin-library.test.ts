/**
 * Admin Médiathèque list (ADMIN-4A): conversion state shown, plurals,
 * slices, deletion wording, catch-up wording, search by person and the database
 * filter. Pure functions: no database, no clock.
 */

import { describe, it, expect } from 'vitest'
import {
  CATCH_UP_HINT,
  CATCH_UP_LABEL,
  LIBRARY_MAX_PAGE_SIZE,
  LIBRARY_PAGE_SIZE,
  PEOPLE_MATCH_LIMIT,
  appendRows,
  catalogSentence,
  catchUpProgressSentence,
  catchUpSentence,
  deleteConsequences,
  deleteQuestion,
  directorName,
  effectiveQuery,
  emptySentence,
  formatDay,
  hasMore,
  matchesPerson,
  movieConversion,
  normalizeName,
  parseSlice,
  searchFilter,
  seriesConversion,
  shownSentence,
  sourceFilesLabel,
  stateLabel,
  toLibraryRows,
  yearOf,
  type LibraryListAnswer,
  type LibraryRow,
} from '@/lib/admin-library'

const NOW = Date.parse('2026-12-07T10:00:00Z')
const PARIS = 'Europe/Paris'
/** Narrow no-break space of the French thousands separator */
const NNBSP = ' '

function row(overrides: Partial<LibraryRow> = {}): LibraryRow {
  return { id: 'm1', type: 'movie', title: 'Dune', conversion: 'converted', converted_at: null, converted_episodes: null, ...overrides }
}

describe('conversion state', () => {
  it('a film follows the service first, then the database flag', () => {
    expect(movieConversion({ isTranscoded: true, converting: false })).toBe('converted')
    expect(movieConversion({ isTranscoded: false, converting: false })).toBe('pending')
    expect(movieConversion({ isTranscoded: null, converting: false })).toBe('pending')
    expect(movieConversion({ isTranscoded: false, converting: true })).toBe('converting')
    expect(movieConversion({ isTranscoded: true, converting: true })).toBe('converting')
  })

  it('a series is converted only when it has episodes and none awaits', () => {
    expect(seriesConversion({ episodes: 10, pendingEpisodes: 0, converting: false })).toBe('converted')
    expect(seriesConversion({ episodes: 10, pendingEpisodes: 2, converting: false })).toBe('pending')
    expect(seriesConversion({ episodes: 0, pendingEpisodes: 0, converting: false })).toBe('pending')
    expect(seriesConversion({ episodes: 10, pendingEpisodes: 2, converting: true })).toBe('converting')
  })
})

describe('state column', () => {
  it('says the day of the conversion when it is known', () => {
    expect(stateLabel(row({ converted_at: '2026-12-04T07:17:00Z' }), NOW, PARIS)).toBe('Converti le 4 décembre')
  })

  it('adds the year when it is not the current one', () => {
    expect(stateLabel(row({ converted_at: '2025-03-01T12:00:00Z' }), NOW, PARIS)).toBe('Converti le 1 mars 2025')
  })

  it('says only "Converti" without a date, or with an unreadable one', () => {
    expect(stateLabel(row(), NOW, PARIS)).toBe('Converti')
    expect(stateLabel(row({ converted_at: 'not a date' }), NOW, PARIS)).toBe('Converti')
    expect(formatDay('not a date', NOW, PARIS)).toBeNull()
  })

  it('names a conversion in progress and a waiting one', () => {
    expect(stateLabel(row({ conversion: 'converting' }), NOW)).toBe('En conversion')
    expect(stateLabel(row({ conversion: 'pending' }), NOW)).toBe('En attente de conversion')
  })

  it('counts the converted episodes of a series partly converted', () => {
    const series = row({ type: 'series', conversion: 'pending', episode_count: 62, converted_episodes: 60 })
    expect(stateLabel(series, NOW)).toBe('En attente de conversion, 60 sur 62 épisodes')
    expect(stateLabel({ ...series, converted_episodes: 0 }, NOW)).toBe('En attente de conversion')
    expect(stateLabel({ ...series, conversion: 'converted', converted_episodes: 62 }, NOW)).toBe('Converti')
  })
})

describe('sentences', () => {
  it('gives the catalogue figures with their plurals', () => {
    expect(catalogSentence({ films: 522, series: 42, episodes: 2181, pendingConversion: 0 }))
      .toBe(`522 films, 42 séries et 2${NNBSP}181 épisodes.`)
    expect(catalogSentence({ films: 1, series: 1, episodes: 1, pendingConversion: 0 }))
      .toBe('1 film, 1 série et 1 épisode.')
    expect(catalogSentence({ films: 0, series: 0, episodes: 0, pendingConversion: 0 }))
      .toBe('0 film, 0 série et 0 épisode.')
  })

  it('counts the rows shown out of the total', () => {
    expect(shownSentence('movie', 6, 522)).toBe('6 films affichés sur 522.')
    expect(shownSentence('movie', 1, 1)).toBe('1 film affiché sur 1.')
    expect(shownSentence('movie', 50, 2181)).toBe(`50 films affichés sur 2${NNBSP}181.`)
    expect(shownSentence('series', 42, 42)).toBe('42 séries affichées sur 42.')
    expect(shownSentence('series', 1, 3)).toBe('1 série affichée sur 3.')
  })

  it('explains an empty list', () => {
    expect(emptySentence('movie', '')).toBe('Aucun film pour le moment.')
    expect(emptySentence('series', '  ')).toBe('Aucune série pour le moment.')
    expect(emptySentence('movie', ' dune ')).toBe('Aucun film ne correspond à « dune ».')
    expect(emptySentence('series', 'dark')).toBe('Aucune série ne correspond à « dark ».')
  })
})

describe('slices', () => {
  it('shows 50 rows at a time', () => {
    expect(LIBRARY_PAGE_SIZE).toBe(50)
    expect(hasMore(50, 522)).toBe(true)
    expect(hasMore(522, 522)).toBe(false)
    expect(hasMore(0, 0)).toBe(false)
  })

  it('appends a slice without repeating a row', () => {
    const shown = [row({ id: 'a' }), row({ id: 'b' })]
    const next = appendRows(shown, [row({ id: 'b' }), row({ id: 'c' })])
    expect(next.map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })

  it('reads the slice asked within bounds', () => {
    expect(parseSlice(null, null)).toEqual({ offset: 0, limit: LIBRARY_PAGE_SIZE })
    expect(parseSlice('100', '50')).toEqual({ offset: 100, limit: 50 })
    expect(parseSlice('-5', '0')).toEqual({ offset: 0, limit: LIBRARY_PAGE_SIZE })
    expect(parseSlice('abc', '100000')).toEqual({ offset: 0, limit: LIBRARY_MAX_PAGE_SIZE })
  })

  it('treats a text under two characters as no search', () => {
    expect(effectiveQuery('')).toBe('')
    expect(effectiveQuery(' d ')).toBe('')
    expect(effectiveQuery(' du ')).toBe('du')
  })
})

describe('route answer to rows', () => {
  const answer: LibraryListAnswer = {
    success: true,
    total: 2,
    peopleSearched: true,
    results: {
      movies: [{
        id: 'm1', title: 'Dune', year: 2021, poster_url: null, pcloud_fileid: '/leon/media/films/Dune.mkv', tmdb_id: 438631,
        created_at: '2026-01-01T00:00:00Z', is_transcoded: true, conversion: 'converted', converted_at: '2026-12-04T07:17:00Z',
      }],
      series: [{
        id: 's1', title: 'Dark', first_air_date: '2017-12-01', poster_url: '/dark.jpg', tmdb_id: 70523,
        created_at: null, episode_count: 26, converted_episodes: 20, conversion: 'pending',
      }],
    },
  }

  it('maps a film', () => {
    expect(toLibraryRows(answer, 'movie')).toEqual([{
      id: 'm1', type: 'movie', title: 'Dune', year: 2021, poster_url: undefined, filepath: '/leon/media/films/Dune.mkv',
      tmdb_id: 438631, conversion: 'converted', converted_at: '2026-12-04T07:17:00Z', converted_episodes: null,
    }])
  })

  it('maps a series, its year read from the first air date', () => {
    expect(toLibraryRows(answer, 'series')).toEqual([{
      id: 's1', type: 'series', title: 'Dark', year: 2017, poster_url: '/dark.jpg', tmdb_id: 70523, first_air_date: '2017-12-01',
      episode_count: 26, conversion: 'pending', converted_at: null, converted_episodes: 20,
    }])
    expect(yearOf(null)).toBeUndefined()
    expect(yearOf('')).toBeUndefined()
  })
})

describe('deletion', () => {
  const preview = { favorites: 0, playbackPositions: 0, hasTranscoded: false, hasSourceFiles: false, sourceFilesCount: 0 }

  it('asks about the title', () => {
    expect(deleteQuestion({ title: 'Dune : Deuxième partie' })).toBe('Supprimer « Dune : Deuxième partie » ?')
  })

  it('lists what the route will remove', () => {
    expect(deleteConsequences('movie', preview)).toBe('LEON retire le film.')
    expect(deleteConsequences('movie', { ...preview, favorites: 2, playbackPositions: 1, hasTranscoded: true }))
      .toBe('LEON retire le film, 2 favoris, 1 position de lecture et les fichiers convertis.')
    expect(deleteConsequences('series', { ...preview, episodes: 26, hasTranscoded: true }))
      .toBe('LEON retire la série, ses 26 épisodes et les fichiers convertis.')
    expect(deleteConsequences('series', { ...preview, episodes: 1 })).toBe('LEON retire la série et son épisode.')
    expect(deleteConsequences('series', { ...preview, episodes: 0 })).toBe('LEON retire la série.')
  })

  it('names the original files', () => {
    expect(sourceFilesLabel({ ...preview, hasSourceFiles: true, sourceFilesCount: 1 }))
      .toBe("Supprimer aussi le fichier d'origine du NAS (irréversible)")
    expect(sourceFilesLabel({ ...preview, hasSourceFiles: true, sourceFilesCount: 26 }))
      .toBe("Supprimer aussi les 26 fichiers d'origine du NAS (irréversible)")
  })
})

describe('catch-up', () => {
  const figures = { addedFilms: 2, addedEpisodes: 5, postersFound: 1, queued: 7, failedSteps: [] }

  it('names the button and says it never removes anything', () => {
    expect(CATCH_UP_LABEL).toBe('Rechercher les fichiers oubliés')
    expect(CATCH_UP_HINT).toBe('Ajoute les films et épisodes oubliés et les met en conversion. Ne retire jamais rien.')
  })

  it('gives the figures, with their plurals', () => {
    expect(catchUpSentence(figures))
      .toBe('Recherche terminée : 2 films ajoutés, 5 épisodes ajoutés, 1 affiche trouvée, 7 fichiers mis en conversion.')
    expect(catchUpSentence({ addedFilms: 0, addedEpisodes: 1, postersFound: 0, queued: 1, failedSteps: [] }))
      .toBe('Recherche terminée : 0 film ajouté, 1 épisode ajouté, 0 affiche trouvée, 1 fichier mis en conversion.')
  })

  it('says when the additions could not be counted, and which steps failed', () => {
    expect(catchUpSentence({ ...figures, addedFilms: null, addedEpisodes: null, failedSteps: ['posters'] }))
      .toBe('Recherche terminée : films ajoutés : nombre inconnu, épisodes ajoutés : nombre inconnu, 1 affiche trouvée, ' +
        '7 fichiers mis en conversion. Étape en échec : recherche des affiches.')
    expect(catchUpSentence({ ...figures, failedSteps: ['import', 'series'] }))
      .toBe('Recherche terminée : 2 films ajoutés, 5 épisodes ajoutés, 1 affiche trouvée, 7 fichiers mis en conversion. ' +
        'Étapes en échec : ajout des fichiers oubliés et complément des séries.')
  })

  it('follows the steps', () => {
    expect(catchUpProgressSentence(null)).toBe('Recherche en cours…')
    expect(catchUpProgressSentence('import')).toBe('Recherche en cours : ajout des fichiers oubliés…')
    expect(catchUpProgressSentence('conversion')).toBe('Recherche en cours : mise en conversion…')
  })
})

describe('search by person', () => {
  it('ignores case and accents', () => {
    expect(normalizeName('  Timothée CHALAMET ')).toBe('timothee chalamet')
    expect(matchesPerson(['Timothée Chalamet', 'Zendaya'], 'timothee')).toBe(true)
    expect(matchesPerson(['Timothée Chalamet'], 'CHALAM')).toBe(true)
    expect(matchesPerson(['Zendaya', null, undefined], 'chalamet')).toBe(false)
    expect(matchesPerson(['Zendaya'], '  ')).toBe(false)
  })

  it('reads the director stored as a name or as a TMDB entry', () => {
    expect(directorName('Denis Villeneuve')).toBe('Denis Villeneuve')
    expect(directorName({ name: 'Denis Villeneuve', job: 'Director' })).toBe('Denis Villeneuve')
    expect(directorName({ job: 'Director' })).toBeNull()
    expect(directorName('')).toBeNull()
    expect(directorName(null)).toBeNull()
    expect(directorName(['Denis'])).toBeNull()
  })
})

describe('database filter', () => {
  it('searches the title and the original title, the text kept as text', () => {
    expect(searchFilter('dune')).toBe('title.ilike."%dune%",original_title.ilike."%dune%"')
    expect(searchFilter('Moi, moche (et) "méchant"'))
      .toBe('title.ilike."%Moi, moche (et) \\"méchant\\"%",original_title.ilike."%Moi, moche (et) \\"méchant\\"%"')
  })

  it('adds the rows found by a name, within the limit', () => {
    expect(searchFilter('dune', ['a', 'b'])).toBe('title.ilike."%dune%",original_title.ilike."%dune%",id.in.(a,b)')
    const many = Array.from({ length: PEOPLE_MATCH_LIMIT + 20 }, (_, index) => `id${index}`)
    expect(searchFilter('x', many).split('id.in.(')[1].split(',')).toHaveLength(PEOPLE_MATCH_LIMIT)
  })
})
