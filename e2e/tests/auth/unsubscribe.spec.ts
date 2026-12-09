/**
 * E2E: the public unsubscribe page of LEON's emails (COURRIELS-1).
 *
 * Opened without a session. The preferences table may not exist yet, and
 * nobody must be unsubscribed by a test: every unsubscribe and resubscribe
 * call of the page is intercepted in the browser. The two direct calls to the
 * routes use a malformed token, which the route refuses before reaching the
 * database, and a GET, which changes nothing.
 */

import { test, expect, type Page } from '@playwright/test'

const TOKEN = '0f'.repeat(32)
const NEUTRAL = 'Ce lien n’est pas valide. Utilisez le lien du dernier courriel reçu.'

test.use({ storageState: { cookies: [], origins: [] } })

interface Captured {
  path: string
  body: unknown
}

/** Answer the page's calls in the browser, as the routes would. */
async function simulateRoutes(
  page: Page,
  answer: { status: number; body: Record<string, unknown> } = { status: 200, body: { status: 'done' } }
): Promise<Captured[]> {
  const captured: Captured[] = []
  await page.route(/\/api\/email\/(unsubscribe|resubscribe)/, async (route) => {
    captured.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() })
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
  })
  return captured
}

test.describe('Desabonnement - page', () => {
  test('un lien valide (simule) : rien ne change a l\'ouverture, puis desabonnement au clic et reabonnement', async ({ page }) => {
    const captured = await simulateRoutes(page)

    await page.goto(`/desabonnement?jeton=${TOKEN}`)
    await expect(page).toHaveURL(/\/desabonnement$/)
    await expect(page.getByRole('heading', { name: 'Résumé du vendredi' })).toBeVisible()
    // Opening the link changes nothing: the request waits for the button
    const unsubscribe = page.getByRole('button', { name: 'Me désabonner' })
    await expect(unsubscribe).toBeVisible()
    expect(captured).toEqual([])
    // The token left the address bar, and no address is shown
    expect(page.url()).not.toContain(TOKEN)
    await expect(page.locator('body')).not.toContainText('@')

    await unsubscribe.click()
    await expect(page.getByRole('status').filter({ hasText: 'Vous ne recevrez plus le résumé du vendredi.' })).toBeVisible()
    expect(captured).toEqual([{ path: '/api/email/unsubscribe', body: { jeton: TOKEN } }])

    await page.getByRole('button', { name: 'Me réabonner' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'le résumé du vendredi vous sera de nouveau envoyé' })).toBeVisible()
    expect(captured[1]).toEqual({ path: '/api/email/resubscribe', body: { jeton: TOKEN } })
  })

  test('un faux jeton donne le message neutre, sans bouton ni requete', async ({ page }) => {
    const captured = await simulateRoutes(page)

    await page.goto('/desabonnement?jeton=pas-un-vrai-jeton')
    await expect(page.locator('[role="alert"][class*="error"]')).toHaveText(NEUTRAL)
    await expect(page.getByRole('button', { name: 'Me désabonner' })).toHaveCount(0)

    await page.goto('/desabonnement')
    await expect(page.locator('[role="alert"][class*="error"]')).toHaveText(NEUTRAL)
    expect(captured).toEqual([])
  })

  test('un jeton inconnu (simule) donne le meme message neutre', async ({ page }) => {
    await simulateRoutes(page, { status: 404, body: { status: 'unknown', message: NEUTRAL } })

    await page.goto(`/desabonnement?jeton=${TOKEN}`)
    await page.getByRole('button', { name: 'Me désabonner' }).click()
    await expect(page.locator('[role="alert"][class*="error"]')).toHaveText(NEUTRAL)
    await expect(page.getByRole('button', { name: 'Me désabonner' })).toHaveCount(0)
  })

  test('un service indisponible laisse le bouton pour reessayer', async ({ page }) => {
    const message = 'Le service est indisponible pour le moment. Réessayez plus tard.'
    await simulateRoutes(page, { status: 503, body: { status: 'unavailable', message } })

    await page.goto(`/desabonnement?jeton=${TOKEN}`)
    await page.getByRole('button', { name: 'Me désabonner' }).click()
    await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Me désabonner' })).toBeEnabled()
  })
})

test.describe('Desabonnement - routes', () => {
  test('ouvrir l\'adresse du desabonnement en un clic ne change rien (pas de GET)', async ({ request }) => {
    const response = await request.get(`/api/email/unsubscribe?jeton=${TOKEN}`, { failOnStatusCode: false })
    expect(response.status()).toBe(405)
  })

  test('un jeton mal forme est refuse sans rien dire du compte', async ({ request }) => {
    const response = await request.post('/api/email/unsubscribe?jeton=abc', {
      form: { 'List-Unsubscribe': 'One-Click' },
      failOnStatusCode: false,
    })
    expect(response.status()).toBe(404)
    expect(await response.json()).toEqual({ status: 'unknown', message: NEUTRAL })
  })
})
