/**
 * Tests E2E : pages restantes de FRONT (FRONT-6)
 *
 * - page introuvable : grand mot en Archivo Expanded, jamais coupé, pilule
 *   « Retour aux films »
 * - Ma liste : cartes d'affiche des rangées (PosterCard) en grille, pleine et
 *   vide. The lists are answered by the test (page.route): nothing is read
 *   from, nor written to, the test account
 * - Films : plus de bouton ↻
 * - 360 px : aucun débordement
 */

import { test, expect, type Page } from '@playwright/test'

const FAVORITES = [
  { id: 'e2e-front6-a', title: 'Un film de test', poster_url: null, year: 2020, formatted_runtime: '1h 40min', rating: 7.2 },
  { id: 'e2e-front6-b', title: 'Un deuxième film de test', poster_url: null, year: 2021, formatted_runtime: '2h 05min', rating: 6.4 },
  { id: 'e2e-front6-c', title: 'Un troisième film', poster_url: null, year: 2019, formatted_runtime: null, rating: null },
]

const IN_PROGRESS = [
  {
    id: 'e2e-front6-d',
    title: 'Un film commencé',
    poster_url: null,
    year: 2018,
    content_type: 'movie',
    position: 1200,
    saved_duration: 3000,
    progress_percent: 40,
    playback_updated_at: '2026-12-09T10:00:00Z',
  },
]

/**
 * Answers the two lists of Ma liste. The removal (DELETE) is answered too and
 * counted: it never reaches the server.
 */
async function answerMyList(
  page: Page,
  favorites: object[],
  inProgress: object[],
): Promise<{ deletes: string[] }> {
  const deletes: string[] = []
  await page.route(
    (url) => url.pathname === '/api/favorites',
    async (route) => {
      if (route.request().method() === 'DELETE') {
        deletes.push(new URL(route.request().url()).searchParams.get('mediaId') ?? '')
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' })
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ favorites }) })
    },
  )
  await page.route(
    (url) => url.pathname === '/api/media/in-progress',
    (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, media: inProgress }),
    }),
  )
  return { deletes }
}

/** Overflow of the page sideways, in px (0 or less: none) */
function sidewaysOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test.describe('Page introuvable', () => {
  test('grand mot, phrase sobre et pilule « Retour aux films »', async ({ page }) => {
    const response = await page.goto('/une-page-qui-nexiste-pas')
    expect(response?.status()).toBe(404)

    const word = page.getByRole('heading', { level: 1, name: 'Introuvable' })
    await expect(word).toBeVisible()
    await expect(word).toHaveCSS('text-transform', 'uppercase')
    await expect(word).toHaveCSS('font-weight', '900')
    await expect(word).toHaveCSS('white-space', 'nowrap')
    expect(await word.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/archivo/i)
    await expect(page.getByText('Cette page n’existe pas, ou plus.')).toBeVisible()

    const back = page.getByRole('link', { name: 'Retour aux films' })
    await expect(back).toHaveAttribute('href', '/films')
    await expect(back).toHaveClass(/pillLight/)
    await back.click()
    await page.waitForURL('**/films')
  })

  test('à 360 px, le mot tient entier sur la ligne', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    await page.goto('/une-page-qui-nexiste-pas')
    const word = page.getByRole('heading', { level: 1, name: 'Introuvable' })
    await expect(word).toBeVisible()
    // Wait for Archivo: the word is sized for it
    await page.evaluate(() => document.fonts.ready)

    // The word's text is no wider than its box, its box stays on the screen
    const fit = await word.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }))
    expect(fit.scroll).toBeLessThanOrEqual(fit.client)
    const wordBox = (await word.boundingBox())!
    expect(wordBox.x).toBeGreaterThanOrEqual(0)
    expect(wordBox.x + wordBox.width).toBeLessThanOrEqual(360)
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0)
  })
})

