/**
 * Tests E2E : Acces et protection de l'interface admin
 * Prerequis : TEST_ADMIN_EMAIL dans .env.test doit correspondre a ADMIN_EMAILS dans .env
 */

import { test, expect } from '@playwright/test'
import path from 'path'

const USER_STATE = path.resolve(__dirname, '../../.auth/user.json')
const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')

test.describe('Acces admin - utilisateur standard', () => {
  test.use({ storageState: USER_STATE })

  test('un non-admin est redirige vers /films', async ({ page }) => {
    await page.goto('/admin')
    await page.waitForURL('**/films', { timeout: 10_000 })
    await expect(page).toHaveURL(/\/films/)
  })
})

test.describe('Acces admin - administrateur', () => {
  test.use({ storageState: ADMIN_STATE })

  test('un admin accede a l\'interface', async ({ page }) => {
    await page.goto('/admin')
    await page.waitForLoadState('networkidle')

    // Verifier que l'admin n'est PAS redirige
    const url = page.url()
    if (url.includes('/films') || url.includes('/login')) {
      throw new Error(
        `L'admin a ete redirige vers ${url}. ` +
        `Verifiez que TEST_ADMIN_EMAIL dans .env.test correspond a ADMIN_EMAILS dans .env`
      )
    }

    await expect(page).toHaveURL(/\/admin/)
  })

  test('les onglets principaux sont visibles', async ({ page }) => {
    await page.goto('/admin')
    await page.waitForLoadState('networkidle')

    if (!page.url().includes('/admin')) {
      throw new Error(
        'Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur'
      )
    }

    // The four entries of the admin menu
    const menu = page.getByRole('navigation', { name: 'Administration' })
    const entries = ['Tableau de bord', 'Médiathèque', 'Transcodage', 'Personnes']

    for (const entryName of entries) {
      const entry = menu.getByRole('link', { name: entryName, exact: true })
      await expect(entry).toBeVisible({ timeout: 10_000 })
    }

    // The statistics screen was removed from the menu
    await expect(menu.getByText('Statistiques', { exact: false })).toHaveCount(0)

    // Mediatheque opens its screen directly (no sub-tabs since ADMIN-4C), scan included
    await menu.getByRole('link', { name: 'Médiathèque', exact: true }).click()
    await expect(page).toHaveURL(/\/admin\?vue=mediatheque$/)
    await expect(page.getByRole('navigation', { name: 'Sections de Médiathèque' })).toHaveCount(0)
    await expect(page.getByRole('main').getByRole('button', { name: 'Scanner les dossiers' })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('main').getByRole('region', { name: 'Liste des films' })).toBeVisible({ timeout: 10_000 })
  })

  test('navigation entre les onglets fonctionne', async ({ page }) => {
    await page.goto('/admin')
    await page.waitForLoadState('networkidle')

    if (!page.url().includes('/admin')) {
      throw new Error(
        'Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur'
      )
    }

    // Open Mediatheque, then Personnes and its Activite sub-tab
    const menu = page.getByRole('navigation', { name: 'Administration' })
    await menu.getByRole('link', { name: 'Médiathèque', exact: true }).click()
    await expect(page).toHaveURL(/\/admin\?vue=mediatheque$/)
    await menu.getByRole('link', { name: 'Personnes', exact: true }).click()
    const subTabs = page.getByRole('navigation', { name: 'Sections de Personnes' })
    await subTabs.getByRole('link', { name: 'Activité', exact: true }).click()
    await expect(page).toHaveURL(/\/admin\?vue=personnes&onglet=activite$/)

    // Pas de crash
    await expect(page.locator('body')).toBeVisible()
  })
})
