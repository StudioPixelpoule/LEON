/**
 * E2E: the admin Médiathèque list (ADMIN-4A), with the e2e-admin account.
 *
 * No test ever deletes, corrects, imports or looks for files for real: every request
 * that is not a GET to the routes of those actions is answered here, recorded
 * and never reaches the server. The list and the search are read from the
 * real catalogue; the deletion preview, which looks for files on the NAS and
 * is refused on a test server (ADMIN-NAS-SEUL), is answered here.
 */

import { test, expect, type APIResponse, type Page, type Request } from '@playwright/test'
import path from 'path'

const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')
const LIST_ADDRESS = '/admin?vue=mediatheque'
const LIST_ROUTE = '/api/admin/library-search'

const ACTION_PATHS = new Set([
  '/api/admin/delete-media',
  '/api/admin/update-media-info',
  '/api/admin/cleanup-missing',
  '/api/admin/catch-up',
  '/api/import',
])

const CATCH_UP_DONE = {
  isRunning: false, step: null, startedAt: '2026-12-12T10:00:00Z', completedAt: '2026-12-12T10:00:01Z',
  result: { addedFilms: 0, addedEpisodes: 0, postersFound: 0, queued: 0, failedSteps: [] },
}

const STATE = /^(Converti|Converti le \d{1,2} \S+( \d{4})?|En conversion|En attente de conversion(, [\d\s]+ sur [\d\s]+ épisodes?)?)$/
const FILMS_SHOWN = /^(\d+) films? affichés? sur ([\d\s]+)\./
const SERIES_SHOWN = /^(\d+) séries? affichées? sur ([\d\s]+)\./

interface ListBody {
  total: number
  peopleSearched: boolean
  results: {
    movies: Array<{ id: string; title: string; conversion: string }>
    series: Array<{ id: string; title: string }>
  }
}

/** Answers every action (anything but a GET) sent to the action routes, and records it */
async function blockActions(page: Page): Promise<Request[]> {
  const actions: Request[] = []
  await page.route((url) => ACTION_PATHS.has(url.pathname), async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fallback()
    actions.push(request)
    const pathname = new URL(request.url()).pathname
    // The catch-up answers as already finished: nothing to follow afterwards
    if (pathname === '/api/admin/catch-up') return route.fulfill({ json: { success: true, catchUp: CATCH_UP_DONE } })
    if (pathname === '/api/import') return route.fulfill({ json: { files: [] } })
    return route.fulfill({ json: { success: true, message: 'e2e' } })
  })
  return actions
}

/** A browser dialog would mean a confirmation left the page: fail on any */
function forbidDialogs(page: Page): string[] {
  const dialogs: string[] = []
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.message())
    await dialog.dismiss()
  })
  return dialogs
}

async function openList(page: Page) {
  await page.goto(LIST_ADDRESS)
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur (.env)')
  }
}

function main(page: Page) {
  return page.getByRole('main')
}

function films(page: Page) {
  return main(page).getByRole('region', { name: 'Liste des films' })
}

async function listBody(response: APIResponse): Promise<ListBody> {
  expect(response.ok()).toBe(true)
  return (await response.json()) as ListBody
}

/** What the list route answers for the films, read with the admin session */
async function readFilms(page: Page, query = ''): Promise<ListBody> {
  const params = new URLSearchParams({ view: 'list', type: 'movie', offset: '0', limit: '50' })
  if (query) params.set('q', query)
  return listBody(await page.request.get(`${LIST_ROUTE}?${params.toString()}`))
}

function count(text: string): number {
  return Number(text.replace(/\s/g, ''))
}

