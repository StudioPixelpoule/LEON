/**
 * Admin Médiathèque, ADMIN-4C: the rule "sans affiche" (same as the former
 * Affiches screen), its database filter and wording, the filtered list
 * (address, rows leaving it once their poster is set), and the wording of
 * the clean-up of films whose file disappeared. Pure functions.
 */

import { describe, it, expect } from 'vitest'
import {
  CREDITS_HINT,
  MISSING_POSTER_FILTER,
  emptySentence,
  lacksPoster,
  missingFilesConfirmLabel,
  missingFilesCount,
  missingFilesDetail,
  missingFilesIds,
  missingFilesOutcome,
  missingFilesQuestion,
  missingFilesRefusal,
  missingPostersLabel,
  missingTitles,
  shownSentence,
  type LibraryRow,
} from '@/lib/admin-library'
import { formatCount } from '@/lib/admin-overview-text'
import { applyRowChanges, libraryListUrl, type ListState } from '@/components/admin/hooks/useLibraryList'
import { needsPosterValidation } from '@/components/admin/hooks/needsPosterValidation'
import type { MediaItem } from '@/types/admin'

function row(id: string, overrides: Partial<LibraryRow> = {}): LibraryRow {
  return {
    id, type: 'movie', title: id, poster_url: '/p.jpg', tmdb_id: 1,
    conversion: 'converted', converted_at: null, converted_episodes: null, ...overrides,
  }
}

function state(rows: LibraryRow[], overrides: Partial<ListState> = {}): ListState {
  return {
    rows, total: rows.length, status: 'ready', kind: 'movie', query: '', missingOnly: false,
    peopleSearched: true, missingPosters: 10, ...overrides,
  }
}

function item(id: string, fields: Partial<MediaItem>): MediaItem {
  return { id, type: 'movie', title: id, ...fields }
}

describe('sans affiche: the rule', () => {
  const CASES: Array<[string, { poster_url?: string | null; tmdb_id?: number | null }, boolean]> = [
    ['poster and TMDB id', { poster_url: '/a.jpg', tmdb_id: 12 }, false],
    ['no poster', { poster_url: null, tmdb_id: 12 }, true],
    ['empty poster', { poster_url: '', tmdb_id: 12 }, true],
    ['placeholder poster', { poster_url: '/images/placeholder-poster.png', tmdb_id: 12 }, true],
    ['no TMDB id', { poster_url: '/a.jpg', tmdb_id: null }, true],
    ['TMDB id 0', { poster_url: '/a.jpg', tmdb_id: 0 }, true],
    ['nothing at all', {}, true],
  ]

  it.each(CASES)('%s', (_name, media, expected) => {
    expect(lacksPoster(media)).toBe(expected)
  })

  it('is the rule of the former Affiches screen', () => {
    for (const [, media] of CASES) {
      expect(lacksPoster(media)).toBe(needsPosterValidation({
        poster_url: media.poster_url ?? undefined,
        tmdb_id: media.tmdb_id ?? undefined,
      }))
    }
  })

  it('is written as one PostgREST filter, each case of the rule once', () => {
    expect(MISSING_POSTER_FILTER).toBe('poster_url.is.null,poster_url.eq."",poster_url.like.*placeholder*,tmdb_id.is.null,tmdb_id.eq.0')
  })
})

describe('sans affiche: wording', () => {
  it('names the filter with its count, or alone while unknown', () => {
    expect(missingPostersLabel(12)).toBe('Sans affiche (12)')
    expect(missingPostersLabel(0)).toBe('Sans affiche (0)')
    expect(missingPostersLabel(1200)).toBe(`Sans affiche (${formatCount(1200)})`)
    expect(missingPostersLabel(null)).toBe('Sans affiche')
    expect(missingPostersLabel(undefined)).toBe('Sans affiche')
  })

  it('says what the filtered list shows', () => {
    expect(shownSentence('movie', 3, 12, true)).toBe('3 films affichés sur 12 sans affiche.')
    expect(shownSentence('series', 1, 1, true)).toBe('1 série affichée sur 1 sans affiche.')
    // Unchanged without the filter
    expect(shownSentence('movie', 3, 522)).toBe('3 films affichés sur 522.')
  })

  it('says when the filtered list is empty', () => {
    expect(emptySentence('movie', '', true)).toBe('Tous les films ont une affiche.')
    expect(emptySentence('series', '', true)).toBe('Toutes les séries ont une affiche.')
    expect(emptySentence('movie', 'dune', true)).toBe('Aucun film sans affiche ne correspond à « dune ».')
    expect(emptySentence('series', 'dark', true)).toBe('Aucune série sans affiche ne correspond à « dark ».')
    expect(emptySentence('movie', 'dune')).toBe('Aucun film ne correspond à « dune ».')
  })

  it('says where the credits of a series went', () => {
    expect(CREDITS_HINT).toBe("Le générique d'une série se règle sur sa fiche.")
  })
})

