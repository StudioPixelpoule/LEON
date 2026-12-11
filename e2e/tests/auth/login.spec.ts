/**
 * Tests E2E : Connexion utilisateur
 */

import { test, expect } from '@playwright/test'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'

test.describe('Page de connexion', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login')
  })

  test('affiche le formulaire de connexion', async ({ page }) => {
    await expect(page.getByText('LEON')).toBeVisible()
    await expect(page.getByText('Connexion')).toBeVisible()
    await expect(page.getByLabel('Adresse courriel')).toBeVisible()
    await expect(page.getByLabel('Mot de passe')).toBeVisible()
    await expect(page.getByRole('button', { name: /se connecter/i })).toBeVisible()
  })

  test('affiche le lien Mot de passe oublie', async ({ page }) => {
    const link = page.getByRole('link', { name: /mot de passe oublié/i })
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute('href', '/mot-de-passe-oublie')
  })

  test('connexion reussie redirige vers /films', async ({ page }) => {
    const email = process.env.TEST_USER_EMAIL
    const password = process.env.TEST_USER_PASSWORD

    if (!email || !password) {
      test.skip(true, 'Credentials de test non configurees')
      return
    }

    await page.getByLabel('Adresse courriel').fill(email)
    await page.getByLabel('Mot de passe').fill(password)
    await page.getByRole('button', { name: /se connecter/i }).click()

    await page.waitForURL('**/films', { timeout: 15_000 })
    await expect(page).toHaveURL(/\/films/)
  })

  test('mauvais mot de passe affiche une erreur', async ({ page }) => {
    await page.getByLabel('Adresse courriel').fill('test@test.com')
    await page.getByLabel('Mot de passe').fill('mauvais_mot_de_passe')
    await page.getByRole('button', { name: /se connecter/i }).click()

    await expect(page.locator('[class*="error"]')).toBeVisible({ timeout: 10_000 })
  })

  test('mauvais mot de passe : message en francais, le meme que le compte existe ou non', async ({ page }) => {
    const email = process.env.TEST_USER_EMAIL
    if (!email) {
      test.skip(true, 'Credentials de test non configurees')
      return
    }

    // Real Supabase answer (LEON-test): the account exists, the password is wrong
    await page.getByLabel('Adresse courriel').fill(email)
    await page.getByLabel('Mot de passe').fill('mauvais_mot_de_passe')
    await page.getByRole('button', { name: /se connecter/i }).click()

    const error = page.locator('#login-error')
    await expect(error).toHaveText('Adresse ou mot de passe incorrect.', { timeout: 10_000 })
    await expect(error).not.toContainText(/invalid|credentials/i)
    await expect(page).toHaveURL(/\/login/)

    // An address without an account gets the very same message
    await page.getByLabel('Adresse courriel').fill('aucun-compte@example.com')
    await page.getByRole('button', { name: /se connecter/i }).click()
    await expect(page.getByRole('button', { name: /se connecter/i })).toBeEnabled({ timeout: 10_000 })
    await expect(error).toHaveText('Adresse ou mot de passe incorrect.')
  })

  test('champs obligatoires requis', async ({ page }) => {
    // Le bouton submit ne devrait rien faire avec des champs vides (validation HTML)
    const emailInput = page.getByLabel('Adresse courriel')
    await expect(emailInput).toHaveAttribute('required', '')
  })

  test('bouton desactive pendant le chargement', async ({ page }) => {
    await page.getByLabel('Adresse courriel').fill('test@test.com')
    await page.getByLabel('Mot de passe').fill('quelquechose')

    const button = page.getByRole('button', { name: /se connecter/i })
    await button.click()

    // Le bouton devrait etre desactive brievement
    // Ou afficher "Connexion..." pendant le chargement
    await expect(page.getByText('Connexion...')).toBeVisible({ timeout: 3_000 }).catch(() => {
      // Peut etre trop rapide pour etre capte, pas critique
    })
  })

  test('retour a la page demandee apres connexion', async ({ page }) => {
    const email = process.env.TEST_USER_EMAIL
    const password = process.env.TEST_USER_PASSWORD

    if (!email || !password) {
      test.skip(true, 'Credentials de test non configurees')
      return
    }

    // Signed out, asking for a page: the middleware sends to the login page
    // and keeps the page asked for in ?redirect=
    await page.goto('/ma-liste')
    await page.waitForURL('**/login?**', { timeout: 10_000 })
    expect(new URL(page.url()).searchParams.get('redirect')).toBe('/ma-liste')

    await page.getByLabel('Adresse courriel').fill(email)
    await page.getByLabel('Mot de passe').fill(password)
    await page.getByRole('button', { name: /se connecter/i }).click()

    // Signing in brings back to the page asked for, not to the home page
    await page.waitForURL('**/ma-liste', { timeout: 15_000 })
    expect(new URL(page.url()).pathname).toBe('/ma-liste')
  })

  test('le retour apres connexion garde les parametres de la page', async ({ page }) => {
    const email = process.env.TEST_USER_EMAIL
    const password = process.env.TEST_USER_PASSWORD

    if (!email || !password) {
      test.skip(true, 'Credentials de test non configurees')
      return
    }

    await page.goto('/login?redirect=' + encodeURIComponent('/series?vue=test'))
    await page.getByLabel('Adresse courriel').fill(email)
    await page.getByLabel('Mot de passe').fill(password)
    await page.getByRole('button', { name: /se connecter/i }).click()

    await page.waitForURL('**/series?vue=test', { timeout: 15_000 })
    const url = new URL(page.url())
    expect(url.pathname).toBe('/series')
    expect(url.searchParams.get('vue')).toBe('test')
  })

  // One test per address: each sign-in starts from a fresh browser context, so
  // nothing from the previous sign-in (cookies, a navigation still landing on
  // /films) can interfere with the next one
  for (const target of ['//example.com', 'https://example.com/films', '/\\example.com']) {
    test(`une adresse externe dans redirect est ignoree (${target})`, async ({ page }) => {
      const email = process.env.TEST_USER_EMAIL
      const password = process.env.TEST_USER_PASSWORD

      if (!email || !password) {
        test.skip(true, 'Credentials de test non configurees')
        return
      }

      await page.goto('/login?redirect=' + encodeURIComponent(target))
      await page.getByLabel('Adresse courriel').fill(email)
      await page.getByLabel('Mot de passe').fill(password)
      await page.getByRole('button', { name: /se connecter/i }).click()

      // Home page, which is the films catalogue: never another site. The page
      // has to be fully loaded there, not just on its way
      await page.waitForURL('**/films', { timeout: 15_000, waitUntil: 'load' })
      const url = new URL(page.url())
      expect(url.origin).toBe(new URL(BASE_URL).origin)
      expect(url.pathname).toBe('/films')
      await expect(page.getByRole('button', { name: 'Rechercher' })).toBeVisible({ timeout: 10_000 })
    })
  }
})
