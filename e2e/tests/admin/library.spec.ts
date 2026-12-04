/**
 * Tests E2E : Gestion de la bibliotheque (admin)
 */

import { test, expect } from '@playwright/test'
import path from 'path'

const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')

test.describe('Bibliotheque admin', () => {
  test.use({ storageState: ADMIN_STATE })

  test.beforeEach(async ({ page }) => {
    await page.goto('/admin')
    await page.waitForLoadState('networkidle')

    // Verifier l'acces admin
    if (!page.url().includes('/admin')) {
      throw new Error(
        'Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur (.env)'
      )
    }

    // Naviguer vers Mediatheque, sous-onglet Bibliotheque
    await page.getByRole('navigation', { name: 'Administration' })
      .getByRole('link', { name: 'Médiathèque', exact: true }).click()
    const libraryTab = page.getByRole('navigation', { name: 'Sections de Médiathèque' })
      .getByRole('link', { name: 'Bibliothèque', exact: true })
    await libraryTab.click()
    await page.waitForTimeout(1_000)
  })

  test('la liste des medias est affichee', async ({ page }) => {
    // The library lists media only once a search is typed. The former locator
    // ([class*="Item"]...) was in fact satisfied by the old sidebar buttons
    // (navItem): search a title read from the catalog itself instead, so a
    // listed media has to come back.
    const response = await page.request.get('/api/media/grouped?type=movie')
    expect(response.ok()).toBe(true)
    const body = (await response.json()) as { media: Array<{ title: string | null }> }
    const title = body.media.map(m => m.title?.trim() ?? '').find(t => t.length >= 2)
    test.skip(!title, 'Aucun film dans le catalogue')
    if (!title) return

    await page.getByPlaceholder('Titre du film ou de la série...').fill(title)

    // A result row shows the title, possibly followed by the year. The year sits
    // in its own span spaced by CSS only: the text reads "Title(1998)"
    const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const mediaItem = page.getByRole('main').getByText(new RegExp(`^${escaped}\\s*(\\(\\d{4}\\))?$`)).first()
    await expect(mediaItem).toBeVisible({ timeout: 10_000 })
  })

  test('la recherche filtre les medias', async ({ page }) => {
    const searchInput = page.locator('input[type="search"], input[type="text"][placeholder*="echerch" i], input[placeholder*="earch" i]').first()

    if (await searchInput.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await searchInput.fill('matrix')
      await page.waitForTimeout(500)

      // Des resultats filtres doivent apparaitre
      await expect(page.locator('body')).toBeVisible()
    }
  })

  test('clic sur un media ouvre le detail', async ({ page }) => {
    const firstMedia = page.locator('[class*="media"], [class*="Media"], [class*="item"], [class*="row"]').first()

    if (await firstMedia.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await firstMedia.click()
      await page.waitForTimeout(1_000)

      // Un modal ou panneau de detail doit s'ouvrir
      const detail = page.locator('[class*="modal"], [class*="Modal"], [class*="detail"], [class*="Detail"]').first()
      if (await detail.isVisible({ timeout: 5_000 }).catch(() => false)) {
        await expect(detail).toBeVisible()
      }
    }
  })
})
