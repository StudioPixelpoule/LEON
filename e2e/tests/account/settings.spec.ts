/**
 * E2E: the « Paramètres » page of the account (/parametres), with the test
 * account, against the real routes and the test database (LEON-test).
 *
 * Every change is undone in the same test: the name is put back, the digest
 * switch turned back to where it was (in a finally, through the route, in
 * case the page fails half-way). The password is NEVER changed: the other
 * tests sign in with it, and a change would close their sessions. Only the
 * refusal of a wrong current password is tried, once per run, which uses
 * one of the 5 checks the route allows per quarter of an hour.
 */

import { test, expect, type Page } from '@playwright/test'

const TEST_USER_EMAIL = process.env.TEST_USER_EMAIL || ''

async function openSettings(page: Page) {
  await page.goto('/parametres')
  await expect(page.getByRole('heading', { level: 1, name: 'Paramètres' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByLabel('Nom affiché')).toBeVisible({ timeout: 15_000 })
}

async function putJson(page: Page, path: string, data: unknown) {
  return page.request.put(path, { data, failOnStatusCode: false })
}

test.describe('Paramètres du compte', () => {
  test('le menu du compte ouvre la page, avec ses trois sections et l\'adresse en lecture seule', async ({ page }) => {
    await page.goto('/films')
    await page.getByRole('button', { name: 'Menu utilisateur' }).click()
    await page.getByRole('link', { name: 'Paramètres' }).click()

    await expect(page).toHaveURL(/\/parametres$/)
    await expect(page.getByRole('heading', { level: 2, name: 'Votre nom' })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('heading', { level: 2, name: 'Mot de passe' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: 'Résumé du vendredi' })).toBeVisible()
    await expect(page.getByRole('switch', { name: 'Recevoir le résumé des nouveautés chaque vendredi' })).toBeVisible()

    // The address is shown, as text: no field to change it
    if (TEST_USER_EMAIL) await expect(page.getByText(TEST_USER_EMAIL, { exact: true })).toBeVisible()
    await expect(page.getByRole('textbox', { name: /adresse|courriel/i })).toHaveCount(0)
  })

  test('changer le nom, le voir enregistré, puis le remettre', async ({ page }) => {
    await openSettings(page)
    const field = page.getByLabel('Nom affiché')
    const original = await field.inputValue()
    const temporary = `E2E nom ${Date.now().toString(36)}`

    try {
      // Refused on the page: empty, then too long
      await field.fill('   ')
      await page.getByRole('button', { name: 'Enregistrer' }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'Saisissez un nom.' })).toBeVisible()
      await field.fill('a'.repeat(41))
      await page.getByRole('button', { name: 'Enregistrer' }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'Le nom ne peut pas dépasser 40 caractères.' })).toBeVisible()

      // Saved, spaces cleaned
      await field.fill(`  ${temporary}  `)
      await page.getByRole('button', { name: 'Enregistrer' }).click()
      await expect(page.getByRole('status').filter({ hasText: 'Nom enregistré.' })).toBeVisible({ timeout: 10_000 })
      await expect(field).toHaveValue(temporary)

      // Still there after a reload, read back from the server
      await openSettings(page)
      await expect(page.getByLabel('Nom affiché')).toHaveValue(temporary)

      // Put back through the page
      if (original) {
        await page.getByLabel('Nom affiché').fill(original)
        await page.getByRole('button', { name: 'Enregistrer' }).click()
        await expect(page.getByRole('status').filter({ hasText: 'Nom enregistré.' })).toBeVisible({ timeout: 10_000 })
        await openSettings(page)
        await expect(page.getByLabel('Nom affiché')).toHaveValue(original)
      }
    } finally {
      if (original) await putJson(page, '/api/account/name', { displayName: original })
    }
  })

  test('couper puis rallumer le résumé du vendredi, au clavier', async ({ page }) => {
    await openSettings(page)
    const toggle = page.getByRole('switch', { name: 'Recevoir le résumé des nouveautés chaque vendredi' })
    await expect(toggle).toBeEnabled({ timeout: 10_000 })
    const original = (await toggle.getAttribute('aria-checked')) === 'true'

    try {
      // A click, then the keyboard (Enter), as with the OK of a remote
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-checked', String(!original), { timeout: 10_000 })
      await expect(page.getByRole('status').filter({ hasText: 'C’est noté' })).toBeVisible()

      await openSettings(page)
      const reloaded = page.getByRole('switch', { name: 'Recevoir le résumé des nouveautés chaque vendredi' })
      await expect(reloaded).toHaveAttribute('aria-checked', String(!original), { timeout: 10_000 })

      await reloaded.focus()
      await page.keyboard.press('Enter')
      await expect(reloaded).toHaveAttribute('aria-checked', String(original), { timeout: 10_000 })

      await openSettings(page)
      await expect(page.getByRole('switch', { name: 'Recevoir le résumé des nouveautés chaque vendredi' }))
        .toHaveAttribute('aria-checked', String(original), { timeout: 10_000 })
    } finally {
      await putJson(page, '/api/account/digest', { subscribed: original })
    }
  })

  test('un mot de passe actuel faux est refusé, et rien ne change', async ({ page }) => {
    await openSettings(page)

    await page.getByLabel('Mot de passe actuel', { exact: true }).fill('pas-le-bon-mot-de-passe-e2e')
    await page.getByLabel('Nouveau mot de passe', { exact: true }).fill('Un nouveau mot de passe e2e 2026')
    await page.getByLabel('Confirmez le nouveau mot de passe').fill('Un nouveau mot de passe e2e 2026')

    const answer = page.waitForResponse((r) => r.url().includes('/api/auth/change-password'))
    await page.getByRole('button', { name: 'Changer le mot de passe' }).click()
    const response = await answer
    expect(response.status()).toBe(400)
    expect(await response.json()).toEqual({ error: 'Mot de passe actuel incorrect.', code: 'wrong_password' })

    await expect(page.getByRole('alert').filter({ hasText: 'Mot de passe actuel incorrect.' })).toBeVisible()
    await expect(page.getByLabel('Mot de passe actuel', { exact: true })).toHaveAttribute('aria-invalid', 'true')

    // The session is still open: the page reloads without going to the login page
    await openSettings(page)
    await expect(page).toHaveURL(/\/parametres$/)
  })

  test('lisible a 390 px : rien ne deborde', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openSettings(page)
    await expect(page.getByRole('switch', { name: 'Recevoir le résumé des nouveautés chaque vendredi' })).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  })

  test('un visiteur sans session est envoye a la connexion, et les routes refusent', async ({ browser }) => {
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    const page = await context.newPage()
    await page.goto('/parametres')
    await expect(page).toHaveURL(/\/login/)

    for (const [method, path] of [
      ['GET', '/api/account'],
      ['PUT', '/api/account/name'],
      ['PUT', '/api/account/digest'],
      ['POST', '/api/auth/change-password'],
    ] as const) {
      const response = await page.request.fetch(path, { method, data: {}, failOnStatusCode: false })
      expect(response.status(), `${method} ${path}`).toBe(401)
    }
    await context.close()
  })
})
