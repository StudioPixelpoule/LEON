/**
 * Tests E2E : Modal de detail d'une serie
 * Les cartes series utilisent MovieRow : div[role="button"][aria-label="Lire <titre>"]
 */

import { test, expect } from '@playwright/test'

test.describe('Modal Serie', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/series')
    await page.waitForLoadState('domcontentloaded')
    // Attendre que les cartes soient chargees (plutot que networkidle qui peut timeout)
    await page.locator('[role="button"][aria-label^="Lire"]').first()
      .waitFor({ state: 'visible', timeout: 20_000 })
  })

  test('clic sur une serie ouvre le modal', async ({ page }) => {
    const firstCard = page.locator('[role="button"][aria-label^="Lire"]').first()
    await expect(firstCard).toBeVisible({ timeout: 15_000 })
    await firstCard.click()

    // Le modal contient un h1 avec le titre
    const modalTitle = page.locator('[class*="modal" i] h1').first()
    await expect(modalTitle).toBeVisible({ timeout: 10_000 })
  })

  test('le modal affiche les informations de la serie', async ({ page }) => {
    const firstCard = page.locator('[role="button"][aria-label^="Lire"]').first()
    await expect(firstCard).toBeVisible({ timeout: 15_000 })
    await firstCard.click()

    const modalTitle = page.locator('[class*="modal" i] h1').first()
    await expect(modalTitle).toBeVisible({ timeout: 10_000 })

    const titleText = await modalTitle.textContent()
    expect(titleText?.length).toBeGreaterThan(0)
  })

  test('selecteur de saisons fonctionnel', async ({ page }) => {
    const firstCard = page.locator('[role="button"][aria-label^="Lire"]').first()
    await expect(firstCard).toBeVisible({ timeout: 15_000 })
    await firstCard.click()

    const modalTitle = page.locator('[class*="modal" i] h1').first()
    await expect(modalTitle).toBeVisible({ timeout: 10_000 })

    // Season buttons ("Saison N") appear once the series details are loaded
    const seasonButtons = page.getByRole('button', { name: /^Saison \d+$/ })
    await expect(seasonButtons.first()).toBeVisible({ timeout: 10_000 })
    const count = await seasonButtons.count()

    if (count > 1) {
      // Choosing another season makes it the active one and lists its episodes
      const second = seasonButtons.nth(1)
      const label = ((await second.textContent()) ?? '').trim()
      await second.click()
      // The chosen season is the pressed pill, and the line under the pills names it (FRONT-4)
      await expect(second).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByRole('dialog').getByText(new RegExp(`^${label} · \\d+ épisodes?$`))).toBeVisible()
    }
  })

  test('les episodes sont listes', async ({ page }) => {
    const firstCard = page.locator('[role="button"][aria-label^="Lire"]').first()
    await expect(firstCard).toBeVisible({ timeout: 15_000 })
    await firstCard.click()

    const modalTitle = page.locator('[class*="modal" i] h1').first()
    await expect(modalTitle).toBeVisible({ timeout: 10_000 })

    // Des episodes doivent etre visibles (cartes episode ou texte "Episode")
    const episodes = page.locator('[class*="episode" i]')
    await expect(episodes.first()).toBeAttached({ timeout: 10_000 })
  })

  test('fermeture du modal', async ({ page }) => {
    const firstCard = page.locator('[role="button"][aria-label^="Lire"]').first()
    await expect(firstCard).toBeVisible({ timeout: 15_000 })
    await firstCard.click()

    const modalTitle = page.locator('[class*="modal" i] h1').first()
    await expect(modalTitle).toBeVisible({ timeout: 10_000 })

    // Round button with a cross, named « Fermer » (FRONT-4)
    const closeButton = page.getByRole('dialog').getByRole('button', { name: 'Fermer', exact: true })
    await expect(closeButton).toBeVisible()
    await closeButton.click()

    await expect(modalTitle).not.toBeVisible({ timeout: 5_000 })
  })
})
