/**
 * Tests E2E : Recherche dans le catalogue
 * Le search utilise un bouton "Rechercher" qui ouvre un input
 * Input: type="text" placeholder="Titres, personnes, genres..."
 */

import { test, expect } from '@playwright/test'

test.describe('Recherche', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/films')
    await page.waitForLoadState('networkidle')
  })

  test('le champ de recherche est accessible', async ({ page }) => {
    // Le bouton de recherche a le label "Rechercher"
    const searchButton = page.getByRole('button', { name: 'Rechercher' })
    await expect(searchButton).toBeVisible({ timeout: 10_000 })
  })

  test('la recherche filtre les resultats', async ({ page }) => {
    // Search for a title read from the catalog itself, so the movie has to come back
    const response = await page.request.get('/api/media/grouped?type=movie')
    expect(response.ok()).toBe(true)
    const body = (await response.json()) as { media: Array<{ title: string | null }> }
    const title = body.media.map(m => m.title?.trim() ?? '').find(t => t.length >= 2)
    test.skip(!title, 'Aucun film dans le catalogue')
    if (!title) return

    await page.getByRole('button', { name: 'Rechercher' }).click()
    const searchInput = page.locator('input[placeholder="Titres, personnes, genres..."]')
    await searchInput.waitFor({ state: 'visible', timeout: 5_000 })
    await searchInput.fill(title)

    // The results grid replaces the rows and lists the movie (debounce of 300 ms, then filtering)
    const results = page.locator('section').filter({
      has: page.getByRole('heading', { name: /^Résultats pour/ }),
    })
    await expect(results.getByRole('heading', { name: /^Résultats pour/ })).toContainText(title, { timeout: 10_000 })
    await expect(
      results.getByRole('button', { name: `Lire ${title}`, exact: true }).first(),
    ).toBeVisible({ timeout: 10_000 })
  })

  test('la recherche trouve un film par le nom d’un comedien', async ({ page }) => {
    // Pick an actor from the catalog itself, as far down the 10 names search reads as
    // possible: the 9th and 10th travel as names only since IMAGES-1
    const response = await page.request.get('/api/media/grouped?type=movie')
    expect(response.ok()).toBe(true)
    const body = (await response.json()) as {
      media: Array<{ title: string; tmdb_id: number | null; movie_cast: Array<{ name: string }> | null }>
    }
    const movie = body.media
      .filter(m => m.tmdb_id && Array.isArray(m.movie_cast) && m.movie_cast.length > 0)
      .sort((a, b) => (b.movie_cast?.length ?? 0) - (a.movie_cast?.length ?? 0))[0]
    test.skip(!movie, 'Aucun film avec une distribution dans le catalogue')
    const actor = movie.movie_cast![movie.movie_cast!.length - 1].name

    await page.getByRole('button', { name: 'Rechercher' }).click()
    const searchInput = page.locator('input[placeholder="Titres, personnes, genres..."]')
    await searchInput.waitFor({ state: 'visible', timeout: 5_000 })
    await searchInput.fill(actor)

    // The results grid lists the movie (debounce of 300 ms, then filtering)
    await expect(
      page.getByRole('button', { name: `Lire ${movie.title}`, exact: true }).first(),
    ).toBeVisible({ timeout: 10_000 })
  })

  test('recherche vide ne crashe pas', async ({ page }) => {
    await page.getByRole('button', { name: 'Rechercher' }).click()

    const searchInput = page.locator('input[placeholder="Titres, personnes, genres..."]')
    await searchInput.waitFor({ state: 'visible', timeout: 5_000 })
    await searchInput.fill('')
    await searchInput.press('Enter')

    // La page ne doit pas crasher
    await expect(page.locator('body')).toBeVisible()
  })
})