describe('sans affiche: the filtered list', () => {
  it('asks the route for the rows without a poster', () => {
    expect(libraryListUrl('movie', '', 0, true)).toBe('/api/admin/library-search?view=list&type=movie&offset=0&limit=50&poster=missing')
    expect(libraryListUrl('series', 'dark', 50, true)).toBe('/api/admin/library-search?view=list&type=series&offset=50&limit=50&q=dark&poster=missing')
    expect(libraryListUrl('movie', '', 0)).toBe('/api/admin/library-search?view=list&type=movie&offset=0&limit=50')
  })

  it('takes out of the filtered list a row whose poster was set, and counts it', () => {
    const before = state([row('a', { poster_url: undefined }), row('b', { poster_url: undefined })], { missingOnly: true, total: 12, missingPosters: 12 })
    const after = applyRowChanges(before, new Map([['a', item('a', { poster_url: '/a.jpg', tmdb_id: 5 })]]))
    expect(after.rows.map((candidate) => candidate.id)).toEqual(['b'])
    expect(after.total).toBe(11)
    expect(after.missingPosters).toBe(11)
  })

  it('keeps the row in the whole list, and counts it', () => {
    const before = state([row('a', { poster_url: undefined }), row('b')], { total: 522, missingPosters: 12 })
    const after = applyRowChanges(before, new Map([['a', item('a', { poster_url: '/a.jpg', tmdb_id: 5 })]]))
    expect(after.rows.map((candidate) => [candidate.id, candidate.poster_url])).toEqual([['a', '/a.jpg'], ['b', '/p.jpg']])
    expect(after.total).toBe(522)
    expect(after.missingPosters).toBe(11)
  })

  it('counts a row that loses its poster', () => {
    const after = applyRowChanges(state([row('a')]), new Map([['a', item('a', { poster_url: undefined, tmdb_id: 5 })]]))
    expect(after.missingPosters).toBe(11)
  })

  it('keeps a row that still has no poster, and an unknown count unknown', () => {
    const before = state([row('a', { poster_url: undefined })], { missingOnly: true, missingPosters: null })
    const after = applyRowChanges(before, new Map([['a', item('a', { title: 'Renamed', poster_url: undefined })]]))
    expect(after.rows.map((candidate) => candidate.title)).toEqual(['Renamed'])
    expect(after.missingPosters).toBeNull()
  })
})

