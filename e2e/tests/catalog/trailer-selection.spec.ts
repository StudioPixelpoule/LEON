/**
 * Tests E2E : la bande-annonce ne prend jamais la sélection (FRONT-4)
 * Le lecteur YouTube n'a aucune commande utile (le son passe par le bouton
 * de LEON) : au chargement de Films, la sélection n'est pas dans la vidéo, et
 * la touche Tab ne l'atteint jamais, ni sur la page ni dans une fiche.
 */

import { test, expect, type Page } from '@playwright/test'

/** True when the focused element is the trailer's frame or inside the trailer */
function selectionInTrailer(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const active = document.activeElement
    return active instanceof HTMLIFrameElement || Boolean(active?.closest('[inert]'))
  })
}

test('au chargement de Films, la vidéo à la une ne prend pas la sélection et Tab ne l\'atteint jamais', async ({ page }) => {
  await page.goto('/films')
  await expect(page.getByRole('button', { name: 'Plus d\'infos' })).toBeVisible({ timeout: 30_000 })

  const frame = page.locator('main iframe').first()
  const hasTrailer = await frame.waitFor({ state: 'attached', timeout: 15_000 }).then(() => true, () => false)
  test.info().annotations.push({ type: 'trailer', description: hasTrailer ? 'YouTube frame loaded' : 'no trailer frame' })

  // While the trailer loads and starts playing: the selection stays out of it
  for (let i = 0; i < 12; i++) {
    expect(await selectionInTrailer(page)).toBe(false)
    await page.waitForTimeout(250)
  }

  if (hasTrailer) {
    await expect(frame).toHaveAttribute('tabindex', '-1')
    // The player's box is inert: nothing in it can be selected
    expect(await frame.evaluate((element) => Boolean(element.closest('[inert]')))).toBe(true)
  }

  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    expect(await selectionInTrailer(page)).toBe(false)
  }
})

test('dans une fiche, Tab n\'atteint jamais la bande-annonce', async ({ page }) => {
  await page.goto('/films')
  const card = page.locator('main [role="button"][aria-label^="Lire "]').first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 })
  // Give the sheet's trailer time to load
  await dialog.locator('iframe').first().waitFor({ state: 'attached', timeout: 10_000 }).catch(() => undefined)

  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab')
    expect(await selectionInTrailer(page)).toBe(false)
  }
})