test.describe('Ma liste', () => {
  test('pleine : les cartes d’affiche en grille, le titre de page, retirer un film', async ({ page }) => {
    const calls = await answerMyList(page, FAVORITES, IN_PROGRESS)
    await page.goto('/ma-liste')

    await expect(page.getByRole('heading', { level: 1, name: 'Ma liste' })).toHaveCSS('font-size', '32px')
    const cards = page.locator('main li [role="button"][aria-label^="Lire "]')
    await expect(cards).toHaveCount(3, { timeout: 15_000 })
    await expect(page.getByRole('button', { name: 'Lire Un film de test' })).toBeVisible()

    // The chosen list is the light pill, the other one outlined
    const favoritesTab = page.getByRole('button', { name: /^Favoris/ })
    await expect(favoritesTab).toHaveAttribute('aria-pressed', 'true')
    await expect(favoritesTab).toHaveCSS('background-color', 'rgb(247, 248, 248)')
    await expect(page.getByRole('button', { name: /^En cours/ })).toHaveCSS('background-color', 'rgba(8, 9, 10, 0.4)')

    // Several cards on one line: a grid, not a column
    const first = (await cards.nth(0).boundingBox())!
    const second = (await cards.nth(1).boundingBox())!
    expect(Math.abs(first.y - second.y)).toBeLessThan(1)
    expect(second.x).toBeGreaterThan(first.x + first.width)

    // The cards start on the page margin of Films and Séries (64px)
    expect(Math.round(first.x)).toBe(64)

    // Removing a film: the card goes, the request is answered by the test
    await page.getByRole('button', { name: 'Retirer Un troisième film de la liste' }).click()
    await expect(cards).toHaveCount(2)
    expect(calls.deletes).toEqual(['e2e-front6-c'])

    // « En cours »: the film and its progress bar
    await page.getByRole('button', { name: /^En cours/ }).click()
    await expect(page.getByRole('button', { name: /^En cours/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(cards).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Lire Un film commencé' })).toBeVisible()
    const fill = page.locator('main li [class*="progressFill"]')
    await expect(fill).toHaveAttribute('style', /width: 40%/)
  })

  test('vide : une phrase sobre et une pilule vers Films', async ({ page }) => {
    await answerMyList(page, [], [])
    await page.goto('/ma-liste')

    await expect(page.getByText('Aucun film ni aucune série dans votre liste.', { exact: false })).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('main li')).toHaveCount(0)
    const pill = page.getByRole('link', { name: 'Voir les films' })
    await expect(pill).toHaveAttribute('href', '/films')
    await expect(pill).toHaveClass(/pillLight/)

    await page.getByRole('button', { name: /^En cours/ }).click()
    await expect(page.getByText('Aucun film en cours.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Voir les films' })).toBeVisible()
  })

  test('à 360 px : deux colonnes, aucun débordement', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    await answerMyList(page, FAVORITES, IN_PROGRESS)
    await page.goto('/ma-liste')

    const cards = page.locator('main li [role="button"][aria-label^="Lire "]')
    await expect(cards).toHaveCount(3, { timeout: 15_000 })
    const first = (await cards.nth(0).boundingBox())!
    const second = (await cards.nth(1).boundingBox())!
    const third = (await cards.nth(2).boundingBox())!
    expect(Math.abs(first.y - second.y)).toBeLessThan(1)
    expect(third.y).toBeGreaterThan(first.y)
    expect(first.x).toBeGreaterThanOrEqual(16)
    expect(second.x + second.width).toBeLessThanOrEqual(344 + 1)
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0)
  })
})

test.describe('Films', () => {
  test('plus de bouton ↻ en bas à droite', async ({ page }) => {
    await page.goto('/films')
    await expect(page.getByRole('heading', { name: 'À découvrir' })).toBeVisible({ timeout: 20_000 })

    await expect(page.getByRole('button', { name: '↻' })).toHaveCount(0)
    await expect(page.locator('[title="Recharger et mélanger les films"]')).toHaveCount(0)
    await expect(page.locator('[class*="refreshButton"]')).toHaveCount(0)
  })
})
