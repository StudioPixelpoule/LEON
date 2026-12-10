/**
 * E2E: « M'envoyer le résumé de cette semaine » on the admin Personnes
 * screen (COURRIELS-2a).
 *
 * No email leaves from here: in the screen tests the digest-test call is
 * intercepted in the browser and never reaches LEON, and the users list is
 * simulated. The refusal tests post bodies the route rejects before reading
 * the catalogue or counting anything. Receiving the real digest cannot be
 * tested automatically.
 */

import { test, expect, type Page } from '@playwright/test'
import path from 'path'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'
const USER_STATE = path.resolve(__dirname, '../../.auth/user.json')
const DIGEST_TEST_URL = `${BASE_URL}/api/admin/email-digest-test`
const BUTTON = 'M\'envoyer le résumé de cette semaine'

const SIMULATED_USERS = [
  {
    id: '22222222-2222-4222-8222-222222222222',
    email: 'personne.active@example.test',
    display_name: 'Dominique',
    created_at: '2026-10-01T10:00:00Z',
    last_sign_in_at: '2026-11-29T20:00:00Z',
    email_confirmed: true,
    invited_at: '2026-10-01T10:00:00Z',
    invitation_pending: false,
    in_progress_count: 0,
    completed_count: 0,
    total_watch_time_minutes: 0,
    in_progress_items: [],
    is_admin: false,
    is_self: false,
    last_watched: null,
  },
]

interface Answer {
  status: number
  body: Record<string, unknown>
}

const SENT: Answer = {
  status: 200,
  body: { success: true, status: 'sent', message: 'Résumé de cette semaine (12 nouveautés) envoyé à votre adresse.' },
}

/** Simulate the users list and intercept every test call before the page opens. */
async function openPeople(page: Page, answer: Answer = SENT): Promise<{ digest: unknown[]; layout: unknown[] }> {
  const captured = { digest: [] as unknown[], layout: [] as unknown[] }

  await page.route('**/api/admin/email-digest-test', async (route) => {
    captured.digest.push(route.request().postDataJSON())
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
  })
  await page.route('**/api/admin/email-test', async (route) => {
    captured.layout.push(route.request().postDataJSON())
    await route.abort()
  })
  // Any write to an account is answered here and never reaches LEON
  await page.route('**/api/admin/invitations', (route) => route.abort())
  await page.route('**/api/admin/users/**', (route) => route.abort())
  await page.route('**/api/users?*', async (route) => {
    if (route.request().method() !== 'GET') return route.abort()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, users: SIMULATED_USERS, count: SIMULATED_USERS.length }),
    })
  })

  await page.goto('/admin')
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirected: TEST_ADMIN_EMAIL must be listed in ADMIN_EMAILS of the server')
  }
  await page.getByRole('navigation', { name: 'Administration' })
    .getByRole('link', { name: 'Personnes', exact: true }).click()
  await expect(page.getByText('Une personne.', { exact: true })).toBeVisible({ timeout: 15_000 })

  return captured
}

async function openPanel(page: Page) {
  await page.getByRole('button', { name: BUTTON }).click()
  await expect(page.getByRole('heading', { name: 'Résumé de cette semaine' })).toBeVisible()
}

test.describe('Résumé de la semaine - accès à la route', () => {
  test('sans connexion, la route refuse sans rediriger', async ({ playwright }) => {
    const anonymous = await playwright.request.newContext({ storageState: { cookies: [], origins: [] } })
    try {
      const response = await anonymous.post(DIGEST_TEST_URL, { data: {}, maxRedirects: 0, failOnStatusCode: false })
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
      const response = await page.request.post(DIGEST_TEST_URL, { data: {}, maxRedirects: 0, failOnStatusCode: false })
      expect(response.status()).toBe(403)
    })
  })

  test('l\'administrateur ne peut pas viser une autre adresse', async ({ page }) => {
    await page.goto('/admin')
    const response = await page.request.post(DIGEST_TEST_URL, {
      data: { destination: 'mail-tester', address: 'personne@example.test' },
      failOnStatusCode: false,
    })
    // Refused before the catalogue is read or anything is counted or sent
    expect(response.status()).toBe(400)
    expect(await response.json()).toMatchObject({ status: 'invalid_destination' })
  })
})

test.describe('Résumé de la semaine - écran Personnes', () => {
  test('le bouton envoie le résumé à sa propre adresse (intercepté) et confirme', async ({ page }) => {
    const captured = await openPeople(page)
    await openPanel(page)

    await expect(page.getByRole('radio', { name: 'À mon adresse' })).toBeChecked()
    await page.getByRole('button', { name: 'Envoyer le résumé', exact: true }).click()

    await expect(page.getByRole('status').filter({ hasText: 'Résumé de cette semaine (12 nouveautés) envoyé à votre adresse.' })).toBeVisible()
    // The address is never sent by the page, and the layout test is not called
    expect(captured.digest).toEqual([{ destination: 'self' }])
    expect(captured.layout).toEqual([])
  })

  test('sans nouveauté, l\'écran le dit et rien ne part', async ({ page }) => {
    const message = 'Aucune nouveauté depuis vendredi dernier : le résumé ne partirait pas cette semaine, et rien n’a été envoyé.'
    await openPeople(page, { status: 200, body: { success: true, status: 'nothing_new', message } })
    await openPanel(page)

    await page.getByRole('button', { name: 'Envoyer le résumé', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: message })).toBeVisible()
  })

  test('un refus de Resend est expliqué', async ({ page }) => {
    const message = 'Resend a refusé l’envoi : le quota de courriels du jour ou du mois est atteint.'
    await openPeople(page, { status: 502, body: { success: false, status: 'refused', reason: 'quota_exceeded', message } })
    await openPanel(page)

    await page.getByRole('button', { name: 'Envoyer le résumé', exact: true }).click()
    await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible()
  })

  test('mail-tester.com : seule une adresse de la bonne forme part', async ({ page }) => {
    const address = 'test-abc123@srv1.mail-tester.com'
    const captured = await openPeople(page, {
      status: 200,
      body: { success: true, status: 'sent', message: 'Résumé de cette semaine (12 nouveautés) envoyé à mail-tester.com.' },
    })
    await openPanel(page)

    await page.getByRole('radio', { name: /mail-tester\.com/ }).check()
    await page.getByLabel('Adresse de mail-tester.com').fill(address)
    await page.getByRole('button', { name: 'Envoyer le résumé', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'mail-tester.com' })).toBeVisible()
    expect(captured.digest).toEqual([{ destination: 'mail-tester', address }])
  })

  test('un seul panneau d\'essai à la fois, Échap rend le focus au bon bouton', async ({ page }) => {
    await openPeople(page)

    await page.getByRole('button', { name: 'M\'envoyer un courriel d\'essai' }).click()
    await expect(page.getByRole('heading', { name: 'Courriel d’essai' })).toBeVisible()

    await openPanel(page)
    await expect(page.getByRole('heading', { name: 'Courriel d’essai' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: BUTTON })).toHaveAttribute('aria-expanded', 'true')

    await page.getByRole('radio', { name: 'À mon adresse' }).focus()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('heading', { name: 'Résumé de cette semaine' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: BUTTON })).toBeFocused()
  })
})
