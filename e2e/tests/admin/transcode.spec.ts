/**
 * E2E: the admin Transcodage screen (ADMIN-3B), with the e2e-admin account.
 *
 * No test ever starts, pauses, stops or cleans a real conversion: every POST
 * to the conversion routes is answered here and never reaches the server.
 * The first tests read the real state (whatever it is); the others answer the
 * state route with a fixed state, so the buttons can be checked whatever the
 * server is doing.
 */

import { test, expect, type Page, type Request } from '@playwright/test'
import path from 'path'

const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')
const HEADLINE = /^(Une conversion en cours\.|Conversion en pause\.|En pause\s?: quelqu'un regarde un film\.|Aucune conversion en cours\.)$/

const CONVERSION_PATHS = new Set(['/api/transcode', '/api/admin/transcode-queue'])

/** Answers every action sent to the conversion routes, and records it */
async function blockActions(page: Page): Promise<Request[]> {
  const actions: Request[] = []
  await page.route((url) => CONVERSION_PATHS.has(url.pathname), async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fallback()
    actions.push(request)
    return route.fulfill({ json: { success: true, message: 'ok', count: 0, cleaned: [], kept: [] } })
  })
  return actions
}

/** Answers the state route with a fixed state (registered after blockActions, so it wins for GET) */
async function fixedState(page: Page) {
  const queue = Array.from({ length: 12 }, (_, index) => ({ id: `q${index + 1}`, filename: `Film e2e ${index + 1}.mkv`, status: 'pending', progress: 0 }))
  await page.route((url) => url.pathname === '/api/transcode', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({
      json: {
        stats: {
          pendingFiles: 12,
          failedFiles: 2,
          activeCount: 1,
          currentJob: { id: 'job-e2e', filename: 'Film en cours e2e.mkv', progress: 42, estimatedDuration: 6000, currentTime: 2000, speed: 2 },
          isRunning: true,
          isPaused: false,
          suspendedForPlayback: false,
          pauseReason: null,
          watcherActive: true,
        },
        queue,
        completed: [{ id: 'c1', filename: 'Film fini e2e.mkv', startedAt: '2026-12-04T02:52:00Z', completedAt: '2026-12-04T07:17:00Z' }],
        failed: [
          { id: 'f1', filename: 'Echec un.mkv', title: 'Echec un', failedAt: '2026-12-01T10:00:00Z', reason: 'Conversion failed' },
          { id: 'f2', filename: 'Echec deux.mkv', title: 'Echec deux', failedAt: '2026-12-02T10:00:00Z', reason: 'Invalid data found' },
        ],
        watcher: { isWatching: true },
      },
    })
  })
}

async function openTranscode(page: Page) {
  await page.goto('/admin?vue=transcodage')
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur (.env)')
  }
}

function main(page: Page) {
  return page.getByRole('main')
}

async function expectTranscodeScreen(page: Page) {
  await expect(page).toHaveURL(/\/admin\?vue=transcodage$/)
  await expect(main(page).getByRole('heading', { level: 1, name: 'Transcodage' })).toBeAttached()
  await expect(main(page).getByText(HEADLINE)).toBeVisible({ timeout: 15_000 })
  await expect(main(page).getByRole('region', { name: 'Conversion en cours' })).toBeVisible()
  await expect(main(page).getByRole('region', { name: "File d'attente" })).toBeVisible()
  await expect(main(page).getByRole('region', { name: 'Rarement utile' })).toBeVisible()
  // The search for new files moved to the Médiathèque (« Rechercher les fichiers oubliés »)
  await expect(main(page).getByRole('button', { name: 'Rechercher de nouveaux fichiers' })).toHaveCount(0)
}

test.describe('Transcodage', () => {
  test.use({ storageState: ADMIN_STATE })

  test('l\'écran s\'affiche avec l\'état réel du service', async ({ page }) => {
    const actions = await blockActions(page)
    await openTranscode(page)
    await expectTranscodeScreen(page)
    await expect(main(page).getByText(/attend(ent)? (son|leur) tour, (aucun échec|.+ échecs?)\.$/)).toBeVisible()
    expect(actions).toHaveLength(0)
  })

  test('un rechargement de /admin?vue=transcodage reste sur l\'écran', async ({ page }) => {
    const actions = await blockActions(page)
    await openTranscode(page)
    await expectTranscodeScreen(page)
    await expect(page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Transcodage', exact: true }))
      .toHaveAttribute('aria-current', 'page')

    await page.reload()
    await expectTranscodeScreen(page)
    expect(actions).toHaveLength(0)
  })

  test('boutons, confirmation d\'Arrêter, échecs et file, sans rien envoyer au serveur', async ({ page }) => {
    const actions = await blockActions(page)
    await fixedState(page)
    await openTranscode(page)

    await expect(main(page).getByText('Une conversion en cours.')).toBeVisible({ timeout: 15_000 })
    await expect(main(page).getByText('Douze films attendent leur tour, deux échecs.')).toBeVisible()
    // The menu counter agrees with the screen: 1 in progress + 12 waiting
    await expect(page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Transcodage', exact: true }))
      .toContainText('13')

    const current = main(page).getByRole('region', { name: 'Conversion en cours' })
    await expect(current.getByText('Film en cours e2e')).toBeVisible()
    await expect(current.getByRole('button', { name: 'Mettre en pause' })).toBeVisible()

    // "Arrêter" asks inside the page; cancelling sends nothing
    await current.getByRole('button', { name: 'Arrêter', exact: true }).click()
    const question = current.getByRole('group', { name: /Arrêter la conversion de Film en cours e2e/ })
    await expect(question).toContainText('Elle repartira de zéro au prochain démarrage.')
    await question.getByRole('button', { name: 'Annuler' }).click()
    await expect(question).toBeHidden()

    const failures = main(page).getByRole('region', { name: 'Échecs' })
    await expect(failures.getByRole('listitem')).toHaveCount(2)
    await expect(failures.getByRole('button', { name: 'Tout effacer' })).toBeVisible()

    const queue = main(page).getByRole('region', { name: "File d'attente" })
    await expect(queue.getByRole('listitem')).toHaveCount(6)
    await expect(queue.getByText('6 films affichés sur 12.')).toBeVisible()
    await queue.getByRole('button', { name: 'Afficher les 6 autres' }).click()
    await expect(queue.getByRole('listitem')).toHaveCount(12)

    await expect(main(page).getByRole('region', { name: 'Terminés récemment' }).getByText('Film fini e2e')).toBeVisible()
    expect(actions).toHaveLength(0)
  })

  test.describe('a 390 px de large', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('l\'écran tient sans déborder et ses boutons font au moins 44 px', async ({ page }) => {
      const actions = await blockActions(page)
      await fixedState(page)
      await openTranscode(page)
      await expect(main(page).getByText('Une conversion en cours.')).toBeVisible({ timeout: 15_000 })

      const overflow = await main(page).evaluate((element) => element.scrollWidth - element.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)

      const buttons = main(page).getByRole('button')
      const count = await buttons.count()
      expect(count).toBeGreaterThan(5)
      for (let index = 0; index < count; index++) {
        const box = await buttons.nth(index).boundingBox()
        expect(box).not.toBeNull()
        expect(box!.height).toBeGreaterThanOrEqual(44)
        expect(box!.x + box!.width).toBeLessThanOrEqual(390)
      }
      expect(actions).toHaveLength(0)
    })
  })
})
