/**
 * E2E: inviting a person from the admin Personnes screen (ADMIN-5; the
 * Utilisateurs sub-tab before).
 *
 * No real email leaves and no account is created here: in the admin tests the
 * invitation call is intercepted in the browser and never reaches LEON, and
 * the users list is simulated. The refusal tests post an empty body, which
 * the route would reject even if the access checks were broken.
 * The real journey (email received, link, password chosen) cannot be tested
 * automatically.
 */

import { test, expect, type Page } from '@playwright/test'
import path from 'path'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'
const USER_STATE = path.resolve(__dirname, '../../.auth/user.json')
const INVITATIONS_URL = `${BASE_URL}/api/admin/invitations`

const PENDING_ID = '11111111-1111-4111-8111-111111111111'

const SIMULATED_USERS = [
  {
    id: PENDING_ID,
    email: 'personne.invitee@example.test',
    display_name: 'Camille',
    created_at: '2026-11-28T10:00:00Z',
    last_sign_in_at: null,
    email_confirmed: false,
    invited_at: '2026-11-30T12:00:00Z',
    invitation_pending: true,
    in_progress_count: 0,
    completed_count: 0,
    total_watch_time_minutes: 0,
    in_progress_items: [],
    is_admin: false,
    is_self: false,
    last_watched: null,
  },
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

interface Captured {
  method: string
  body: unknown
}

/** Simulate the users list and intercept every invitation call before the page opens. */
async function openPeople(
  page: Page,
  answer: { status: number; body: Record<string, unknown> } = {
    status: 200,
    body: { success: true, message: 'Invitation envoyée.' },
  }
): Promise<Captured[]> {
  const captured: Captured[] = []

  await page.route('**/api/admin/invitations', async (route) => {
    captured.push({ method: route.request().method(), body: route.request().postDataJSON() })
    await route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify(answer.body),
    })
  })
  // Any write to an account is answered here and never reaches LEON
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
  await expect(page.getByText('Deux personnes.', { exact: true })).toBeVisible({ timeout: 15_000 })

  return captured
}

test.describe('Invitations - acces a la route', () => {
  test('sans connexion, la route refuse sans rediriger', async ({ playwright }) => {
    const anonymous = await playwright.request.newContext({ storageState: { cookies: [], origins: [] } })
    try {
      const response = await anonymous.post(INVITATIONS_URL, { data: {}, maxRedirects: 0, failOnStatusCode: false })
      // The middleware answers first: a plain refusal, an API caller cannot follow a redirect to a page
      expect(response.status()).toBe(401)
      expect(response.headers().location).toBeUndefined()
      expect((await response.json()).authenticated).toBe(false)
    } finally {
      await anonymous.dispose()
    }
  })

  test.describe('simple utilisateur', () => {
    test.use({ storageState: USER_STATE })

    test('la route refuse un simple utilisateur', async ({ page }) => {
      await page.goto('/films')
      const response = await page.request.post(INVITATIONS_URL, { data: {}, maxRedirects: 0, failOnStatusCode: false })
      expect(response.status()).toBe(403)
    })
  })
})

test.describe('Invitations - ecran Personnes', () => {
  test('une personne invitee porte la mention et l\'action de renvoi', async ({ page }) => {
    await openPeople(page)

    // The year is written only when it is not the current one
    await expect(page.getByText(/^Invitation envoyée le 30 novembre( 2026)?$/)).toBeVisible()
    // Only the person who has not accepted yet can be sent the invitation again
    await expect(page.getByRole('button', { name: 'Renvoyer', exact: true })).toHaveCount(1)
    await expect(page.getByText('Compte actif', { exact: true })).toBeVisible()
  })

  test('le bouton ouvre le formulaire, utilisable au clavier', async ({ page }) => {
    await openPeople(page)

    const open = page.getByRole('button', { name: 'Inviter une personne' })
    await open.focus()
    await page.keyboard.press('Enter')

    const email = page.getByLabel('Adresse courriel')
    await expect(email).toBeFocused()
    await expect(email).toHaveAttribute('required', '')
    await expect(page.getByLabel(/Prénom/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Envoyer l\'invitation', exact: true })).toBeVisible()

    // Escape closes the form and gives the focus back to the button
    await page.keyboard.press('Escape')
    await expect(email).toHaveCount(0)
    await expect(open).toBeFocused()
  })

  test('le formulaire envoie l\'invitation (interceptee) et confirme', async ({ page }) => {
    const captured = await openPeople(page)

    await page.getByRole('button', { name: 'Inviter une personne' }).click()
    await page.getByLabel('Adresse courriel').fill('nouvelle.personne@example.test')
    await page.getByLabel(/Prénom/).fill('Sacha')
    await page.keyboard.press('Enter')

    await expect(page.getByText('La personne reçoit un courriel pour choisir son mot de passe.')).toBeVisible()
    await expect(page.getByLabel('Adresse courriel')).toHaveCount(0)
    expect(captured).toEqual([
      { method: 'POST', body: { email: 'nouvelle.personne@example.test', firstName: 'Sacha' } },
    ])
  })

  test('un compte deja actif est signale dans le formulaire', async ({ page }) => {
    const message = 'Cette adresse a déjà un compte actif. Aucune invitation n\'a été envoyée.'
    await openPeople(page, { status: 409, body: { success: false, error: message, code: 'already_active' } })

    await page.getByRole('button', { name: 'Inviter une personne' }).click()
    await page.getByLabel('Adresse courriel').fill('personne.active@example.test')
    await page.getByRole('button', { name: 'Envoyer l\'invitation', exact: true }).click()

    await expect(page.locator('#invite-user-error')).toHaveText(message)
    // The form stays open so the address can be corrected
    await expect(page.getByLabel('Adresse courriel')).toHaveValue('personne.active@example.test')
  })

  test('« Renvoyer » envoie la demande (interceptee)', async ({ page }) => {
    const captured = await openPeople(page, { status: 200, body: { success: true, message: 'Invitation renvoyée.' } })

    await page.getByRole('button', { name: 'Renvoyer', exact: true }).click()

    await expect(page.getByText('Invitation renvoyée', { exact: true })).toBeVisible()
    expect(captured).toEqual([{ method: 'POST', body: { userId: PENDING_ID } }])
  })
})
