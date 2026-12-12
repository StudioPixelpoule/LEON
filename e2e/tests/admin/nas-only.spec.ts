/**
 * E2E: outside the NAS, the admin actions that start heavy work or read,
 * write or erase files of the NAS are refused (ADMIN-NAS-SEUL,
 * lib/nas-only.ts), with the e2e-admin account.
 *
 * The test servers are not LEON of the NAS (LEON_BACKGROUND_JOBS is not
 * « on »), so the requests really reach the server and are refused there.
 * Each one carries a body that would do nothing even if it got through (an
 * unknown action, no id, an id that does not exist), except « Rechercher les
 * fichiers oubliés », which has no such body: it adds, never removes, and
 * the test server has no media folder.
 * The screens are then checked to show the refusal where they show errors.
 */

import { test, expect, type Page } from '@playwright/test'
import path from 'path'

const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')
const MESSAGE = 'Cette action ne fonctionne que sur le LEON du NAS.'
const NAS_ONLY = { success: false, error: MESSAGE, code: 'nas-only' }
const NOWHERE = '00000000-0000-4000-8000-00000000e2e0'

interface Call {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  url: string
  data?: unknown
}

const REFUSED: Call[] = [
  { method: 'POST', url: '/api/admin/catch-up' },
  { method: 'POST', url: '/api/transcode', data: { action: 'e2e-nothing' } },
  { method: 'DELETE', url: '/api/transcode' },
  { method: 'POST', url: '/api/admin/transcode-queue', data: { action: 'e2e-nothing' } },
  { method: 'GET', url: '/api/admin/cleanup-missing' },
  { method: 'POST', url: '/api/admin/cleanup-missing', data: {} },
  { method: 'POST', url: '/api/import', data: { mode: 'e2e-nothing' } },
  { method: 'GET', url: `/api/admin/delete-media?id=${NOWHERE}&type=movie` },
  { method: 'DELETE', url: '/api/admin/delete-media' },
  { method: 'GET', url: '/api/admin/uploads' },
  { method: 'POST', url: '/api/admin/uploads', data: {} },
  { method: 'GET', url: `/api/admin/uploads/${NOWHERE}` },
  { method: 'PUT', url: `/api/admin/uploads/${NOWHERE}` },
  { method: 'DELETE', url: `/api/admin/uploads/${NOWHERE}` },
  { method: 'POST', url: `/api/admin/uploads/${NOWHERE}/complete` },
  { method: 'POST', url: '/api/admin/uploads/present', data: { files: [] } },
  { method: 'GET', url: '/api/admin/uploads/destinations' },
  { method: 'POST', url: '/api/subtitles/download', data: {} },
]

/** Readings, allowed everywhere */
const ALLOWED = ['/api/transcode?quick=true', '/api/admin/transcode-queue', '/api/admin/catch-up', '/api/admin/overview']

async function openAdmin(page: Page, view: string) {
  await page.goto(`/admin?vue=${view}`)
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur (.env)')
  }
}

test.describe('Actions réservées au LEON du NAS', () => {
  test.use({ storageState: ADMIN_STATE })

  for (const call of REFUSED) {
    test(`${call.method} ${call.url.split('?')[0]} est refusé hors du NAS`, async ({ page }) => {
      const response = await page.request.fetch(call.url, { method: call.method, data: call.data, failOnStatusCode: false })
      expect(response.status(), await response.text()).toBe(503)
      expect(await response.json()).toEqual(NAS_ONLY)
    })
  }

  for (const url of ALLOWED) {
    test(`GET ${url.split('?')[0]} reste lisible`, async ({ page }) => {
      const response = await page.request.get(url)
      expect(response.status(), await response.text()).toBe(200)
    })
  }

  test('« Rechercher les fichiers oubliés » dit le refus sous le bouton', async ({ page }) => {
    await openAdmin(page, 'mediatheque')
    const main = page.getByRole('main')
    await main.getByRole('button', { name: 'Rechercher les fichiers oubliés' }).click()
    await expect(main.getByText(MESSAGE)).toBeVisible()
    await expect(main.getByRole('button', { name: 'Rechercher les fichiers oubliés' })).toBeEnabled()
  })

  test('« Ajouter » dit le refus une fois, sur ses deux voies', async ({ page }) => {
    await openAdmin(page, 'mediatheque')
    const main = page.getByRole('main')
    await main.getByRole('button', { name: 'Ajouter' }).click()
    const panel = main.getByRole('region', { name: 'Ajouter' })
    // Envoyer depuis cet appareil, the way open first
    await expect(panel.getByRole('alert')).toHaveText(MESSAGE)
    await panel.getByRole('button', { name: 'Rattacher un fichier déjà sur le NAS' }).click()
    await expect(panel.getByRole('alert')).toHaveText(MESSAGE)
  })

  test('« Supprimer » montre le refus de son aperçu et ne peut rien supprimer', async ({ page }) => {
    await openAdmin(page, 'mediatheque')
    const films = page.getByRole('main').getByRole('region', { name: 'Liste des films' })
    const first = films.getByRole('row').nth(1)
    await first.getByRole('button', { name: 'Supprimer' }).click()
    const confirmation = films.getByRole('group', { name: /Confirmer la suppression/ })
    await expect(confirmation.getByText(MESSAGE)).toBeVisible()
    await expect(confirmation.getByRole('button', { name: 'Supprimer' })).toBeDisabled()
    await confirmation.getByRole('button', { name: 'Annuler' }).click()
  })

  test('« Retirer les films disparus » montre le refus de son aperçu', async ({ page }) => {
    await openAdmin(page, 'mediatheque')
    const rarely = page.getByRole('main').getByRole('region', { name: 'Rarement utile' })
    await rarely.getByRole('button', { name: 'Retirer les films disparus' }).click()
    await expect(rarely.getByRole('alert')).toHaveText(MESSAGE)
    await expect(rarely.getByRole('button', { name: /^Retirer \d/ })).toHaveCount(0)
  })

  test('Transcodage : une action dit le refus dans sa notification', async ({ page }) => {
    await openAdmin(page, 'transcodage')
    const main = page.getByRole('main')
    const watcher = main.getByRole('button', { name: /(Activer|Désactiver) la surveillance des dossiers/ })
    await watcher.click()
    await expect(page.getByText(MESSAGE)).toBeVisible()
    await expect(page.getByText('La surveillance des dossiers n\'a pas pu être changée')).toBeVisible()
  })
})