describe('films whose file disappeared', () => {
  const SIMULATION = { success: true, result: { checked: 522, missing: 7, deleted: 0, errors: 0, details: 'ABCDEFG'.split('').map((title) => ({ title })) } }

  it('reads the count of the simulation, null without a usable answer', () => {
    expect(missingFilesCount(SIMULATION)).toBe(7)
    expect(missingFilesCount({ success: false, result: { missing: 3 } })).toBeNull()
    expect(missingFilesCount({ success: true })).toBeNull()
    expect(missingFilesCount(null)).toBeNull()
  })

  it('names five titles at most, and counts the others', () => {
    expect(missingTitles([{ title: 'Heat' }])).toBe('« Heat »')
    expect(missingTitles([{ title: 'Heat' }, { title: 'Ronin' }])).toBe('« Heat » et « Ronin »')
    expect(missingTitles(SIMULATION.result.details)).toBe('« A », « B », « C », « D », « E » et 2 autres')
    expect(missingTitles(SIMULATION.result.details.slice(0, 6))).toBe('« A », « B », « C », « D », « E » et 1 autre')
  })

  it('asks before removing, and says what is not touched', () => {
    expect(missingFilesQuestion(SIMULATION)).toBe("Retirer de LEON les 7 films dont le fichier n'existe plus sur le NAS ?")
    expect(missingFilesQuestion({ success: true, result: { checked: 10, missing: 1, details: [{ title: 'Heat' }] } }))
      .toBe("Retirer de LEON le film dont le fichier n'existe plus sur le NAS ?")
    expect(missingFilesDetail({ success: true, result: { missing: 1, details: [{ title: 'Heat' }] } }))
      .toBe("« Heat ». Leur fiche est retirée du catalogue ; aucun fichier n'est touché.")
    expect(missingFilesConfirmLabel(7)).toBe('Retirer 7 films')
    expect(missingFilesConfirmLabel(1)).toBe('Retirer 1 film')
  })

  it('says when nothing disappeared', () => {
    expect(missingFilesQuestion({ success: true, result: { checked: 522, missing: 0, details: [] } }))
      .toBe('Aucun film disparu : tous les fichiers sont sur le NAS (522 films vérifiés). Rien à retirer.')
  })

  it('reports the outcome of the removal', () => {
    expect(missingFilesOutcome({ success: true, result: { deleted: 3, errors: 0 } })).toBe('Nettoyage terminé : 3 films retirés.')
    expect(missingFilesOutcome({ success: true, result: { deleted: 1 } })).toBe('Nettoyage terminé : 1 film retiré.')
    expect(missingFilesOutcome({ success: true, result: { deleted: 0, errors: 0 } })).toBe('Nettoyage terminé : aucun film retiré.')
    expect(missingFilesOutcome({ success: true, result: { deleted: 2, errors: 1 } })).toBe("Nettoyage terminé : 2 films retirés. 1 film n'a pas pu être retiré.")
    expect(missingFilesOutcome({ success: true, result: { deleted: 0, errors: 3 } })).toBe("Nettoyage terminé : aucun film retiré. 3 films n'ont pas pu être retirés.")
    expect(missingFilesOutcome(null)).toBe("Le nettoyage a échoué : rien n'a été retiré.")
    expect(missingFilesOutcome({ success: false })).toBe("Le nettoyage a échoué : rien n'a été retiré.")
  })

  // ADMIN-6D: the removal sends the ids of the preview, and says what came back
  it('reads the ids of the preview, null when it does not name every film it counts', () => {
    const named = { success: true, result: { missing: 2, details: [{ id: 'a', title: 'Heat' }, { id: 'b', title: 'Ronin' }] } }
    expect(missingFilesIds(named)).toEqual(['a', 'b'])
    expect(missingFilesIds({ success: true, result: { missing: 0, details: [] } })).toEqual([])
    expect(missingFilesIds({ success: true, result: { missing: 2, details: [{ title: 'Heat' }, { title: 'Ronin' }] } })).toBeNull()
    expect(missingFilesIds({ success: true, result: { missing: 3, details: named.result.details } })).toBeNull()
    expect(missingFilesIds(null)).toBeNull()
  })

  it('says a refusal of the route as the route words it', () => {
    const refusal = { success: false, refused: 'threshold' as const, error: '30 films semblent disparus…' }
    expect(missingFilesRefusal(refusal)).toBe('30 films semblent disparus…')
    expect(missingFilesRefusal({ success: false, refused: 'folder' as const }))
      .toBe("Le retrait des films disparus a été refusé par sécurité : rien n'a été retiré.")
    expect(missingFilesRefusal(SIMULATION)).toBeNull()
    expect(missingFilesOutcome(refusal)).toBe('30 films semblent disparus…')
  })

  it('names the films kept because their file came back', () => {
    expect(missingFilesOutcome({ success: true, result: { deleted: 1, kept: 1, details: [{ title: 'Dune', status: 'deleted' }, { title: 'Heat', status: 'kept' }] } }))
      .toBe("Nettoyage terminé : 1 film retiré. 1 film (« Heat ») est revenu sur le NAS depuis l'aperçu : il est gardé.")
    expect(missingFilesOutcome({ success: true, result: { deleted: 0, kept: 2, details: [{ title: 'Heat', status: 'kept' }, { title: 'Ronin', status: 'kept' }] } }))
      .toBe("Nettoyage terminé : aucun film retiré. 2 films (« Heat » et « Ronin ») sont revenus sur le NAS depuis l'aperçu : ils sont gardés.")
  })
})
