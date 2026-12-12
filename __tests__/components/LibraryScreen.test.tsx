// @vitest-environment jsdom
/**
 * Admin Médiathèque list (ADMIN-4A): the list and its figures, slices,
 * search, Films / Séries, the deletion confirmed inside the page, the
 * existing detail and poster windows, the catch-up and import. ADMIN-4C: the
 * "Sans affiche" filter, the "Rarement utile" line (films whose file
 * disappeared, confirmed inside the page) and the "Générique" section of a
 * series' detail window. Every route is answered by a stubbed fetch: no media
 * is ever deleted, imported or looked for.
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, render, screen, cleanup, within, fireEvent, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { ToastContext } from '@/components/admin/Toast/Toast'
import { LibraryScreen } from '@/components/admin/views/LibraryScreen'
import { SEARCH_DELAY_MS } from '@/components/admin/hooks/useLibraryList'
import type { LibraryListAnswer, LibraryMovieAnswer, LibrarySeriesAnswer } from '@/lib/admin-library'

const CATALOG = { films: 522, series: 42, episodes: 2181, pendingConversion: 3 }

function movie(id: string, title: string, extra: Partial<LibraryMovieAnswer> = {}): LibraryMovieAnswer {
  return {
    id, title, year: 2024, poster_url: null, pcloud_fileid: `/films/${title}.mkv`, tmdb_id: 1,
    created_at: '2026-12-01T00:00:00Z', is_transcoded: true, conversion: 'converted', converted_at: null, ...extra,
  }
}

function series(id: string, title: string, extra: Partial<LibrarySeriesAnswer> = {}): LibrarySeriesAnswer {
  return {
    id, title, first_air_date: '2017-12-01', poster_url: null, tmdb_id: 2, created_at: null,
    episode_count: 26, converted_episodes: 26, conversion: 'converted', ...extra,
  }
}

function answer(movies: LibraryMovieAnswer[], total: number, seriesRows: LibrarySeriesAnswer[] = [], missingPosters?: number): LibraryListAnswer {
  return { success: true, results: { movies, series: seriesRows }, total, peopleSearched: true, ...(missingPosters === undefined ? {} : { missingPosters }) }
}

const DUNE = movie('m1', 'Dune : Deuxième partie', { converted_at: `${new Date().getFullYear()}-12-04T12:00:00Z` })
const ZOOTOPIE = movie('m2', 'Zootopie 2', { year: 2025, is_transcoded: false, conversion: 'converting' })
const HEAT = movie('m3', 'Heat', { year: 1995, is_transcoded: false, conversion: 'pending' })

interface Call {
  url: URL
  method: string
  body: Record<string, unknown> | null
}

/** A plain value is answered as JSON with 200; a Response is answered as it is */
type Handler = (call: Call) => unknown

const IDLE_CATCH_UP = { catchUp: { isRunning: false, step: null, startedAt: null, completedAt: null, result: null } }

const PREVIEW = { favorites: 2, playbackPositions: 1, hasTranscoded: true, hasSourceFiles: true, sourceFilesCount: 1 }

/** Stubs fetch: the list is answered by `list`, the other routes by fixed answers; everything is recorded */
function stubRoutes(list: Handler, overrides: Record<string, Handler> = {}) {
  const calls: Call[] = []
  const routes: Record<string, Handler> = {
    'GET /api/admin/library-search': list,
    'GET /api/admin/delete-media': () => ({ success: true, preview: PREVIEW }),
    'DELETE /api/admin/delete-media': () => ({ success: true, message: 'Média supprimé' }),
    'GET /api/admin/update-media-info': () => ({ success: true, media: { title: 'Dune : Deuxième partie', year: 2024, tmdb_id: 693134 } }),
    'POST /api/import': () => ({ files: [] }),
    // The film requests section (ADMIN-4B) has its own tests
    'GET /api/media-requests': () => ({ success: true, requests: [] }),
    'GET /api/admin/catch-up': () => IDLE_CATCH_UP,
    ...overrides,
  }
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: new URL(String(input), 'http://localhost'),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    }
    calls.push(call)
    const handler = routes[`${call.method} ${call.url.pathname}`]
    if (!handler) return Response.json({ error: 'not stubbed' }, { status: 404 })
    const result = handler(call)
    return result instanceof Response ? result : Response.json(result)
  }))
  const to = (method: string, pathname: string) => calls.filter((call) => call.method === method && call.url.pathname === pathname)
  return {
    calls,
    lists: () => to('GET', '/api/admin/library-search'),
    to,
    writes: () => calls.filter((call) => call.method !== 'GET' && call.url.pathname !== '/api/import'),
  }
}

function renderScreen(catalog: typeof CATALOG | null = CATALOG) {
  const addToast = vi.fn(() => 'toast')
  const onCatalogChange = vi.fn()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ToastContext.Provider value={{ addToast }}>{children}</ToastContext.Provider>
  )
  render(<LibraryScreen catalog={catalog} onCatalogChange={onCatalogChange} />, { wrapper })
  return { addToast, onCatalogChange }
}

function listRegion(name = 'Liste des films') {
  return screen.getByRole('region', { name })
}

