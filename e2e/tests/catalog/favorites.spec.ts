/**
 * Tests E2E : Favoris (Ma Liste)
 * In a film sheet, the FavoriteButton is the « Ma liste » pill: aria-pressed
 * tells whether the film is in the list, aria-disabled while the list updates
 * (FRONT-4; it was a heart labelled « Ajouter aux / Retirer des favoris »).
 *
 * The test toggles a movie twice and checks the button label and the "Ma liste"
 * page after each toggle, so the test account ends as it started, whether the
 * movie was a favorite or not. It never uses TEST_MEDIA_ID, which the API
 * favorites test adds and removes.
 *
 * A series goes in « Ma liste » the same way, from its sheet: the test adds
 * it, finds its card in Ma liste, opens its sheet from there, removes it, and
 * puts the test account back as it found it.
 */

import { test, expect, type Page, type Response } from '@playwright/test'
import { aSeries } from '../../helpers/linked-sheet'

const RESERVED_MEDIA_ID = process.env.TEST_MEDIA_ID || ''

/** Ma liste (favorites tab, the default) shows the movie or not, once loaded */
async function expectInMyList(list: Page, title: string, present: boolean) {
  await list.goto('/ma-liste')
  await expect(list.getByRole('heading', { level: 1, name: 'Ma liste' })).toBeVisible({ timeout: 15_000 })
  const card = list.getByRole('heading', { level: 3, name: title, exact: true })
  if (present) {
    await expect(card.first()).toBeVisible({ timeout: 10_000 })
  } else {
    await expect(card).toHaveCount(0, { timeout: 10_000 })
  }
}

