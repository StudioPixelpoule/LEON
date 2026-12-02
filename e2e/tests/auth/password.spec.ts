/**
 * Tests E2E : mot de passe oublie, choix du mot de passe, inscription fermee
 *
 * Aucun courriel reel ne part d'ici : l'appel d'envoi est intercepte dans le
 * navigateur et n'atteint jamais le serveur. Le parcours complet (courriel
 * recu, lien, nouveau mot de passe) ne peut pas etre teste automatiquement.
 */

import { test, expect } from '@playwright/test'

// Next.js adds its own role="alert" element (route announcer): target ours by class
const ERROR = '[role="alert"][class*="error"]'
const SENT_MESSAGE = 'Si un compte existe pour cette adresse, un courriel vient de partir.'

test.describe('Inscription fermee', () => {
  test('/register redirige vers /login', async ({ page }) => {
    await page.goto('/register')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible()
  })

  test('l\'ecran de connexion ne propose plus de creer un compte', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible()
    await expect(page.getByText(/créer un compte/i)).toHaveCount(0)
    await expect(page.getByText(/pas encore de compte/i)).toHaveCount(0)
    await expect(page.locator('a[href="/register"]')).toHaveCount(0)
  })
})

test.describe('Mot de passe oublie', () => {
  test('le lien de l\'ecran de connexion mene au formulaire', async ({ page }) => {
    await page.goto('/login')
    await page.getByRole('link', { name: /mot de passe oublié/i }).click()

    await expect(page).toHaveURL(/\/mot-de-passe-oublie$/)
    await expect(page.getByRole('heading', { name: 'Mot de passe oublié' })).toBeVisible()
    await expect(page.getByLabel('Adresse courriel')).toBeVisible()
  })

  test('le formulaire envoie la demande (interceptee) et affiche la reponse neutre', async ({ page }) => {
    const requests: Array<{ method: string; body: unknown }> = []
    // Intercepted before the page is opened: the request never reaches LEON
    await page.route('**/api/auth/forgot-password', async (route) => {
      requests.push({ method: route.request().method(), body: route.request().postDataJSON() })
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, message: SENT_MESSAGE }),
      })
    })

    await page.goto('/mot-de-passe-oublie')
    await page.getByLabel('Adresse courriel').fill('personne@example.com')
    await page.getByRole('button', { name: /recevoir le lien/i }).click()

    await expect(page.getByText(SENT_MESSAGE)).toBeVisible()
    expect(requests).toEqual([{ method: 'POST', body: { email: 'personne@example.com' } }])
    // The form is gone: no second send by mistake
    await expect(page.getByRole('button', { name: /recevoir le lien/i })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /retour à la connexion/i })).toBeVisible()
  })

  test('une erreur du serveur est affichee (envoi intercepte)', async ({ page }) => {
    await page.route('**/api/auth/forgot-password', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Trop de demandes. Réessayez dans quelques minutes.' }),
      })
    )

    await page.goto('/mot-de-passe-oublie')
    await page.getByLabel('Adresse courriel').fill('personne@example.com')
    await page.getByRole('button', { name: /recevoir le lien/i }).click()

    await expect(page.locator(ERROR)).toContainText('Trop de demandes')
  })

  test('utilisable au clavier', async ({ page }) => {
    await page.route('**/api/auth/forgot-password', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, message: SENT_MESSAGE }),
      })
    )

    await page.goto('/mot-de-passe-oublie')
    await expect(page.getByLabel('Adresse courriel')).toBeFocused()
    await page.keyboard.type('personne@example.com')
    await page.keyboard.press('Enter')

    await expect(page.getByText(SENT_MESSAGE)).toBeVisible()
  })
})

