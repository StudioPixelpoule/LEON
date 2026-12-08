/**
 * E2E: the end of the Médiathèque sub-tabs (ADMIN-4C), with the e2e-admin
 * account: the entry opens its screen directly, the former addresses lead
 * to it, the dashboard link to the requests still works, « Sans affiche »
 * narrows the real list, a real series shows its « Générique » section, and
 * the « Rarement utile » line asks before removing anything.
 *
 * Nothing is ever written: every POST, PATCH or DELETE sent to the routes of
 * the screen is answered here, recorded and never reaches the server. The
 * clean-up route is answered here for every method, its simulation included.
 */

import { test, expect, type Page, type Request } from '@playwright/test'
import path from 'path'

const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')
const ADDRESS = '/admin?vue=mediatheque'
const LIST_ROUTE = '/api/admin/library-search'
const CLEANUP_ROUTE = '/api/admin/cleanup-missing'

/** Routes whose writes are answered here */
const WRITE_PATHS = [
  '/api/admin/credits-settings',
  '/api/admin/update-media-info',
  '/api/admin/delete-media',
  '/api/scan',
  '/api/scan-series',
  '/api/import',
  '/api/media-requests',
]

const FORMER_TABS = ['bibliotheque', 'affiches', 'generiques', 'demandes', 'scanner']

interface ListBody {
  total: number
  missingPosters: number | null
  results: {
    movies: Array<{ id: string; title: string; poster_url: string | null; tmdb_id: number | null }>
    series: Array<{ id: string; title: string; poster_url: string | null; tmdb_id: number | null }>
  }
}

/**
 * Answers every write to the screen's routes and records it; the clean-up
 * route is answered for every method (its GET runs a simulation over the
 * disk, answered here with `cleanupPreview`).
 */
async function guardWrites(page: Page, cleanupPreview: unknown = null): Promise<Request[]> {
  const writes: Request[] = []
  await page.route((url) => url.pathname === CLEANUP_ROUTE, async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: cleanupPreview ?? { success: false } })
    writes.push(request)
    return route.fulfill({ json: { success: true, result: { checked: 522, missing: 2, deleted: 2, errors: 0 } } })
  })
  await page.route((url) => WRITE_PATHS.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)), async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fallback()
    writes.push(request)
    const pathname = new URL(request.url()).pathname
    if (pathname === '/api/admin/credits-settings' && request.method() === 'POST') {
      return route.fulfill({ json: { success: true, setting: { id: 'e2e', ...request.postDataJSON() } } })
    }
    if (pathname === '/api/import') return route.fulfill({ json: { files: [] } })
    return route.fulfill({ json: { success: true } })
  })
  return writes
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

async function open(page: Page, address = ADDRESS) {
  await page.goto(address)
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur (.env)')
  }
}

function main(page: Page) {
  return page.getByRole('main')
}

async function readList(page: Page, type: 'movie' | 'series', extra: Record<string, string> = {}): Promise<ListBody> {
  const params = new URLSearchParams({ view: 'list', type, offset: '0', limit: '50', ...extra })
  const response = await page.request.get(`${LIST_ROUTE}?${params.toString()}`)
  expect(response.ok()).toBe(true)
  return (await response.json()) as ListBody
}

function count(text: string): number {
  return Number(text.replace(/\s/g, ''))
}

