/**
 * Setup global : authentification persistee pour tous les tests
 * Se connecte avec un compte user et un compte admin,
 * sauvegarde les cookies dans .auth/
 */

import { test as setup, expect, type Page } from '@playwright/test'
import path from 'path'

const USER_FILE = path.resolve(__dirname, '.auth/user.json')
const ADMIN_FILE = path.resolve(__dirname, '.auth/admin.json')

/**
 * On the Mac with .env.test-db.local (see playwright.config.ts), the browser
 * must only talk to the test database LEON-test: a Next.js build still holding
 * the production address would fail here, before any test.
 */
function watchDatabaseHosts(page: Page): () => void {
  const expectedHost = process.env.E2E_TEST_DATABASE_HOST
  const hosts = new Set<string>()
  page.on('request', request => {
    const host = new URL(request.url()).host
    if (host.endsWith('.supabase.co')) hosts.add(host)
  })
  return () => {
    if (!expectedHost) return
    expect(hosts.size, 'the browser called no Supabase database').toBeGreaterThan(0)
    expect([...hosts], 'the browser must only call the test database LEON-test').toEqual([expectedHost])
  }
}

setup('authentification utilisateur', async ({ page }) => {
  const email = process.env.TEST_USER_EMAIL
  const password = process.env.TEST_USER_PASSWORD

  if (!email || !password) {
    throw new Error('TEST_USER_EMAIL et TEST_USER_PASSWORD requis dans .env.test')
  }

  const checkDatabaseHosts = watchDatabaseHosts(page)
  await page.goto('/login')
  await page.getByLabel('Adresse courriel').fill(email)
  await page.getByLabel('Mot de passe').fill(password)
  await page.getByRole('button', { name: /se connecter/i }).click()

  // Attendre la redirection vers /films
  await page.waitForURL('**/films', { timeout: 15_000 })
  await expect(page).toHaveURL(/\/films/)

  checkDatabaseHosts()
  await page.context().storageState({ path: USER_FILE })
})

setup('authentification admin', async ({ page }) => {
  const email = process.env.TEST_ADMIN_EMAIL
  const password = process.env.TEST_ADMIN_PASSWORD

  if (!email || !password) {
    throw new Error('TEST_ADMIN_EMAIL et TEST_ADMIN_PASSWORD requis dans .env.test')
  }

  const checkDatabaseHosts = watchDatabaseHosts(page)
  await page.goto('/login')
  await page.getByLabel('Adresse courriel').fill(email)
  await page.getByLabel('Mot de passe').fill(password)
  await page.getByRole('button', { name: /se connecter/i }).click()

  await page.waitForURL('**/films', { timeout: 15_000 })
  await expect(page).toHaveURL(/\/films/)

  checkDatabaseHosts()
  await page.context().storageState({ path: ADMIN_FILE })
})