test.describe('Choix du mot de passe', () => {
  test('sans jeton : message clair et lien vers Mot de passe oublie', async ({ page }) => {
    await page.goto('/choisir-mot-de-passe')

    await expect(page.getByRole('heading', { name: 'Choisissez votre mot de passe' })).toBeVisible()
    await expect(page.locator(ERROR)).toContainText(/expiré|valide/)
    await expect(page.getByLabel('Mot de passe', { exact: true })).toHaveCount(0)

    await page.getByRole('link', { name: 'Mot de passe oublié' }).click()
    await expect(page).toHaveURL(/\/mot-de-passe-oublie$/)
  })

  test('type de lien inconnu : meme message', async ({ page }) => {
    await page.goto('/choisir-mot-de-passe?token_hash=abc&type=magiclink')
    await expect(page.locator(ERROR)).toContainText(/expiré|valide/)
  })

  test('le chargement de la page ne verifie pas le jeton et le retire de l\'adresse', async ({ page }) => {
    let calls = 0
    await page.route('**/api/auth/set-password', (route) => {
      calls += 1
      return route.abort()
    })

    await page.goto('/choisir-mot-de-passe?token_hash=jeton-de-test-invalide&type=recovery')

    await expect(page.getByLabel('Mot de passe', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Confirmez le mot de passe')).toBeVisible()
    await expect(page).toHaveURL(/\/choisir-mot-de-passe$/)
    expect(calls).toBe(0)
  })

  test('mots de passe differents ou trop courts : erreur sans appel au serveur', async ({ page }) => {
    let calls = 0
    await page.route('**/api/auth/set-password', (route) => {
      calls += 1
      return route.abort()
    })

    await page.goto('/choisir-mot-de-passe?token_hash=jeton-de-test-invalide&type=invite')

    await page.getByLabel('Mot de passe', { exact: true }).fill('1234567')
    await page.getByLabel('Confirmez le mot de passe').fill('1234567')
    await page.getByRole('button', { name: /enregistrer/i }).click()
    await expect(page.locator(ERROR)).toContainText('au moins 8 caractères')

    await page.getByLabel('Mot de passe', { exact: true }).fill('motdepasse-un')
    await page.getByLabel('Confirmez le mot de passe').fill('motdepasse-deux')
    await page.getByRole('button', { name: /enregistrer/i }).click()
    await expect(page.locator(ERROR)).toContainText('pas identiques')

    expect(calls).toBe(0)
  })

  test('afficher ou masquer les mots de passe', async ({ page }) => {
    await page.goto('/choisir-mot-de-passe?token_hash=jeton-de-test-invalide&type=recovery')

    const password = page.getByLabel('Mot de passe', { exact: true })
    const confirmation = page.getByLabel('Confirmez le mot de passe')
    await expect(password).toHaveAttribute('type', 'password')

    await page.getByRole('button', { name: 'Afficher les mots de passe' }).click()
    await expect(password).toHaveAttribute('type', 'text')
    await expect(confirmation).toHaveAttribute('type', 'text')

    await page.getByRole('button', { name: 'Masquer les mots de passe' }).click()
    await expect(password).toHaveAttribute('type', 'password')
    await expect(confirmation).toHaveAttribute('type', 'password')
  })

  // Real call to the server: a made-up token is refused, nothing is changed
  test('jeton invalide : message clair et lien vers Mot de passe oublie', async ({ page }) => {
    await page.goto('/choisir-mot-de-passe?token_hash=jeton-de-test-invalide&type=recovery')

    await page.getByLabel('Mot de passe', { exact: true }).fill('un-mot-de-passe-de-test')
    await page.getByLabel('Confirmez le mot de passe').fill('un-mot-de-passe-de-test')
    await page.getByRole('button', { name: /enregistrer/i }).click()

    await expect(page.locator(ERROR)).toContainText(/expiré/, { timeout: 15_000 })
    await expect(page.getByLabel('Mot de passe', { exact: true })).toHaveCount(0)
    await expect(page).toHaveURL(/\/choisir-mot-de-passe$/)

    await page.getByRole('link', { name: 'Mot de passe oublié' }).click()
    await expect(page).toHaveURL(/\/mot-de-passe-oublie$/)
  })
})