function rowOf(title: string) {
  return screen.getByRole('rowheader', { name: title }).closest('tr') as HTMLElement
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('list', () => {
  it('shows the catalogue figures, the most recent films and their state', async () => {
    const routes = stubRoutes(() => answer([DUNE, ZOOTOPIE, HEAT], 522))
    renderScreen()

    expect(screen.getByText('Médiathèque.')).toBeTruthy()
    expect(screen.getByText(/^522 films, 42 séries et 2\s181 épisodes\.$/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Rechercher les fichiers oubliés' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ajouter' })).toBeTruthy()

    expect(await screen.findByRole('rowheader', { name: 'Dune : Deuxième partie' })).toBeTruthy()
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual(['Titre', 'Année', 'État', 'Actions'])

    const dune = rowOf('Dune : Deuxième partie')
    expect(within(dune).getAllByRole('cell').slice(0, 2).map((cell) => cell.textContent)).toEqual(['2024', 'Converti le 4 décembre'])
    expect(within(dune).getAllByRole('button').map((button) => button.textContent)).toEqual(['Fiche', 'Affiche', 'Supprimer'])
    expect(within(rowOf('Zootopie 2')).getByText('En conversion')).toBeTruthy()
    expect(within(rowOf('Heat')).getByText('En attente de conversion')).toBeTruthy()

    expect(within(listRegion()).getByText('3 films affichés sur 522.')).toBeTruthy()
    // The former Génériques sub-tab is now on the detail window of a series (ADMIN-4C)
    expect(within(listRegion()).getByText("Le générique d'une série se règle sur sa fiche.")).toBeTruthy()
    // The screen has its own title for screen readers, the shell no longer gives one
    expect(screen.getByRole('heading', { level: 1, name: 'Médiathèque' })).toBeTruthy()

    // No search typed: the first slice of the most recent films, asked once
    expect(routes.lists()).toHaveLength(1)
    const params = routes.lists()[0].url.searchParams
    expect(Object.fromEntries(params)).toEqual({ view: 'list', type: 'movie', offset: '0', limit: '50' })
  })

  it('says so when the figures or the list are unavailable', async () => {
    stubRoutes(() => { throw new Error('down') })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderScreen(null)

    expect(screen.getByText('Chiffres indisponibles pour le moment.')).toBeTruthy()
    expect(await screen.findByText('La liste est indisponible pour le moment.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('adds the next slice with "Afficher plus"', async () => {
    const routes = stubRoutes((call) => call.url.searchParams.get('offset') === '0'
      ? answer([DUNE, ZOOTOPIE], 3)
      : answer([HEAT], 3))
    renderScreen()

    expect(await screen.findByText('2 films affichés sur 3.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Afficher plus' }))

    expect(await screen.findByText('3 films affichés sur 3.')).toBeTruthy()
    expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual(['Dune : Deuxième partie', 'Zootopie 2', 'Heat'])
    expect(screen.queryByRole('button', { name: 'Afficher plus' })).toBeNull()
    expect(routes.lists()[1].url.searchParams.get('offset')).toBe('2')
  })
})

describe('search and kind', () => {
  it('searches what is typed, after a short delay', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const routes = stubRoutes((call) => {
      const query = call.url.searchParams.get('q')
      if (!query) return answer([DUNE, ZOOTOPIE, HEAT], 522)
      return query === 'villeneuve' ? answer([DUNE], 1) : answer([], 0)
    })
    renderScreen()
    await screen.findByText('3 films affichés sur 522.')

    const field = screen.getByRole('searchbox', { name: 'Rechercher' })
    expect(field.getAttribute('placeholder')).toBe('un titre, une personne')

    // One character is not a search
    fireEvent.change(field, { target: { value: 'v' } })
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 50)
    expect(routes.lists()).toHaveLength(1)

    fireEvent.change(field, { target: { value: 'villeneuve' } })
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 50)
    expect(await screen.findByText('1 film affiché sur 1.')).toBeTruthy()
    expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual(['Dune : Deuxième partie'])
    expect(routes.lists()).toHaveLength(2)
    expect(routes.lists()[1].url.searchParams.get('q')).toBe('villeneuve')

    fireEvent.change(field, { target: { value: 'zzzz' } })
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 50)
    expect(await screen.findByText('Aucun film ne correspond à « zzzz ».')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()

    // Emptying the field brings the most recent films back
    fireEvent.change(field, { target: { value: '' } })
    expect(await screen.findByText('3 films affichés sur 522.')).toBeTruthy()
  })

  it('switches between films and series', async () => {
    const routes = stubRoutes((call) => call.url.searchParams.get('type') === 'series'
      ? answer([], 42, [series('s1', 'Dark'), series('s2', 'Severance', { first_air_date: null, converted_episodes: 17, episode_count: 19, conversion: 'pending' })])
      : answer([DUNE], 522))
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    const films = screen.getByRole('button', { name: 'Films' })
    const seriesButton = screen.getByRole('button', { name: 'Séries' })
    expect(films.getAttribute('aria-pressed')).toBe('true')
    expect(seriesButton.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(seriesButton)
    expect(seriesButton.getAttribute('aria-pressed')).toBe('true')
    const region = await screen.findByRole('region', { name: 'Liste des séries' })
    expect(await within(region).findByText('2 séries affichées sur 42.')).toBeTruthy()
    expect(screen.queryByRole('rowheader', { name: 'Dune : Deuxième partie' })).toBeNull()

    const dark = rowOf('Dark')
    expect(within(dark).getAllByRole('cell').slice(0, 2).map((cell) => cell.textContent)).toEqual(['2017', 'Converti'])
    const severance = rowOf('Severance')
    expect(within(severance).getAllByRole('cell').slice(0, 2).map((cell) => cell.textContent))
      .toEqual(['—', 'En attente de conversion, 17 sur 19 épisodes'])
    expect(routes.lists().at(-1)?.url.searchParams.get('type')).toBe('series')

    fireEvent.click(films)
    expect(await screen.findByText('1 film affiché sur 522.')).toBeTruthy()
  })
})