test.describe('Bibliotheque admin', () => {
  test.use({ storageState: ADMIN_STATE })

  test('la liste affiche les films les plus recents, sans recherche', async ({ page }) => {
    const actions = await blockActions(page)
    await openList(page)

    await expect(main(page).getByText('Médiathèque.', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(main(page).getByText(/^[\d\s]+ films?, [\d\s]+ séries? et [\d\s]+ épisodes?\.$/)).toBeVisible({ timeout: 15_000 })
    await expect(main(page).getByRole('button', { name: 'Rechercher les fichiers oubliés' })).toBeVisible()
    await expect(main(page).getByRole('button', { name: 'Ajouter', exact: true })).toBeVisible()
    await expect(main(page).getByRole('button', { name: 'Films', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(main(page).getByRole('searchbox', { name: 'Rechercher' })).toHaveAttribute('placeholder', 'un titre, une personne')

    const expected = await readFilms(page)
    test.skip(expected.total === 0, 'Aucun film dans le catalogue')

    const shown = Math.min(50, expected.total)
    await expect(films(page).getByRole('rowheader')).toHaveCount(shown, { timeout: 15_000 })
    // Same order as the route: the films added most recently first
    await expect(films(page).getByRole('rowheader').first()).toHaveText(expected.results.movies[0].title)
    await expect(films(page).getByRole('columnheader')).toHaveText(['Titre', 'Année', 'État', 'Actions'])

    const first = films(page).getByRole('row').nth(1)
    await expect(first.getByRole('cell').nth(1)).toHaveText(STATE)
    await expect(first.getByRole('button')).toHaveText(['Fiche', 'Affiche', 'Supprimer'])

    const footer = await films(page).getByText(FILMS_SHOWN).innerText()
    const [, shownText, totalText] = footer.match(FILMS_SHOWN) ?? []
    expect(Number(shownText)).toBe(shown)
    expect(count(totalText)).toBe(expected.total)
    await expect(films(page).getByRole('button', { name: 'Afficher plus' })).toHaveCount(expected.total > 50 ? 1 : 0)

    expect(actions).toHaveLength(0)
  })

  test('« Afficher plus » ajoute la tranche suivante', async ({ page }) => {
    await blockActions(page)
    const expected = await readFilms(page)
    test.skip(expected.total <= 50, 'Moins de 51 films dans le catalogue')

    await openList(page)
    await expect(films(page).getByRole('rowheader')).toHaveCount(50, { timeout: 15_000 })
    await films(page).getByRole('button', { name: 'Afficher plus' }).click()
    await expect(films(page).getByRole('rowheader')).toHaveCount(Math.min(100, expected.total), { timeout: 15_000 })
  })

  test('la recherche filtre les medias', async ({ page }) => {
    const actions = await blockActions(page)
    const all = await readFilms(page)
    const title = all.results.movies.map((movie) => movie.title?.trim() ?? '').find((candidate) => candidate.length >= 3)
    test.skip(!title, 'Aucun film dans le catalogue')
    if (!title) return

    // What the route finds for that title is what the screen must show
    const expected = await readFilms(page, title)
    expect(expected.total).toBeGreaterThanOrEqual(1)
    expect(expected.total).toBeLessThanOrEqual(all.total)
    expect(expected.peopleSearched).toBe(true)
    expect(expected.results.movies.some((movie) => movie.title === title)).toBe(true)

    await openList(page)
    await expect(films(page).getByRole('rowheader').first()).toBeVisible({ timeout: 15_000 })
    const search = main(page).getByRole('searchbox', { name: 'Rechercher' })
    await search.fill(title)

    const shown = Math.min(50, expected.total)
    await expect(films(page).getByRole('rowheader')).toHaveCount(shown, { timeout: 15_000 })
    await expect(films(page).getByRole('rowheader', { name: title, exact: true }).first()).toBeVisible()
    await expect(films(page).getByRole('rowheader')).toHaveText(expected.results.movies.slice(0, shown).map((movie) => movie.title))
    const footer = await films(page).getByText(FILMS_SHOWN).innerText()
    expect(count((footer.match(FILMS_SHOWN) ?? [])[2])).toBe(expected.total)

    // A text no title or person carries empties the list and says so
    const nothing = 'zzqx-e2e-aucun-titre'
    await search.fill(nothing)
    await expect(films(page).getByText(`Aucun film ne correspond à « ${nothing} ».`)).toBeVisible({ timeout: 15_000 })
    await expect(films(page).getByRole('rowheader')).toHaveCount(0)

    // Emptying the field brings the most recent films back
    await search.fill('')
    await expect(films(page).getByRole('rowheader')).toHaveCount(Math.min(50, all.total), { timeout: 15_000 })

    expect(actions).toHaveLength(0)
  })

  test('la recherche trouve un film par le nom de son realisateur', async ({ page }) => {
    await blockActions(page)
    const catalogue = await page.request.get('/api/media/grouped?type=movie')
    expect(catalogue.ok()).toBe(true)
    const body = (await catalogue.json()) as { media: Array<{ title: string | null; director: string | { name: string } | null }> }
    const withDirector = body.media
      .map((movie) => ({ title: movie.title, director: typeof movie.director === 'string' ? movie.director : movie.director?.name ?? '' }))
      .find((movie) => movie.title && movie.director.trim().length >= 5)
    test.skip(!withDirector, 'Aucun film avec un réalisateur dans le catalogue')
    if (!withDirector?.title) return

    const expected = await readFilms(page, withDirector.director)
    expect(expected.peopleSearched).toBe(true)
    expect(expected.results.movies.map((movie) => movie.title)).toContain(withDirector.title)

    await openList(page)
    await main(page).getByRole('searchbox', { name: 'Rechercher' }).fill(withDirector.director)
    await expect(films(page).getByRole('rowheader')).toHaveCount(Math.min(50, expected.total), { timeout: 15_000 })
    await expect(films(page).getByRole('rowheader', { name: withDirector.title, exact: true }).first()).toBeVisible()
  })

  test('« Séries » affiche les series', async ({ page }) => {
    const actions = await blockActions(page)
    const expected = await listBody(await page.request.get(`${LIST_ROUTE}?view=list&type=series&offset=0&limit=50`))

    await openList(page)
    await expect(films(page)).toBeVisible({ timeout: 15_000 })
    await main(page).getByRole('button', { name: 'Séries', exact: true }).click()
    await expect(main(page).getByRole('button', { name: 'Séries', exact: true })).toHaveAttribute('aria-pressed', 'true')

    const series = main(page).getByRole('region', { name: 'Liste des séries' })
    await expect(series).toBeVisible()
    const shown = Math.min(50, expected.total)
    await expect(series.getByRole('rowheader')).toHaveCount(shown, { timeout: 15_000 })
    if (shown > 0) {
      await expect(series.getByRole('rowheader').first()).toHaveText(expected.results.series[0].title)
      await expect(series.getByRole('row').nth(1).getByRole('cell').nth(1)).toHaveText(STATE)
      const footer = await series.getByText(SERIES_SHOWN).innerText()
      expect(count((footer.match(SERIES_SHOWN) ?? [])[2])).toBe(expected.total)
    } else {
      await expect(series.getByText('Aucune série pour le moment.')).toBeVisible()
    }
    expect(actions).toHaveLength(0)
  })

  test('clic sur « Fiche » ouvre le detail du media', async ({ page }) => {
    const actions = await blockActions(page)
    const dialogs = forbidDialogs(page)
    const expected = await readFilms(page)
    test.skip(expected.total === 0, 'Aucun film dans le catalogue')
    const title = expected.results.movies[0].title

    await openList(page)
    const row = films(page).getByRole('row').filter({ has: page.getByRole('rowheader', { name: title, exact: true }) }).first()
    await expect(row).toBeVisible({ timeout: 15_000 })
    await row.getByRole('button', { name: 'Fiche', exact: true }).click()

    // The existing detail window: its two tabs, the title, the type
    await expect(page.getByRole('button', { name: 'Détails' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Modifier' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 3, name: title, exact: true })).toBeVisible()

    // The edit tab carries the title of that media (read from the existing route)
    await page.getByRole('button', { name: 'Modifier' }).click()
    await expect(page.getByPlaceholder('Titre du média')).toHaveValue(title, { timeout: 10_000 })
    await page.getByRole('button', { name: 'Annuler' }).click()

    await page.getByRole('button', { name: 'Fermer', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Détails' })).toHaveCount(0)

    expect(actions).toHaveLength(0)
    expect(dialogs).toHaveLength(0)
  })

  test('clic sur « Affiche » ouvre le choix d\'affiche', async ({ page }) => {
    const actions = await blockActions(page)
    const expected = await readFilms(page)
    test.skip(expected.total === 0, 'Aucun film dans le catalogue')

    await openList(page)
    const row = films(page).getByRole('row').nth(1)
    await expect(row).toBeVisible({ timeout: 15_000 })
    await row.getByRole('button', { name: 'Affiche', exact: true }).click()

    await expect(page.getByRole('heading', { name: 'Affiche actuelle' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Rechercher sur TMDB' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 4, name: expected.results.movies[0].title, exact: true })).toBeVisible()
    expect(actions).toHaveLength(0)
  })

  test('« Supprimer » demande confirmation dans la page et n\'envoie rien sans accord', async ({ page }) => {
    const actions = await blockActions(page)
    // The real preview looks for the files on the NAS: refused on a test server
    // (ADMIN-NAS-SEUL, nas-only.spec.ts), it is answered here
    await page.route((url) => url.pathname === '/api/admin/delete-media', (route) => (
      route.request().method() === 'GET'
        ? route.fulfill({ json: { success: true, preview: { favorites: 0, playbackPositions: 0, hasTranscoded: true, hasSourceFiles: false, sourceFilesCount: 0 } } })
        : route.fallback()
    ))
    const dialogs = forbidDialogs(page)
    const expected = await readFilms(page)
    test.skip(expected.total === 0, 'Aucun film dans le catalogue')
    const { id, title } = expected.results.movies[0]

    await openList(page)
    const row = films(page).getByRole('row').nth(1)
    await expect(row.getByRole('rowheader')).toHaveText(title, { timeout: 15_000 })
    await row.getByRole('button', { name: 'Supprimer', exact: true }).click()

    const question = films(page).getByRole('group', { name: `Confirmer la suppression de ${title}` })
    await expect(question).toContainText(`Supprimer « ${title} » ?`)
    // The preview says what would go
    await expect(question.getByText(/^LEON retire le film/)).toBeVisible({ timeout: 15_000 })
    await expect(question.getByRole('button', { name: 'Annuler' })).toBeFocused()

    await question.getByRole('button', { name: 'Annuler' }).click()
    await expect(question).toBeHidden()
    await expect(row.getByRole('rowheader')).toHaveText(title)
    expect(actions).toHaveLength(0)

    // With the agreement, one DELETE leaves for the existing route (answered here, never by the server)
    await row.getByRole('button', { name: 'Supprimer', exact: true }).click()
    await expect(question.getByText(/^LEON retire le film/)).toBeVisible({ timeout: 15_000 })
    await question.getByRole('button', { name: 'Supprimer', exact: true }).click()
    await expect(question).toBeHidden()

    expect(actions).toHaveLength(1)
    const sent = new URL(actions[0].url())
    expect(actions[0].method()).toBe('DELETE')
    expect(sent.pathname).toBe('/api/admin/delete-media')
    expect(Object.fromEntries(sent.searchParams)).toEqual({ id, type: 'movie' })
    // The line leaves the list and the total follows
    await expect(films(page).getByRole('rowheader', { name: title, exact: true })).toHaveCount(
      expected.results.movies.filter((movie) => movie.title === title).length - 1
    )
    const footer = await films(page).getByText(FILMS_SHOWN).innerText()
    expect(count((footer.match(FILMS_SHOWN) ?? [])[2])).toBe(expected.total - 1)
    expect(dialogs).toHaveLength(0)
  })

  test('« Rechercher les fichiers oubliés » et « Ajouter » passent par leurs routes', async ({ page }) => {
    const actions = await blockActions(page)
    const dialogs = forbidDialogs(page)
    // The upload way (TÉLÉVERSEMENT-2, its own spec uploads.spec.ts) reads the
    // uploads in progress and the series folders: answered here, never sent
    const uploadRequests: string[] = []
    await page.route((url) => url.pathname.startsWith('/api/admin/uploads'), (route) => {
      const request = route.request()
      uploadRequests.push(`${request.method()} ${new URL(request.url()).pathname}`)
      if (new URL(request.url()).pathname.endsWith('/destinations')) return route.fulfill({ json: { series: [] } })
      return route.fulfill({ json: { uploads: [], chunkSize: 26214400 } })
    })
    await openList(page)
    await expect(films(page)).toBeVisible({ timeout: 15_000 })

    await main(page).getByRole('button', { name: 'Rechercher les fichiers oubliés' }).click()
    await expect(main(page).getByText(
      'Recherche terminée : 0 film ajouté, 0 épisode ajouté, 0 affiche trouvée, 0 fichier mis en conversion.'
    )).toBeVisible({ timeout: 15_000 })
    expect(actions.map((request) => `${request.method()} ${new URL(request.url()).pathname}`))
      .toEqual(['POST /api/admin/catch-up'])

    const add = main(page).getByRole('button', { name: 'Ajouter', exact: true })
    await add.click()
    await expect(add).toHaveAttribute('aria-expanded', 'true')
    const panel = main(page).getByRole('region', { name: 'Ajouter' })
    await panel.getByRole('button', { name: 'Rattacher un fichier déjà sur le NAS' }).click()
    await expect(panel.getByPlaceholder('/leon/media/films/MonFilm.mkv')).toBeVisible()
    // Opening the form only lists the files not imported yet
    await expect.poll(() => actions.length).toBe(2)
    expect(new URL(actions[1].url()).pathname).toBe('/api/import')
    expect(actions[1].postDataJSON()).toEqual({ mode: 'list-unimported' })

    await panel.getByRole('button', { name: 'Fermer', exact: true }).click()
    await expect(panel).toBeHidden()
    expect(actions).toHaveLength(2)
    expect(uploadRequests.every((request) => request.startsWith('GET '))).toBe(true)
    expect(dialogs).toHaveLength(0)
  })

  test.describe('a 390 px de large', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('la liste tient sans déborder et ses boutons font au moins 44 px', async ({ page }) => {
      const actions = await blockActions(page)
      const expected = await readFilms(page)
      test.skip(expected.total === 0, 'Aucun film dans le catalogue')

      await openList(page)
      await expect(films(page).getByRole('rowheader').first()).toBeVisible({ timeout: 15_000 })
      await films(page).getByRole('row').nth(1).getByRole('button', { name: 'Supprimer', exact: true }).click()
      await expect(films(page).getByRole('group', { name: /^Confirmer la suppression/ })).toBeVisible()

      const overflow = await main(page).evaluate((element) => element.scrollWidth - element.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)

      // The year and the state sit under the title, not beside it
      const first = films(page).getByRole('row').nth(1)
      const titleBox = await first.getByRole('rowheader').boundingBox()
      const stateBox = await first.getByRole('cell').nth(1).boundingBox()
      expect(stateBox!.y).toBeGreaterThanOrEqual(titleBox!.y + titleBox!.height - 1)

      const controls = main(page).locator('button, input[type="search"]')
      const total = Math.min(await controls.count(), 24)
      expect(total).toBeGreaterThan(8)
      for (let index = 0; index < total; index++) {
        const box = await controls.nth(index).boundingBox()
        expect(box).not.toBeNull()
        expect(box!.height).toBeGreaterThanOrEqual(44)
        expect(box!.x).toBeGreaterThanOrEqual(0)
        expect(box!.x + box!.width).toBeLessThanOrEqual(390)
      }
      expect(actions).toHaveLength(0)
    })
  })
})