test.describe('Favoris', () => {
  test('ajouter et retirer un film des favoris', async ({ page }) => {
    // Title of the movie the API tests use, so its card is left aside
    const catalogue = await page.request.get('/api/media/grouped?type=movie')
    expect(catalogue.ok()).toBe(true)
    const body = (await catalogue.json()) as { media: Array<{ id: string; title: string }> }
    const reservedTitle = body.media.find(m => m.id === RESERVED_MEDIA_ID)?.title

    await page.goto('/films')
    const notReserved = reservedTitle ? `:not([aria-label=${JSON.stringify(`Lire ${reservedTitle}`)}])` : ''
    const card = page.locator(`[role="button"][aria-label^="Lire "]${notReserved}`).first()
    await expect(card).toBeVisible({ timeout: 15_000 })

    // The modal asks whether the movie is a favorite: that answer is the starting state
    const checked = page.waitForResponse(
      (r: Response) => r.url().includes('/api/favorites/check') && r.request().method() === 'GET',
    )
    await card.click()
    const modalTitle = page.locator('[class*="modal" i] h1').first()
    await expect(modalTitle).toBeVisible({ timeout: 10_000 })
    const title = ((await modalTitle.textContent()) ?? '').trim()
    expect(title.length).toBeGreaterThan(0)

    const checkResponse = await checked
    expect(checkResponse.ok()).toBe(true)
    const mediaId = new URL(checkResponse.url()).searchParams.get('mediaId')
    expect(mediaId).toBeTruthy()
    expect(mediaId).not.toBe(RESERVED_MEDIA_ID)
    const wasFavorite = ((await checkResponse.json()) as { isFavorite: boolean }).isFavorite

    const favoriteBtn = page.getByRole('dialog').getByRole('button', { name: 'Ma liste', exact: true })
    await expect(favoriteBtn).toHaveAttribute('aria-disabled', 'false', { timeout: 10_000 })
    await expect(favoriteBtn).toHaveAttribute('aria-pressed', String(wasFavorite))

    // Second page of the same session: the modal stays open on the first one
    const list = await page.context().newPage()
    try {
      // First toggle: add (or remove, if the movie already was a favorite)
      await favoriteBtn.click()
      await expect(favoriteBtn).toHaveAttribute('aria-pressed', String(!wasFavorite), { timeout: 10_000 })
      await expect(favoriteBtn).toHaveAttribute('aria-disabled', 'false')
      await expectInMyList(list, title, !wasFavorite)

      // Second toggle: back to the starting state
      await favoriteBtn.click()
      await expect(favoriteBtn).toHaveAttribute('aria-pressed', String(wasFavorite), { timeout: 10_000 })
      await expect(favoriteBtn).toHaveAttribute('aria-disabled', 'false')
      await expectInMyList(list, title, wasFavorite)
    } finally {
      await list.close()
      // If the test stopped half-way, put the favorite back as it was
      const now = await page.request.get(
        `/api/favorites/check?mediaId=${encodeURIComponent(mediaId!)}&mediaType=movie`,
      )
      const isFavorite = now.ok() && ((await now.json()) as { isFavorite: boolean }).isFavorite
      if (now.ok() && isFavorite !== wasFavorite) {
        if (wasFavorite) {
          await page.request.post('/api/favorites', { data: { mediaId, mediaType: 'movie' } })
        } else {
          await page.request.delete(`/api/favorites?mediaId=${encodeURIComponent(mediaId!)}&mediaType=movie`)
        }
      }
    }
  })

  test('ajouter une série depuis sa fiche, la voir dans Ma liste, la retirer', async ({ page }) => {
    const series = await aSeries(page.request)
    const checkUrl = `/api/favorites/check?mediaId=${encodeURIComponent(series.id)}&mediaType=series`
    const isInList = async (): Promise<boolean> => {
      const response = await page.request.get(checkUrl)
      expect(response.ok()).toBe(true)
      return ((await response.json()) as { isFavorite: boolean }).isFavorite
    }

    // Start from a series that is not in the list; put it back at the end if it was
    const wasFavorite = await isInList()
    if (wasFavorite) {
      const removed = await page.request.delete(`/api/favorites?mediaId=${encodeURIComponent(series.id)}&mediaType=series`)
      expect(removed.ok()).toBe(true)
    }

    try {
      // The series sheet: « Ma liste », not pressed, then pressed once clicked
      await page.goto(`/series?fiche=${encodeURIComponent(series.id)}`)
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByRole('heading', { level: 1 })).toHaveText(series.title, { timeout: 30_000 })
      const sheetButton = sheet.getByRole('button', { name: 'Ma liste', exact: true })
      await expect(sheetButton).toHaveAttribute('aria-disabled', 'false', { timeout: 10_000 })
      await expect(sheetButton).toHaveAttribute('aria-pressed', 'false')
      await sheetButton.click()
      await expect(sheetButton).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 })
      await expect(sheetButton).toHaveAttribute('aria-disabled', 'false')
      expect(await isInList()).toBe(true)

      // Ma liste, « Favoris »: the series card, which opens the series sheet
      await expectInMyList(page, series.title, true)
      await page.getByRole('button', { name: `Lire ${series.title}`, exact: true }).click()
      const listSheet = page.getByRole('dialog')
      await expect(listSheet.getByRole('heading', { level: 1 })).toHaveText(series.title, { timeout: 30_000 })
      // A series sheet: its episodes, not a film's « Lire »
      await expect(listSheet.getByRole('button', { name: /^(Commencer|Reprendre)/ })).toBeVisible({ timeout: 10_000 })

      // Removed from the sheet: once the sheet is closed, the card is gone
      const listButton = listSheet.getByRole('button', { name: 'Ma liste', exact: true })
      await expect(listButton).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 })
      await expect(listButton).toHaveAttribute('aria-disabled', 'false')
      await listButton.click()
      await expect(listButton).toHaveAttribute('aria-pressed', 'false', { timeout: 10_000 })
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10_000 })
      await expect(page.getByRole('heading', { level: 3, name: series.title, exact: true })).toHaveCount(0, { timeout: 10_000 })
      expect(await isInList()).toBe(false)
    } finally {
      // The test account as it was: the series in the list or not
      const now = await page.request.get(checkUrl)
      const isFavorite = now.ok() && ((await now.json()) as { isFavorite: boolean }).isFavorite
      if (now.ok() && isFavorite !== wasFavorite) {
        if (wasFavorite) {
          await page.request.post('/api/favorites', { data: { mediaId: series.id, mediaType: 'series' } })
        } else {
          await page.request.delete(`/api/favorites?mediaId=${encodeURIComponent(series.id)}&mediaType=series`)
        }
      }
    }
  })

  test('page Ma Liste est accessible et affiche les sections', async ({ page }) => {
    await page.goto('/ma-liste')

    // Once loaded, the page shows its title and both tabs, and no error
    await expect(page.getByRole('heading', { level: 1, name: 'Ma liste' })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('button', { name: /^Favoris/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /^En cours/ })).toBeVisible()
    await expect(page.locator('body')).not.toContainText('Error')
  })
})
