/**
 * Tests E2E : Scan des medias (admin)
 *
 * The former Scanner sub-tab is gone (ADMIN-4C): « Rechercher les fichiers
 * oubliés » sits at the top of the Médiathèque, the clean-up of films whose
 * file disappeared in its « Rarement utile » line. Nothing is ever clicked
 * that would look for files or remove: library.spec.ts and
 * library-finish.spec.ts try those actions with their requests answered by
 * the test.
 */

import { test, expect, type Page } from '@playwright/test'
import path from 'path'

const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')

function main(page: Page) {
  return page.getByRole('main')
}

test.describe('Scan admin', () => {
  test.use({ storageState: ADMIN_STATE })

  test.beforeEach(async ({ page }) => {
    await page.goto('/admin')
    await page.waitForLoadState('networkidle')

    // Verifier l'acces admin
    if (!page.url().includes('/admin')) {
      throw new Error(
        'Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur (.env)'
      )
    }

    // Naviguer vers Mediatheque : l'ecran s'ouvre directement
    await page.getByRole('navigation', { name: 'Administration' })
      .getByRole('link', { name: 'Médiathèque', exact: true }).click()
    await expect(page).toHaveURL(/\/admin\?vue=mediatheque$/)
  })

  test('bouton « Rechercher les fichiers oubliés » present, avec sa ligne d\'explication', async ({ page }) => {
    const catchUp = main(page).getByRole('button', { name: 'Rechercher les fichiers oubliés', exact: true })
    await expect(catchUp).toBeVisible({ timeout: 10_000 })
    await expect(catchUp).toBeEnabled()
    await expect(catchUp).toHaveAccessibleDescription(
      'Ajoute les films et épisodes oubliés et les met en conversion. Ne retire jamais rien.'
    )
    // The former « Scanner les dossiers » is gone
    await expect(main(page).getByRole('button', { name: 'Scanner les dossiers' })).toHaveCount(0)
  })

  test('le nettoyage des films disparus est dans « Rarement utile »', async ({ page }) => {
    const rarely = main(page).getByRole('region', { name: 'Rarement utile', exact: true })
    await expect(rarely).toBeVisible({ timeout: 10_000 })
    const cleanup = rarely.getByRole('button', { name: 'Retirer les films disparus', exact: true })
    await expect(cleanup).toBeVisible()
    // Closed until asked: nothing is previewed or removed by opening the screen
    await expect(cleanup).toHaveAttribute('aria-expanded', 'false')
  })
})
