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
    // Ouvrir la recherche
    await page.getByRole('button', { name: 'Rechercher' }).click()

    // L'input apparait avec le placeholder specifique
    const searchInput = page.locator('input[placeholder="Titres, personnes, genres..."]')
    await searchInput.waitFor({ state: 'visible', timeout: 5_000 })
    await searchInput.fill('matrix')

    // Attendre le debounce (300ms) et les resultats
    await page.waitForTimeout(500)

    // Des resultats doivent apparaitre ou un message "aucun resultat"
    const hasResults = await page.locator('[class*="result" i], [class*="suggestion" i], [class*="search" i] [class*="grid" i]').first().isVisible().catch(() => false)
    const hasNoResults = await page.getByText(/aucun/i).isVisible().catch(() => false)

    expect(hasResults || hasNoResults).toBe(true)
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
