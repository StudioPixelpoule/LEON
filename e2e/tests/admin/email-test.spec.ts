/**
 * E2E: « M'envoyer un courriel d'essai » (COURRIELS-1), on the admin
 * Courriel screen since COURRIELS-2b.
 *
 * No email leaves from here: in the screen tests the test-email call is
 * intercepted in the browser and never reaches LEON, and the digest of the
 * Courriel screen is simulated (« setup not finished »). The refusal tests post an empty body, which the route would
 * reject even if the access checks were broken. Receiving the real email
 * cannot be tested automatically.
 */

import { test, expect, type Page } from '@playwright/test'
import path from 'path'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'
const USER_STATE = path.resolve(__dirname, '../../.auth/user.json')
const EMAIL_TEST_URL = `${BASE_URL}/api/admin/email-test`
const MAIL_TESTER = 'test-abc123@srv1.mail-tester.com'

interface Answer {
  status: number
  body: Record<string, unknown>
}

const SENT: Answer = { status: 200, body: { success: true, status: 'sent', message: 'Courriel d’essai envoyé à votre adresse.' } }

/** Simulate the digest of the Courriel screen and intercept every test-email call before the page opens. */
async function openEmail(page: Page, answer: Answer = SENT): Promise<unknown[]> {
  const captured: unknown[] = []

  await page.route('**/api/admin/email-test', async (route) => {
    captured.push(route.request().postDataJSON())
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
  })
  // The digest itself is not what this file tests: nothing of it reaches LEON
  await page.route('**/api/admin/email-digest**', async (route) => {
    if (route.request().method() !== 'GET') return route.abort()
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, setup: 'missing' }) })
  })

  await page.goto('/admin')
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirected: TEST_ADMIN_EMAIL must be listed in ADMIN_EMAILS of the server')
  }
  await page.getByRole('navigation', { name: 'Administration' })
    .getByRole('link', { name: 'Courriel', exact: true }).click()
  await expect(page.getByText(/La mise en place du résumé n’est pas terminée/)).toBeVisible({ timeout: 15_000 })

  return captured
}

async function openPanel(page: Page) {
  await page.getByRole('button', { name: 'M\'envoyer un courriel d\'essai' }).click()
  await expect(page.getByRole('heading', { name: 'Courriel d’essai' })).toBeVisible()
}

test.describe('Courriel d\'essai - acces a la route', () => {
  test('sans connexion, la route refuse sans rediriger', async ({ playwright }) => {
    const anonymous = await playwright.request.newContext({ storageState: { cookies: [], origins: [] } })
    try {
      const response = await anonymous.post(EMAIL_TEST_URL, { data: {}, maxRedirects: 0, failOnStatusCode: false })
      expect(response.status()).toBe(401)
      expect(response.headers().location).toBeUndefined()
    } finally {
      await anonymous.dispose()
    }
  })

  test.describe('simple utilisateur', () => {
    test.use({ storageState: USER_STATE })

    test('la route refuse un simple utilisateur', async ({ page }) => {
      await page.goto('/films')
      const response = await page.request.post(EMAIL_TEST_URL, { data: {}, maxRedirects: 0, failOnStatusCode: false })
      expect(response.status()).toBe(403)
    })
  })

  test('l\'administrateur ne peut pas viser une autre adresse', async ({ page }) => {
    await page.goto('/admin')
    const response = await page.request.post(EMAIL_TEST_URL, {
      data: { destination: 'mail-tester', address: 'personne@example.test' },
      failOnStatusCode: false,
    })
    // Refused before anything is counted or sent
    expect(response.status()).toBe(400)
    expect(await response.json()).toMatchObject({ status: 'invalid_destination' })
  })
})

test.describe('Courriel d\'essai - ecran Courriel', () => {
  test('le bouton envoie l\'essai a sa propre adresse (intercepte) et confirme', async ({ page }) => {
    const captured = await openEmail(page)
    await openPanel(page)

    await expect(page.getByRole('radio', { name: 'À mon adresse' })).toBeChecked()
    await page.getByRole('button', { name: 'Envoyer l’essai' }).click()

    await expect(page.getByRole('status').filter({ hasText: 'Courriel d’essai envoyé à votre adresse.' })).toBeVisible()
    // The address is never sent by the page: the server reads it from the session
    expect(captured).toEqual([{ destination: 'self' }])
  })

  test('sans cle Resend, le message le dit', async ({ page }) => {
    const message = 'L’envoi n’est pas configuré : la clé RESEND_API_KEY manque sur le serveur.'
    await openEmail(page, { status: 503, body: { success: false, status: 'not_configured', message } })
    await openPanel(page)

    await page.getByRole('button', { name: 'Envoyer l’essai' }).click()
    await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible()
  })

  test('un refus de Resend est explique', async ({ page }) => {
    const message = 'Resend a refusé l’envoi : la clé est refusée ou n’a pas le droit d’écrire depuis leon.direct.'
    await openEmail(page, { status: 502, body: { success: false, status: 'refused', reason: 'unauthorized', message } })
    await openPanel(page)

    await page.getByRole('button', { name: 'Envoyer l’essai' }).click()
    await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible()
  })

  test('mail-tester.com : seule une adresse de la bonne forme part', async ({ page }) => {
    const captured = await openEmail(page, {
      status: 200,
      body: { success: true, status: 'sent', message: 'Courriel d’essai envoyé à mail-tester.com. Ouvrez sa page de résultat pour lire la note.' },
    })
    await openPanel(page)

    await page.getByRole('radio', { name: /mail-tester\.com/ }).check()
    const address = page.getByLabel('Adresse de mail-tester.com')
    await address.fill('personne@example.test')
    await page.getByRole('button', { name: 'Envoyer l’essai' }).click()
    await expect(page.locator('#test-email-address-error')).toContainText('test-…@srv1.mail-tester.com')
    expect(captured).toEqual([])

    await address.fill(MAIL_TESTER)
    await page.getByRole('button', { name: 'Envoyer l’essai' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'mail-tester.com' })).toBeVisible()
    expect(captured).toEqual([{ destination: 'mail-tester', address: MAIL_TESTER }])
  })

  test('Echap ferme le panneau et rend le focus au bouton', async ({ page }) => {
    await openEmail(page)
    await openPanel(page)

    await page.getByRole('radio', { name: 'À mon adresse' }).focus()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('heading', { name: 'Courriel d’essai' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'M\'envoyer un courriel d\'essai' })).toBeFocused()
  })
})
