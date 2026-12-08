/**
 * E2E: the way back through the login page keeps the parameters of the page
 * (ADMIN-6C). A signed-out person asking for /admin?vue=transcodage comes back
 * to the Transcodage entry after signing in, not to the dashboard.
 *
 * Each test signs in from a fresh browser context (no saved session), with
 * the real sign-in form. Nothing is written: the screens reached are only read.
 */

import { test, expect, type Page } from '@playwright/test'

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel('Adresse courriel').fill(email)
  await page.getByLabel('Mot de passe').fill(password)
  await page.getByRole('button', { name: /se connecter/i }).click()
}

test.describe('Retour après connexion avec les paramètres de la page', () => {
  test('/admin?vue=transcodage revient sur Transcodage après connexion', async ({ page }) => {
    const email = process.env.TEST_ADMIN_EMAIL
    const password = process.env.TEST_ADMIN_PASSWORD
    if (!email || !password) {
      test.skip(true, 'Credentials admin de test non configurees')
      return
    }

    // Signed out: the middleware sends to the login page with the whole way back
    await page.goto('/admin?vue=transcodage')
    await page.waitForURL('**/login?**', { timeout: 10_000 })
    expect(new URL(page.url()).searchParams.get('redirect')).toBe('/admin?vue=transcodage')

    await signIn(page, email, password)

    await page.waitForURL(/\/admin\?vue=transcodage$/, { timeout: 15_000 }).catch(() => {
      throw new Error(
        `Arrivee sur ${page.url()} — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur (.env)`
      )
    })
    const url = new URL(page.url())
    expect(url.pathname).toBe('/admin')
    expect(url.searchParams.get('vue')).toBe('transcodage')

    // The admin opens the entry the address names (ADMIN-1 navigation)
    await expect(
      page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Transcodage', exact: true })
    ).toHaveAttribute('aria-current', 'page', { timeout: 15_000 })
    await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Transcodage' })).toBeAttached()
  })

  test('une page du site garde ses parametres a travers la connexion', async ({ page }) => {
    const email = process.env.TEST_USER_EMAIL
    const password = process.env.TEST_USER_PASSWORD
    if (!email || !password) {
      test.skip(true, 'Credentials de test non configurees')
      return
    }

    await page.goto('/ma-liste?tri=titre&ordre=asc')
    await page.waitForURL('**/login?**', { timeout: 10_000 })
    expect(new URL(page.url()).searchParams.get('redirect')).toBe('/ma-liste?tri=titre&ordre=asc')

    await signIn(page, email, password)

    await page.waitForURL(/\/ma-liste\?tri=titre&ordre=asc$/, { timeout: 15_000 })
    const url = new URL(page.url())
    expect(url.pathname).toBe('/ma-liste')
    expect(url.searchParams.get('tri')).toBe('titre')
    expect(url.searchParams.get('ordre')).toBe('asc')
  })
})