describe('deletion', () => {
  it('asks inside the page, shows the preview, and sends nothing when cancelled', async () => {
    const routes = stubRoutes(() => answer([DUNE, HEAT], 522))
    const confirmSpy = vi.spyOn(window, 'confirm')
    const { onCatalogChange } = renderScreen()
    await screen.findByText('2 films affichés sur 522.')

    const trigger = within(rowOf('Dune : Deuxième partie')).getByRole('button', { name: 'Supprimer' })
    fireEvent.click(trigger)

    const confirmation = screen.getByRole('group', { name: 'Confirmer la suppression de Dune : Deuxième partie' })
    expect(within(confirmation).getByText('Supprimer « Dune : Deuxième partie » ?')).toBeTruthy()
    // The confirm button waits for the preview
    expect(within(confirmation).getByRole('button', { name: 'Supprimer' }).hasAttribute('disabled')).toBe(true)
    expect(await within(confirmation).findByText('LEON retire le film, 2 favoris, 1 position de lecture et les fichiers convertis.')).toBeTruthy()
    expect(within(confirmation).getByRole('button', { name: 'Supprimer' }).hasAttribute('disabled')).toBe(false)
    expect(document.activeElement).toBe(within(confirmation).getByRole('button', { name: 'Annuler' }))

    const preview = routes.to('GET', '/api/admin/delete-media')
    expect(preview).toHaveLength(1)
    expect(Object.fromEntries(preview[0].url.searchParams)).toEqual({ id: 'm1', type: 'movie' })

    fireEvent.click(within(confirmation).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('group', { name: /Confirmer la suppression/ })).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(screen.getByRole('rowheader', { name: 'Dune : Deuxième partie' })).toBeTruthy()

    expect(routes.writes()).toHaveLength(0)
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(onCatalogChange).not.toHaveBeenCalled()
  })

  it('deletes through the existing route, then updates the line and the figures', async () => {
    const routes = stubRoutes(() => answer([DUNE, HEAT], 522))
    const confirmSpy = vi.spyOn(window, 'confirm')
    const { addToast, onCatalogChange } = renderScreen()
    await screen.findByText('2 films affichés sur 522.')

    fireEvent.click(within(rowOf('Heat')).getByRole('button', { name: 'Supprimer' }))
    const confirmation = screen.getByRole('group', { name: 'Confirmer la suppression de Heat' })
    await within(confirmation).findByText(/^LEON retire le film/)
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Supprimer' }))

    await waitFor(() => expect(screen.queryByRole('rowheader', { name: 'Heat' })).toBeNull())
    expect(screen.getByText('1 film affiché sur 521.')).toBeTruthy()
    expect(screen.queryByRole('group', { name: /Confirmer la suppression/ })).toBeNull()

    const deletions = routes.to('DELETE', '/api/admin/delete-media')
    expect(deletions).toHaveLength(1)
    // The original file stays unless the box is ticked
    expect(Object.fromEntries(deletions[0].url.searchParams)).toEqual({ id: 'm3', type: 'movie' })
    expect(addToast).toHaveBeenCalledWith('success', 'Supprimé', 'Média supprimé')
    expect(onCatalogChange).toHaveBeenCalledTimes(1)
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('removes the original file only when its box is ticked', async () => {
    const routes = stubRoutes(() => answer([DUNE], 522))
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(within(rowOf('Dune : Deuxième partie')).getByRole('button', { name: 'Supprimer' }))
    const confirmation = screen.getByRole('group', { name: /Confirmer la suppression/ })
    fireEvent.click(await within(confirmation).findByRole('checkbox', { name: "Supprimer aussi le fichier d'origine du NAS (irréversible)" }))
    fireEvent.click(within(confirmation).getByRole('button', { name: "Supprimer, fichiers d'origine compris" }))

    await waitFor(() => expect(routes.to('DELETE', '/api/admin/delete-media')).toHaveLength(1))
    expect(Object.fromEntries(routes.to('DELETE', '/api/admin/delete-media')[0].url.searchParams))
      .toEqual({ id: 'm1', type: 'movie', deleteSource: 'true' })
  })

  it('keeps the line when the route refuses, and deletes nothing without a preview', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let previewAvailable = false
    const routes = stubRoutes(() => answer([DUNE], 522), {
      'GET /api/admin/delete-media': () => previewAvailable ? { success: true, preview: PREVIEW } : { error: 'down' },
      'DELETE /api/admin/delete-media': () => ({ success: false, error: 'Média introuvable' }),
    })
    const { addToast, onCatalogChange } = renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    const trigger = within(rowOf('Dune : Deuxième partie')).getByRole('button', { name: 'Supprimer' })
    fireEvent.click(trigger)
    let confirmation = screen.getByRole('group', { name: /Confirmer la suppression/ })
    expect(await within(confirmation).findByText(/L'aperçu de la suppression est indisponible/)).toBeTruthy()
    expect(within(confirmation).getByRole('button', { name: 'Supprimer' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Annuler' }))

    previewAvailable = true
    fireEvent.click(trigger)
    confirmation = screen.getByRole('group', { name: /Confirmer la suppression/ })
    await within(confirmation).findByText(/^LEON retire le film/)
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Supprimer' }))

    await waitFor(() => expect(addToast).toHaveBeenCalledWith('error', 'Suppression impossible', 'Média introuvable'))
    expect(routes.to('DELETE', '/api/admin/delete-media')).toHaveLength(1)
    expect(screen.getByRole('rowheader', { name: 'Dune : Deuxième partie' })).toBeTruthy()
    expect(screen.getByText('1 film affiché sur 522.')).toBeTruthy()
    expect(onCatalogChange).not.toHaveBeenCalled()
  })
})

describe('existing windows', () => {
  it('"Fiche" opens the detail window; saving a correction updates the line', async () => {
    const routes = stubRoutes(() => answer([DUNE, HEAT], 522), {
      'PATCH /api/admin/update-media-info': () => ({ success: true, message: 'ok', media: { id: 'm1', title: 'Dune 2', year: 2023, poster_url: null, tmdb_id: 693134 } }),
    })
    renderScreen()
    await screen.findByText('2 films affichés sur 522.')

    fireEvent.click(within(rowOf('Dune : Deuxième partie')).getByRole('button', { name: 'Fiche' }))
    expect(await screen.findByRole('button', { name: 'Détails' })).toBeTruthy()
    expect(await screen.findByText('693134')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }))
    fireEvent.change(await screen.findByDisplayValue('Dune : Deuxième partie'), { target: { value: 'Dune 2' } })
    fireEvent.click(screen.getByRole('button', { name: /Sauvegarder|Enregistrer/ }))

    await waitFor(() => expect(routes.to('PATCH', '/api/admin/update-media-info')).toHaveLength(1))
    expect(routes.to('PATCH', '/api/admin/update-media-info')[0].body).toMatchObject({ id: 'm1', type: 'movie', title: 'Dune 2' })
    const updated = await screen.findByRole('rowheader', { name: 'Dune 2' })
    expect(within(updated.closest('tr') as HTMLElement).getAllByRole('cell')[0].textContent).toBe('2023')
    // The state of the line is kept
    expect(within(updated.closest('tr') as HTMLElement).getByText('Converti le 4 décembre')).toBeTruthy()
  })

  it('"Supprimer" in the detail window closes it and asks inside the page', async () => {
    const routes = stubRoutes(() => answer([DUNE], 522))
    const confirmSpy = vi.spyOn(window, 'confirm')
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(within(rowOf('Dune : Deuxième partie')).getByRole('button', { name: 'Fiche' }))
    await screen.findByText('Fichiers transcodés')
    fireEvent.click(screen.getAllByRole('button', { name: 'Supprimer' }).at(-1) as HTMLElement)

    expect(screen.queryByRole('button', { name: 'Détails' })).toBeNull()
    const confirmation = screen.getByRole('group', { name: 'Confirmer la suppression de Dune : Deuxième partie' })
    expect(within(confirmation).getByText(/^LEON retire le film/)).toBeTruthy()
    expect(routes.writes()).toHaveLength(0)
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('"Affiche" opens the poster window; choosing a poster updates the line', async () => {
    const routes = stubRoutes(() => answer([DUNE], 522), {
      'GET /api/admin/search-tmdb': () => ({ results: [{ id: 693134, title: 'Dune: Part Two', release_date: '2024-02-27', poster_path: null, overview: '', vote_average: 8 }] }),
      'PATCH /api/admin/update-media-info': () => ({ success: true, media: { id: 'm1', title: 'Dune, deuxième partie', year: 2024, poster_url: '/new.jpg', tmdb_id: 693134 } }),
    })
    const { addToast } = renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(within(rowOf('Dune : Deuxième partie')).getByRole('button', { name: 'Affiche' }))
    expect(screen.getByText('Rechercher sur TMDB')).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('Titre du film...'), { target: { value: 'dune' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rechercher' }))

    fireEvent.click(await screen.findByText('Dune: Part Two'))
    await waitFor(() => expect(routes.to('PATCH', '/api/admin/update-media-info')).toHaveLength(1))
    expect(routes.to('GET', '/api/admin/search-tmdb')[0].url.searchParams.get('type')).toBe('movie')
    expect(routes.to('PATCH', '/api/admin/update-media-info')[0].body).toEqual({ id: 'm1', type: 'movie', tmdb_id: 693134, refreshFromTmdb: true })

    expect(await screen.findByRole('rowheader', { name: 'Dune, deuxième partie' })).toBeTruthy()
    expect(screen.queryByText('Rechercher sur TMDB')).toBeNull()
    expect(addToast).toHaveBeenCalledWith('success', 'Affiche mise à jour', 'Les métadonnées ont été synchronisées avec TMDB')
  })
})

describe('catch-up and import', () => {
  const RUNNING = (step: string | null) => ({ catchUp: { isRunning: true, step, startedAt: '2026-12-12T10:00:00Z', completedAt: null, result: null } })
  const DONE = {
    catchUp: {
      isRunning: false, step: null, startedAt: '2026-12-12T10:00:00Z', completedAt: '2026-12-12T10:05:00Z',
      result: { addedFilms: 2, addedEpisodes: 5, postersFound: 1, queued: 7, failedSteps: [] },
    },
  }

  it('"Rechercher les fichiers oubliés" starts the catch-up, follows it, then gives its figures and reads the list again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let readings = 0
    const routes = stubRoutes(() => answer([DUNE], 522), {
      'POST /api/admin/catch-up': () => ({ success: true, ...RUNNING(null) }),
      // On opening: idle; then the step running; then the figures
      'GET /api/admin/catch-up': () => [IDLE_CATCH_UP, RUNNING('posters'), DONE][Math.min(readings++, 2)],
    })
    const { onCatalogChange } = renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    const button = screen.getByRole('button', { name: 'Rechercher les fichiers oubliés' })
    expect(button.getAttribute('aria-describedby')).toBe('library-catch-up-hint')
    expect(screen.getByText('Ajoute les films et épisodes oubliés et les met en conversion. Ne retire jamais rien.')).toBeTruthy()

    fireEvent.click(button)
    expect(button.hasAttribute('disabled')).toBe(true)
    expect(await screen.findByText('Recherche en cours…')).toBeTruthy()
    expect(routes.to('POST', '/api/admin/catch-up')).toHaveLength(1)

    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(await screen.findByText('Recherche en cours : recherche des affiches…')).toBeTruthy()

    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(await screen.findByText(
      'Recherche terminée : 2 films ajoutés, 5 épisodes ajoutés, 1 affiche trouvée, 7 fichiers mis en conversion.'
    )).toBeTruthy()
    expect(onCatalogChange).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(routes.lists()).toHaveLength(2))
    expect(button.hasAttribute('disabled')).toBe(false)
    // The page only starts and reads the catch-up: no other route is written to
    expect(routes.writes().map((call) => call.url.pathname)).toEqual(['/api/admin/catch-up'])
  })

  it('a second press while one runs is refused politely, and the running one is followed to its figures', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let readings = 0
    stubRoutes(() => answer([DUNE], 522), {
      'POST /api/admin/catch-up': () => Response.json({
        success: false, error: 'Une recherche est déjà en cours. Son bilan s’affichera à la fin.', ...RUNNING('series'),
      }, { status: 409 }),
      'GET /api/admin/catch-up': () => [IDLE_CATCH_UP, DONE][Math.min(readings++, 1)],
    })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(screen.getByRole('button', { name: 'Rechercher les fichiers oubliés' }))
    expect(await screen.findByText('Une recherche est déjà en cours. Son bilan s’affichera à la fin.')).toBeTruthy()

    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(await screen.findByText(/^Recherche terminée : 2 films ajoutés/)).toBeTruthy()
  })

  it('follows a catch-up already running when the page opens', async () => {
    stubRoutes(() => answer([DUNE], 522), { 'GET /api/admin/catch-up': () => RUNNING('import') })
    renderScreen()

    expect(await screen.findByText('Recherche en cours : ajout des fichiers oubliés…')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Rechercher les fichiers oubliés' }).hasAttribute('disabled')).toBe(true)
  })

  it('says when the catch-up could not start', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubRoutes(() => answer([DUNE], 522), {
      'POST /api/admin/catch-up': () => Response.json({ error: 'boom' }, { status: 500 }),
    })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(screen.getByRole('button', { name: 'Rechercher les fichiers oubliés' }))
    expect(await screen.findByText('La recherche n’a pas pu démarrer.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Rechercher les fichiers oubliés' }).hasAttribute('disabled')).toBe(false)
  })

  it('"Ajouter" opens a panel of the page whose second way is the existing import form (TÉLÉVERSEMENT-2)', async () => {
    const routes = stubRoutes(() => answer([DUNE], 522))
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    const add = screen.getByRole('button', { name: 'Ajouter' })
    expect(add.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(add)
    expect(add.getAttribute('aria-expanded')).toBe('true')

    const panel = screen.getByRole('region', { name: 'Ajouter' })
    const ways = within(panel).getByRole('group', { name: 'Comment ajouter' })
    expect(within(ways).getByRole('button', { name: 'Envoyer depuis cet appareil' }).getAttribute('aria-pressed')).toBe('true')
    expect(routes.to('POST', '/api/import')).toHaveLength(0)
    fireEvent.click(within(ways).getByRole('button', { name: 'Rattacher un fichier déjà sur le NAS' }))
    expect(within(panel).getByPlaceholderText('/leon/media/films/MonFilm.mkv')).toBeTruthy()
    // Only the listing of the files not imported yet is asked: nothing is imported
    await waitFor(() => expect(routes.to('POST', '/api/import')).toHaveLength(1))
    expect(routes.to('POST', '/api/import')[0].body).toEqual({ mode: 'list-unimported' })

    fireEvent.click(within(panel).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('region', { name: 'Ajouter' })).toBeNull()
  })
})

describe('Sans affiche (ADMIN-4C)', () => {
  const WITH_POSTER = movie('m4', 'Le Parrain', { poster_url: '/parrain.jpg', tmdb_id: 238 })

  it('shows how many films have no poster, and keeps only them when pressed', async () => {
    const routes = stubRoutes((call) => call.url.searchParams.get('poster') === 'missing'
      ? answer([HEAT, ZOOTOPIE], 12, [], 12)
      : answer([DUNE, WITH_POSTER], 522, [], 12))
    renderScreen()
    await screen.findByText('2 films affichés sur 522.')

    const missing = screen.getByRole('button', { name: 'Sans affiche (12)' })
    expect(missing.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(missing)
    expect(missing.getAttribute('aria-pressed')).toBe('true')

    expect(await screen.findByText('2 films affichés sur 12 sans affiche.')).toBeTruthy()
    expect(screen.getAllByRole('rowheader').map((header) => header.textContent)).toEqual(['Heat', 'Zootopie 2'])
    expect(Object.fromEntries(routes.lists().at(-1)!.url.searchParams)).toEqual({
      view: 'list', type: 'movie', offset: '0', limit: '50', poster: 'missing',
    })

    // Pressed again: the whole list comes back
    fireEvent.click(missing)
    expect(await screen.findByText('2 films affichés sur 522.')).toBeTruthy()
    expect(routes.lists().at(-1)!.url.searchParams.has('poster')).toBe(false)
    expect(routes.writes()).toHaveLength(0)
  })

  it('applies to the series too, with their own count, and keeps the search', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const routes = stubRoutes((call) => {
      const params = call.url.searchParams
      if (params.get('type') === 'series') return answer([], 1, [series('s1', 'Dark', { poster_url: null })], 3)
      return answer([HEAT], 12, [], 12)
    })
    renderScreen()
    await screen.findByText('1 film affiché sur 12.')

    fireEvent.click(screen.getByRole('button', { name: 'Sans affiche (12)' }))
    await screen.findByText('1 film affiché sur 12 sans affiche.')
    fireEvent.click(screen.getByRole('button', { name: 'Séries' }))
    expect(await screen.findByRole('button', { name: 'Sans affiche (3)' })).toBeTruthy()
    expect(routes.lists().at(-1)!.url.searchParams.get('type')).toBe('series')
    expect(routes.lists().at(-1)!.url.searchParams.get('poster')).toBe('missing')

    fireEvent.change(screen.getByRole('searchbox', { name: 'Rechercher' }), { target: { value: 'dark' } })
    vi.advanceTimersByTime(SEARCH_DELAY_MS)
    await waitFor(() => expect(routes.lists().at(-1)!.url.searchParams.get('q')).toBe('dark'))
    expect(routes.lists().at(-1)!.url.searchParams.get('poster')).toBe('missing')
  })

  it('says when every film has a poster', async () => {
    stubRoutes((call) => call.url.searchParams.get('poster') === 'missing'
      ? answer([], 0, [], 0)
      : answer([WITH_POSTER], 522, [], 0))
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(screen.getByRole('button', { name: 'Sans affiche (0)' }))
    expect(await screen.findByText('Tous les films ont une affiche.')).toBeTruthy()
  })

  it('shows the label without a number while the count is unknown', async () => {
    stubRoutes(() => answer([DUNE], 522))
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')
    expect(screen.getByRole('button', { name: 'Sans affiche' })).toBeTruthy()
  })

  it('takes a film out of the filtered list once its poster is chosen, and the count follows', async () => {
    const routes = stubRoutes(() => answer([HEAT, ZOOTOPIE], 12, [], 12), {
      'GET /api/admin/search-tmdb': () => ({ results: [{ id: 949, title: 'Heat (TMDB)', release_date: '1995-12-15', poster_path: null, overview: '', vote_average: 8 }] }),
      'PATCH /api/admin/update-media-info': () => ({ success: true, media: { id: 'm3', title: 'Heat', year: 1995, poster_url: '/heat.jpg', tmdb_id: 949 } }),
    })
    const { addToast } = renderScreen()
    await screen.findByText('2 films affichés sur 12.')
    fireEvent.click(screen.getByRole('button', { name: 'Sans affiche (12)' }))
    await screen.findByText('2 films affichés sur 12 sans affiche.')

    // The "Affiche" of the line: the same window and the same routes as the former Affiches screen
    fireEvent.click(within(rowOf('Heat')).getByRole('button', { name: 'Affiche' }))
    fireEvent.change(screen.getByPlaceholderText('Titre du film...'), { target: { value: 'heat' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rechercher' }))
    fireEvent.click(await screen.findByText('Heat (TMDB)'))
    await waitFor(() => expect(routes.to('PATCH', '/api/admin/update-media-info')).toHaveLength(1))
    expect(routes.to('PATCH', '/api/admin/update-media-info')[0].body).toEqual({ id: 'm3', type: 'movie', tmdb_id: 949, refreshFromTmdb: true })

    expect(await screen.findByText('1 film affiché sur 11 sans affiche.')).toBeTruthy()
    expect(screen.queryByRole('rowheader', { name: 'Heat' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Sans affiche (11)' })).toBeTruthy()
    expect(addToast).toHaveBeenCalledWith('success', 'Affiche mise à jour', 'Les métadonnées ont été synchronisées avec TMDB')
  })
})

describe('Rarement utile (ADMIN-4C)', () => {
  const SIMULATION = {
    success: true,
    dryRun: true,
    result: { checked: 522, missing: 2, deleted: 0, errors: 0, details: [{ id: 'id-heat', title: 'Heat' }, { id: 'id-ronin', title: 'Ronin' }] },
  }

  function rarely() {
    return screen.getByRole('region', { name: 'Rarement utile' })
  }

  it('previews the films whose file disappeared, inside the page, and removes nothing when cancelled', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const routes = stubRoutes(() => answer([DUNE], 522), {
      'GET /api/admin/cleanup-missing': () => SIMULATION,
      'POST /api/admin/cleanup-missing': () => ({ success: true, result: { checked: 522, missing: 2, deleted: 2, errors: 0 } }),
    })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    const trigger = within(rarely()).getByRole('button', { name: 'Retirer les films disparus' })
    fireEvent.click(trigger)
    const question = within(rarely()).getByRole('group', { name: 'Confirmer le retrait des films disparus' })
    expect(within(question).getByText("Recherche des films dont le fichier n'existe plus…")).toBeTruthy()

    expect(await within(question).findByText("Retirer de LEON les 2 films dont le fichier n'existe plus sur le NAS ?")).toBeTruthy()
    expect(within(question).getByText("« Heat » et « Ronin ». Leur fiche est retirée du catalogue ; aucun fichier n'est touché.")).toBeTruthy()
    // The simulation is the GET of the route: nothing removed by reading it
    expect(routes.to('GET', '/api/admin/cleanup-missing')).toHaveLength(1)
    expect(within(question).getByRole('button', { name: 'Annuler' })).toBe(document.activeElement)

    fireEvent.click(within(question).getByRole('button', { name: 'Annuler' }))
    expect(within(rarely()).queryByRole('group')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(routes.to('POST', '/api/admin/cleanup-missing')).toHaveLength(0)
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('removes them through the existing route once confirmed, then reads the list and the figures again', async () => {
    const routes = stubRoutes(() => answer([DUNE], 522), {
      'GET /api/admin/cleanup-missing': () => SIMULATION,
      'POST /api/admin/cleanup-missing': () => ({ success: true, result: { checked: 522, missing: 2, deleted: 2, errors: 0 } }),
    })
    const { onCatalogChange } = renderScreen()
    await screen.findByText('1 film affiché sur 522.')
    const listsBefore = routes.lists().length

    fireEvent.click(within(rarely()).getByRole('button', { name: 'Retirer les films disparus' }))
    fireEvent.click(await within(rarely()).findByRole('button', { name: 'Retirer 2 films' }))

    expect(await within(rarely()).findByText('Nettoyage terminé : 2 films retirés.')).toBeTruthy()
    expect(routes.to('POST', '/api/admin/cleanup-missing')).toHaveLength(1)
    expect(routes.to('POST', '/api/admin/cleanup-missing')[0].url.search).toBe('')
    // ADMIN-6D: only the films of the preview, by their ids
    expect(routes.to('POST', '/api/admin/cleanup-missing')[0].body).toEqual({ ids: ['id-heat', 'id-ronin'] })
    expect(within(rarely()).queryByRole('group')).toBeNull()
    expect(onCatalogChange).toHaveBeenCalled()
    await waitFor(() => expect(routes.lists().length).toBe(listsBefore + 1))
  })

  it('offers nothing to remove when no file disappeared', async () => {
    const routes = stubRoutes(() => answer([DUNE], 522), {
      'GET /api/admin/cleanup-missing': () => ({ success: true, dryRun: true, result: { checked: 522, missing: 0, deleted: 0, errors: 0, details: [] } }),
    })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(within(rarely()).getByRole('button', { name: 'Retirer les films disparus' }))
    expect(await within(rarely()).findByText('Aucun film disparu : tous les fichiers sont sur le NAS (522 films vérifiés). Rien à retirer.')).toBeTruthy()
    expect(within(rarely()).queryByRole('button', { name: /^Retirer \d/ })).toBeNull()
    fireEvent.click(within(rarely()).getByRole('button', { name: 'Fermer' }))
    expect(routes.to('POST', '/api/admin/cleanup-missing')).toHaveLength(0)
  })

  it('removes nothing when the preview is unavailable', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const routes = stubRoutes(() => answer([DUNE], 522), {
      'GET /api/admin/cleanup-missing': () => { throw new Error('down') },
    })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(within(rarely()).getByRole('button', { name: 'Retirer les films disparus' }))
    expect(await within(rarely()).findByText('La recherche des films disparus est indisponible : rien ne sera retiré. Réessayez dans un instant.')).toBeTruthy()
    expect(within(rarely()).queryByRole('button', { name: /^Retirer \d/ })).toBeNull()
    expect(routes.to('POST', '/api/admin/cleanup-missing')).toHaveLength(0)
  })
  it('shows the refusal of the route and offers nothing to remove (ADMIN-6D)', async () => {
    const refusal = "30 films semblent disparus sur 522 films vérifiés, plus que la limite de sécurité (10 % du catalogue ou 25 films) : rien n'est retiré."
    const routes = stubRoutes(() => answer([DUNE], 522), {
      'GET /api/admin/cleanup-missing': () => ({ success: false, refused: 'threshold', error: refusal }),
    })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(within(rarely()).getByRole('button', { name: 'Retirer les films disparus' }))
    expect(await within(rarely()).findByRole('alert')).toHaveProperty('textContent', refusal)
    expect(within(rarely()).queryByRole('button', { name: /^Retirer \d/ })).toBeNull()
    fireEvent.click(within(rarely()).getByRole('button', { name: 'Fermer' }))
    expect(routes.to('POST', '/api/admin/cleanup-missing')).toHaveLength(0)
  })

  it('removes nothing when the preview does not name the films by their ids (ADMIN-6D)', async () => {
    const routes = stubRoutes(() => answer([DUNE], 522), {
      'GET /api/admin/cleanup-missing': () => ({ ...SIMULATION, result: { ...SIMULATION.result, details: [{ title: 'Heat' }, { title: 'Ronin' }] } }),
    })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(within(rarely()).getByRole('button', { name: 'Retirer les films disparus' }))
    expect(await within(rarely()).findByText('La recherche des films disparus est indisponible : rien ne sera retiré. Réessayez dans un instant.')).toBeTruthy()
    expect(within(rarely()).queryByRole('button', { name: /^Retirer \d/ })).toBeNull()
    expect(routes.to('POST', '/api/admin/cleanup-missing')).toHaveLength(0)
  })

  it('says which films came back and were kept, and a refusal at removal time (ADMIN-6D)', async () => {
    stubRoutes(() => answer([DUNE], 522), {
      'GET /api/admin/cleanup-missing': () => SIMULATION,
      'POST /api/admin/cleanup-missing': () => ({
        success: true,
        result: { checked: 2, missing: 1, deleted: 1, kept: 1, errors: 0, details: [{ id: 'id-ronin', title: 'Ronin', status: 'kept' }, { id: 'id-heat', title: 'Heat', status: 'deleted' }] },
      }),
    })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')
    fireEvent.click(within(rarely()).getByRole('button', { name: 'Retirer les films disparus' }))
    fireEvent.click(await within(rarely()).findByRole('button', { name: 'Retirer 2 films' }))
    expect(await within(rarely()).findByText("Nettoyage terminé : 1 film retiré. 1 film (« Ronin ») est revenu sur le NAS depuis l'aperçu : il est gardé.")).toBeTruthy()
  })
})

describe('Générique on the detail window (ADMIN-4C)', () => {
  it('shows the "Générique" section on the detail window of a series, not of a film', async () => {
    const routes = stubRoutes((call) => call.url.searchParams.get('type') === 'series'
      ? answer([], 1, [series('s1', 'Dark')])
      : answer([DUNE], 522), {
      'GET /api/admin/credits-settings': () => ({ success: true, settings: [{ show_name: 'Dark', season_number: null, credits_duration: 90 }] }),
      'GET /api/series/s1': () => ({ success: true, serie: { seasons: [{ season: 1 }, { season: 2 }] } }),
    })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(within(rowOf('Dune : Deuxième partie')).getByRole('button', { name: 'Fiche' }))
    await screen.findByRole('button', { name: 'Détails' })
    expect(screen.queryByRole('region', { name: 'Générique' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))

    fireEvent.click(screen.getByRole('button', { name: 'Séries' }))
    await screen.findByText('1 série affichée sur 1.')
    fireEvent.click(within(rowOf('Dark')).getByRole('button', { name: 'Fiche' }))

    const credits = await screen.findByRole('region', { name: 'Générique' })
    const lines = await within(credits).findAllByRole('listitem')
    expect(lines.map((line) => line.textContent)).toEqual([
      'Toute la série1:30ModifierRetirer',
      'Saison 11:30, comme la sérieRégler',
      'Saison 21:30, comme la sérieRégler',
    ])
    expect(routes.to('GET', '/api/admin/credits-settings')[0].url.searchParams.get('show_name')).toBe('Dark')
    expect(routes.writes()).toHaveLength(0)
  })
})

describe('windows and panels at the keyboard (ADMIN-6D)', () => {
  /** Clicks as a browser does: the button takes the focus, then the click */
  function press(button: HTMLElement) {
    button.focus()
    fireEvent.click(button)
  }

  function escape() {
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
  }

  it('"Fiche": the focus goes to its title, Escape closes it and the focus goes back to its button', async () => {
    stubRoutes(() => answer([DUNE], 522))
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    const open = within(rowOf('Dune : Deuxième partie')).getByRole('button', { name: 'Fiche' })
    press(open)
    const dialog = await screen.findByRole('dialog')
    expect(document.activeElement).toBe(within(dialog).getByRole('heading', { level: 3 }))

    // Tab after the last control comes back to the first one of the window
    const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])'))
    controls.at(-1)?.focus()
    fireEvent.keyDown(document.activeElement as Element, { key: 'Tab' })
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Fermer la fiche' }))

    escape()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(open)
  })

  it('"Choisir sur TMDB" in the Fiche: Escape closes the image choice only', async () => {
    stubRoutes(() => answer([DUNE], 522), {
      'GET /api/admin/tmdb-images': () => ({ success: true, backdrops: [] }),
    })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    press(within(rowOf('Dune : Deuxième partie')).getByRole('button', { name: 'Fiche' }))
    await screen.findByText('693134')
    press(screen.getByRole('button', { name: 'Modifier' }))
    const choose = await screen.findByRole('button', { name: 'Choisir sur TMDB' })
    press(choose)
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: "Choisir l'image de fond" }))

    escape()
    expect(screen.queryByRole('heading', { name: "Choisir l'image de fond" })).toBeNull()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(document.activeElement).toBe(choose)
  })

  it('"Affiche": the focus goes to the search field, Escape closes and gives it back', async () => {
    stubRoutes(() => answer([DUNE], 522))
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    const open = within(rowOf('Dune : Deuxième partie')).getByRole('button', { name: 'Affiche' })
    press(open)
    expect(document.activeElement).toBe(screen.getByPlaceholderText('Titre du film...'))
    escape()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(open)
  })

  it('"Ajouter": the focus goes to the title of the panel, Escape closes it and gives it back', async () => {
    stubRoutes(() => answer([DUNE], 522))
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    const add = screen.getByRole('button', { name: 'Ajouter' })
    press(add)
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Ajouter' }))
    escape()
    expect(screen.queryByRole('region', { name: 'Ajouter' })).toBeNull()
    expect(add.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(add)
  })

  it('Escape cancels the confirmations inside the page, removing nothing', async () => {
    const routes = stubRoutes(() => answer([DUNE], 522), {
      'GET /api/admin/cleanup-missing': () => ({ success: true, dryRun: true, result: { checked: 522, missing: 1, details: [{ id: 'id-heat', title: 'Heat' }] } }),
    })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    const remove = within(rowOf('Dune : Deuxième partie')).getByRole('button', { name: 'Supprimer' })
    press(remove)
    await screen.findByText(/^LEON retire le film/)
    escape()
    expect(screen.queryByRole('group', { name: 'Confirmer la suppression de Dune : Deuxième partie' })).toBeNull()
    expect(document.activeElement).toBe(remove)

    const trigger = screen.getByRole('button', { name: 'Retirer les films disparus' })
    press(trigger)
    await screen.findByRole('button', { name: 'Retirer 1 film' })
    escape()
    expect(screen.queryByRole('group', { name: 'Confirmer le retrait des films disparus' })).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(routes.writes()).toHaveLength(0)
  })
})

describe('outside the NAS (ADMIN-NAS-SEUL)', () => {
  const NAS_ONLY_MESSAGE = 'Cette action ne fonctionne que sur le LEON du NAS.'
  const refused = () => Response.json({ success: false, error: NAS_ONLY_MESSAGE, code: 'nas-only' }, { status: 503 })

  it('« Rechercher les fichiers oubliés » says why nothing started, under the button', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubRoutes(() => answer([DUNE], 522), { 'POST /api/admin/catch-up': refused })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(screen.getByRole('button', { name: 'Rechercher les fichiers oubliés' }))
    expect(await screen.findByText(NAS_ONLY_MESSAGE)).toBeTruthy()
    expect(screen.queryByText('La recherche n’a pas pu démarrer.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Rechercher les fichiers oubliés' }).hasAttribute('disabled')).toBe(false)
  })

  it('« Supprimer » shows the refusal of its preview, and nothing can be deleted', async () => {
    const routes = stubRoutes(() => answer([DUNE], 522), { 'GET /api/admin/delete-media': refused })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(within(rowOf('Dune : Deuxième partie')).getByRole('button', { name: 'Supprimer' }))
    const confirmation = screen.getByRole('group', { name: /Confirmer la suppression/ })
    expect(await within(confirmation).findByText(NAS_ONLY_MESSAGE)).toBeTruthy()
    expect(within(confirmation).getByRole('button', { name: 'Supprimer' }).hasAttribute('disabled')).toBe(true)
    expect(routes.to('DELETE', '/api/admin/delete-media')).toHaveLength(0)
  })

  it('« Retirer les films disparus » shows the refusal of its preview, and offers nothing to remove', async () => {
    const routes = stubRoutes(() => answer([DUNE], 522), { 'GET /api/admin/cleanup-missing': refused })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    const rarely = screen.getByRole('region', { name: 'Rarement utile' })
    fireEvent.click(within(rarely).getByRole('button', { name: 'Retirer les films disparus' }))
    expect(await within(rarely).findByRole('alert')).toHaveProperty('textContent', NAS_ONLY_MESSAGE)
    expect(within(rarely).queryByRole('button', { name: /^Retirer \d/ })).toBeNull()
    expect(routes.to('POST', '/api/admin/cleanup-missing')).toHaveLength(0)
  })

  it('« Rattacher un fichier déjà sur le NAS » says so as soon as it opens', async () => {
    stubRoutes(() => answer([DUNE], 522), { 'POST /api/import': refused })
    renderScreen()
    await screen.findByText('1 film affiché sur 522.')

    fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }))
    const panel = screen.getByRole('region', { name: 'Ajouter' })
    fireEvent.click(within(panel).getByRole('button', { name: 'Rattacher un fichier déjà sur le NAS' }))
    expect(await within(panel).findByRole('alert')).toHaveProperty('textContent', NAS_ONLY_MESSAGE)
  })
})
