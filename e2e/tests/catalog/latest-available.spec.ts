/**
 * Tests E2E : « Derniers ajouts » selon l'heure où un titre devient regardable
 * (DISPONIBLE-1).
 *
 * Les réponses du catalogue sont réécrites à partir du vrai catalogue (rien
 * n'est écrit dans la base) : tous les titres sont vieillis, puis trois
 * titres reçoivent des dates simulées. Un film déposé le premier mais converti
 * le dernier doit venir en tête, devant un film déposé après lui mais converti
 * avant ; un film dont l'heure n'est pas encore connue se range à son arrivée.
 * Même chose pour « Récemment ajoutées » des Séries, d'après le dernier
 * épisode devenu disponible.
 */

import { test, expect, type Page, type Route } from '@playwright/test'

interface Titled {
  id: string
  title: string
  tmdb_id?: number | null
  created_at?: string | null
  available_at?: string | null
  latest_available_at?: string | null
}

/** Dates far in the future: nothing of the real catalogue comes before them. */
const SIMULATED = [
  // Dropped first, converted last: first in the row
  { title: 'Déposé tôt, converti tard', created_at: '2999-01-01T08:00:00+00:00', available_at: '2999-01-03T08:00:00+00:00' },
  // Dropped last, converted soon after
  { title: 'Déposé tard, converti tôt', created_at: '2999-01-02T20:00:00+00:00', available_at: '2999-01-02T21:00:00+00:00' },
  // Time not known yet: by its arrival
  { title: 'Heure pas encore connue', created_at: '2999-01-02T12:00:00+00:00', available_at: null },
]
const EXPECTED_ORDER = SIMULATED.map((entry) => `Lire ${entry.title}`)
const OLD = '2001-01-01T00:00:00+00:00'

/** The catalogue answers carry ETags: a conditional request would get a 304 without a body. */
function fetchWithBody(route: Route) {
  const headers = { ...route.request().headers() }
  delete headers['if-none-match']
  delete headers['if-modified-since']
  return route.fetch({ headers })
}

const rowTitle = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true })
const rowCards = (page: Page, name: string) =>
  page.locator('section').filter({ has: rowTitle(page, name) }).getByRole('button', { name: /^Lire / })

/** Accessible names of the first cards of a row. */
async function firstCards(page: Page, row: string, count: number): Promise<string[]> {
  const names = await rowCards(page, row).evaluateAll((cards) => cards.map((card) => card.getAttribute('aria-label') ?? ''))
  return names.slice(0, count)
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('/films : « Derniers ajouts » met en premier le dernier film devenu regardable', async ({ page }) => {
  await page.route('**/api/media/grouped?type=movie*', async (route) => {
    const response = await fetchWithBody(route)
    const body = (await response.json()) as { media: Titled[] }
    for (const movie of body.media) {
      movie.created_at = OLD
      movie.available_at = OLD
    }
    // Three films identified on TMDB (the Films page only shows those)
    const chosen = body.media.filter((movie) => movie.tmdb_id).slice(0, SIMULATED.length)
    expect(chosen, 'three identified films in the catalogue').toHaveLength(SIMULATED.length)
    chosen.forEach((movie, index) => Object.assign(movie, SIMULATED[index]))
    // Served in the order of arrival, as the former answer was: the page must reorder
    body.media.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    await route.fulfill({ response, json: body })
  })

  await page.goto('/films')
  await expect(rowCards(page, 'Derniers ajouts').first()).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => firstCards(page, 'Derniers ajouts', 3)).toEqual(EXPECTED_ORDER)
})

test('/series : « Récemment ajoutées » suit le dernier épisode devenu disponible', async ({ page }) => {
  await page.route('**/api/series/list*', async (route) => {
    const response = await fetchWithBody(route)
    const body = (await response.json()) as { series: Titled[] }
    for (const serie of body.series) {
      serie.created_at = OLD
      serie.latest_available_at = OLD
    }
    const chosen = body.series.filter((serie) => serie.title).slice(0, SIMULATED.length)
    expect(chosen, 'three series in the catalogue').toHaveLength(SIMULATED.length)
    chosen.forEach((serie, index) => {
      const { title, created_at, available_at } = SIMULATED[index]
      Object.assign(serie, { title, created_at, latest_available_at: available_at })
    })
    await route.fulfill({ response, json: body })
  })

  await page.goto('/series')
  await expect(rowCards(page, 'Récemment ajoutées').first()).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => firstCards(page, 'Récemment ajoutées', 3)).toEqual(EXPECTED_ORDER)
})