test.describe('Mediatheque sans sous-onglets (ADMIN-4C)', () => {
  test.use({ storageState: ADMIN_STATE })

  test('l\'entree Mediatheque ouvre directement l\'ecran, sans sous-onglets', async ({ page }) => {
    const writes = await guardWrites(page)
    await open(page, '/admin')
    await page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Médiathèque', exact: true }).click()

    await expect(page).toHaveURL(/\/admin\?vue=mediatheque$/)
    await expect(main(page).getByRole('region', { name: 'Liste des films' })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('navigation', { name: 'Sections de Médiathèque' })).toHaveCount(0)
    // One title, for screen readers: the screen opens on its title-sentence
    await expect(main(page).getByRole('heading', { level: 1, name: 'Médiathèque', exact: true })).toHaveCount(1)
    await expect(main(page).getByText('Médiathèque.', { exact: true })).toBeVisible()
    await expect(main(page).getByText("Le générique d'une série se règle sur sa fiche.", { exact: true })).toBeVisible()
    expect(writes).toHaveLength(0)
  })

  for (const slug of FORMER_TABS) {
    test(`l'ancienne adresse onglet=${slug} mene a l'ecran`, async ({ page }) => {
      const writes = await guardWrites(page)
      await open(page, `${ADDRESS}&onglet=${slug}`)

      const expected = slug === 'demandes' ? /\/admin\?vue=mediatheque#demandes$/ : /\/admin\?vue=mediatheque$/
      await expect(page).toHaveURL(expected, { timeout: 15_000 })
      await expect(main(page).getByRole('region', { name: 'Liste des films' })).toBeVisible({ timeout: 15_000 })
      await expect(page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Médiathèque', exact: true }))
        .toHaveAttribute('aria-current', 'page')
      if (slug === 'demandes') {
        // The former Demandes sub-tab lands on the requests section
        await expect(main(page).getByRole('region', { name: 'Demandes', exact: true }).getByRole('heading', { name: 'Demandes', exact: true }))
          .toBeFocused({ timeout: 15_000 })
      }
      expect(writes).toHaveLength(0)
    })
  }

  test('le lien du tableau de bord vers les demandes marche, y compris dans son ancienne forme', async ({ page }) => {
    const writes = await guardWrites(page)
    await page.route('**/api/admin/overview', (route) => route.fulfill({
      json: {
        generatedAt: new Date().toISOString(),
        catalog: { films: 522, series: 42, episodes: 2181, pendingConversion: 0 },
        volume: null,
        watching: { activeViewers: 0, accounts: 5 },
        transcode: { active: 0, pending: 0, failed: 0, queueSize: 0, current: null },
        followUps: [{ kind: 'pending-requests', tone: 'signal', count: 2 }],
        attentionCount: 1,
        build: { version: 'a1b2c3d4e5f6', startedAt: new Date().toISOString() },
      },
    }))
    await open(page, '/admin')
    await main(page).getByRole('region', { name: 'À suivre', exact: true })
      .getByRole('listitem').filter({ hasText: '2 demandes de films en attente' })
      .getByRole('link', { name: 'Ouvrir la médiathèque' }).click()
    await expect(page).toHaveURL(/\/admin\?vue=mediatheque#demandes$/)
    const heading = main(page).getByRole('region', { name: 'Demandes', exact: true }).getByRole('heading', { name: 'Demandes', exact: true })
    await expect(heading).toBeFocused({ timeout: 15_000 })

    // The link as written before ADMIN-4C (a dashboard left open, a bookmark)
    await open(page, `${ADDRESS}&onglet=bibliotheque#demandes`)
    await expect(page).toHaveURL(/\/admin\?vue=mediatheque#demandes$/, { timeout: 15_000 })
    await expect(heading).toBeFocused({ timeout: 15_000 })
    expect(writes).toHaveLength(0)
  })

  test('« Sans affiche » restreint la liste aux films sans affiche', async ({ page }) => {
    const writes = await guardWrites(page)
    const all = await readList(page, 'movie')
    const missing = await readList(page, 'movie', { poster: 'missing' })
    expect(typeof all.missingPosters).toBe('number')
    // The count does not depend on the filter, and is the total of the filtered list
    expect(missing.missingPosters).toBe(all.missingPosters)
    expect(missing.total).toBe(all.missingPosters)
    // Same rule as the former Affiches screen
    for (const movie of missing.results.movies) {
      expect(!movie.poster_url || movie.poster_url.includes('placeholder') || !movie.tmdb_id).toBe(true)
    }

    await open(page)
    const films = main(page).getByRole('region', { name: 'Liste des films' })
    await expect(films.getByText(/^\d+ films? affichés? sur/)).toBeVisible({ timeout: 15_000 })
    const pill = main(page).getByRole('button', { name: /^Sans affiche \([\d\s]+\)$/ })
    await expect(pill).toHaveAttribute('aria-pressed', 'false')
    expect(count((await pill.innerText()).replace(/\D/g, ''))).toBe(all.missingPosters)

    await pill.click()
    await expect(pill).toHaveAttribute('aria-pressed', 'true')
    const shown = Math.min(50, missing.total)
    if (missing.total === 0) {
      await expect(films.getByText('Tous les films ont une affiche.')).toBeVisible({ timeout: 15_000 })
    } else {
      await expect(films.getByRole('rowheader')).toHaveCount(shown, { timeout: 15_000 })
      await expect(films.getByRole('rowheader')).toHaveText(missing.results.movies.slice(0, shown).map((movie) => movie.title))
      await expect(films.getByText(/sans affiche\.$/)).toHaveText(new RegExp(`^${shown} films? affichés? sur [\\d\\s]+ sans affiche\\.$`))
    }

    // Pressed again, the whole list comes back
    await pill.click()
    await expect(pill).toHaveAttribute('aria-pressed', 'false')
    await expect(films.getByRole('rowheader')).toHaveCount(Math.min(50, all.total), { timeout: 15_000 })
    await expect(films.getByRole('rowheader').first()).toHaveText(all.results.movies[0].title)

    if (missing.total > 0) {
      // The « Affiche » of a filtered line opens the poster window, as in the former screen
      await pill.click()
      await expect(films.getByRole('rowheader')).toHaveCount(shown, { timeout: 15_000 })
      await films.getByRole('row').nth(1).getByRole('button', { name: 'Affiche', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Rechercher sur TMDB' })).toBeVisible()
      await expect(page.getByRole('heading', { level: 4, name: missing.results.movies[0].title, exact: true })).toBeVisible()
    }
    expect(writes).toHaveLength(0)
  })

  test('la fiche d\'une vraie serie montre sa section Generique', async ({ page }) => {
    const writes = await guardWrites(page)
    const dialogs = forbidDialogs(page)
    const list = await readList(page, 'series')
    test.skip(list.results.series.length === 0, 'Aucune série dans le catalogue')
    const serie = list.results.series[0]

    // Seasons the series route gives (ready or awaiting their conversion)
    const detail = await page.request.get(`/api/series/${serie.id}`)
    const body = (await detail.json()) as { serie?: { seasons?: Array<{ season: number }>; pendingSeasons?: Array<{ season: number }> }; pendingSeasons?: Array<{ season: number }> }
    const seasons = new Set([...(body.serie?.seasons ?? []), ...(body.serie?.pendingSeasons ?? []), ...(body.pendingSeasons ?? [])].map((entry) => entry.season))
    const settings = (await (await page.request.get(`/api/admin/credits-settings?show_name=${encodeURIComponent(serie.title)}`)).json()) as {
      settings: Array<{ season_number: number | null }>
    }
    for (const entry of settings.settings) if (entry.season_number !== null) seasons.add(entry.season_number)

    await open(page)
    await main(page).getByRole('button', { name: 'Séries', exact: true }).click()
    const region = main(page).getByRole('region', { name: 'Liste des séries' })
    const row = region.getByRole('row').filter({ has: page.getByRole('rowheader', { name: serie.title, exact: true }) }).first()
    await row.getByRole('button', { name: 'Fiche', exact: true }).click()

    const credits = page.getByRole('region', { name: 'Générique', exact: true })
    await expect(credits).toBeVisible({ timeout: 15_000 })
    const lines = credits.getByRole('listitem')
    await expect(lines).toHaveCount(1 + seasons.size, { timeout: 15_000 })
    await expect(lines.first()).toContainText('Toute la série')
    await expect(lines.first()).toContainText(/\d+:\d{2}/)

    // Setting the duration of the whole series: one POST, answered here
    const whole = lines.first()
    await whole.getByRole('button', { name: /^(Régler|Modifier)$/ }).click()
    const field = credits.getByRole('textbox', { name: 'Durée du générique pour toute la série' })
    await expect(field).toBeFocused()
    await field.fill('1:37')
    await credits.getByRole('button', { name: 'Enregistrer', exact: true }).click()
    await expect(whole).toContainText('1:37')
    expect(writes).toHaveLength(1)
    expect(writes[0].method()).toBe('POST')
    expect(new URL(writes[0].url()).pathname).toBe('/api/admin/credits-settings')
    expect(writes[0].postDataJSON()).toEqual({ show_name: serie.title, season_number: null, credits_duration: 97, timing_source: 'manual' })

    // Removing it asks inside the window first; the DELETE is answered here
    await whole.getByRole('button', { name: 'Retirer', exact: true }).click()
    const question = credits.getByRole('group', { name: 'Confirmer le retrait : Toute la série' })
    await expect(question).toContainText('Retirer la durée de toute la série ?')
    await expect(question.getByRole('button', { name: 'Annuler' })).toBeFocused()
    await question.getByRole('button', { name: 'Retirer', exact: true }).click()
    await expect(question).toBeHidden()
    expect(writes).toHaveLength(2)
    expect(writes[1].method()).toBe('DELETE')
    expect(Object.fromEntries(new URL(writes[1].url()).searchParams)).toEqual({ show_name: serie.title })
    expect(dialogs).toHaveLength(0)
  })

  test('« Rarement utile » demande confirmation avant de retirer les films disparus', async ({ page }) => {
    const writes = await guardWrites(page, {
      success: true,
      dryRun: true,
      result: {
        checked: 522,
        missing: 2,
        deleted: 0,
        errors: 0,
        details: [
          { id: '00000000-0000-4000-8000-00000000e2ea', title: 'Film e2e A' },
          { id: '00000000-0000-4000-8000-00000000e2eb', title: 'Film e2e B' },
        ],
      },
    })
    const dialogs = forbidDialogs(page)
    await open(page)
    await expect(main(page).getByRole('region', { name: 'Liste des films' })).toBeVisible({ timeout: 15_000 })

    const rarely = main(page).getByRole('region', { name: 'Rarement utile', exact: true })
    const trigger = rarely.getByRole('button', { name: 'Retirer les films disparus', exact: true })
    await trigger.click()
    const question = rarely.getByRole('group', { name: 'Confirmer le retrait des films disparus' })
    await expect(question).toContainText("Retirer de LEON les 2 films dont le fichier n'existe plus sur le NAS ?")
    await expect(question).toContainText('« Film e2e A » et « Film e2e B »')
    await expect(question.getByRole('button', { name: 'Annuler' })).toBeFocused()

    await question.getByRole('button', { name: 'Annuler' }).click()
    await expect(question).toBeHidden()
    await expect(trigger).toBeFocused()
    expect(writes).toHaveLength(0)

    // With the agreement, one POST leaves for the existing route (answered here)
    await trigger.click()
    await question.getByRole('button', { name: 'Retirer 2 films', exact: true }).click()
    await expect(rarely.getByText('Nettoyage terminé : 2 films retirés.')).toBeVisible()
    expect(writes).toHaveLength(1)
    expect(writes[0].method()).toBe('POST')
    expect(new URL(writes[0].url()).pathname).toBe(CLEANUP_ROUTE)
    // Only the films of the preview, by their ids (ADMIN-6D)
    expect(writes[0].postDataJSON()).toEqual({
      ids: ['00000000-0000-4000-8000-00000000e2ea', '00000000-0000-4000-8000-00000000e2eb'],
    })
    expect(dialogs).toHaveLength(0)
  })

  test.describe('a 390 px de large', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('le filtre et la ligne « Rarement utile » tiennent sans deborder, cibles d\'au moins 44 px', async ({ page }) => {
      const writes = await guardWrites(page, { success: true, result: { checked: 10, missing: 0, details: [] } })
      await open(page)
      await expect(main(page).getByRole('region', { name: 'Liste des films' })).toBeVisible({ timeout: 15_000 })

      const pill = main(page).getByRole('button', { name: /^Sans affiche/ })
      const trigger = main(page).getByRole('region', { name: 'Rarement utile' }).getByRole('button', { name: 'Retirer les films disparus' })
      await trigger.click()
      await expect(main(page).getByText(/^Aucun film disparu/)).toBeVisible()

      for (const control of [pill, trigger, main(page).getByRole('button', { name: 'Fermer', exact: true })]) {
        const box = await control.boundingBox()
        expect(box).not.toBeNull()
        expect(box!.height).toBeGreaterThanOrEqual(44)
        expect(box!.x).toBeGreaterThanOrEqual(0)
        expect(box!.x + box!.width).toBeLessThanOrEqual(390)
      }
      const overflow = await main(page).evaluate((element) => element.scrollWidth - element.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      expect(writes).toHaveLength(0)
    })
  })
})
