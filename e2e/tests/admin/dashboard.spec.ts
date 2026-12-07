/**
 * E2E: the admin dashboard (ADMIN-2), with the e2e-admin account.
 *
 * Read-only: the screen is opened, never acted upon. The first tests read the
 * real figures (whatever they are); the last one answers the overview route
 * with fixed figures, so the "À suivre" links and the queue counter can be
 * checked whatever the state of the server.
 */

import { test, expect, type Page } from '@playwright/test'
import path from 'path'

const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')
const COLUMNS = ['Catalogue', 'Place sur le NAS', 'En ce moment', 'Conversion']

async function openAdmin(page: Page, address = '/admin') {
  await page.goto(address)
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur (.env)')
  }
}

function region(page: Page, name: string) {
  return page.getByRole('main').getByRole('region', { name, exact: true })
}

async function expectDashboard(page: Page) {
  await expect(page).toHaveURL(/\/admin$/)
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Tableau de bord' })).toBeAttached()
  // The title-sentence appears once the figures are in
  await expect(page.getByText(/^(Tout va bien\.|.+ demandent? votre attention\.)$/)).toBeVisible({ timeout: 15_000 })
  for (const name of COLUMNS) {
    await expect(region(page, name)).toBeVisible()
  }
  await expect(region(page, 'À suivre').getByRole('listitem').first()).toBeVisible()
}

test.describe('Tableau de bord', () => {
  test.use({ storageState: ADMIN_STATE })

  test('affiche les quatre colonnes et la liste À suivre', async ({ page }) => {
    await openAdmin(page)
    await expectDashboard(page)

    await expect(region(page, 'Catalogue').getByText(/^\d[\d\s ]* films?$/)).toBeVisible()
    await expect(region(page, 'En ce moment').getByText(/^\d+ lectures?$/)).toBeVisible()
    await expect(region(page, 'En ce moment').getByText(/(ont|a) un compte$|^Personne n'a de compte$/)).toBeVisible()
    await expect(region(page, 'Conversion').getByText(/^(Aucune|\d+ en cours)$/)).toBeVisible()
    // The test accounts never count among the people with an account
    const accounts = await region(page, 'En ce moment').getByText(/compte$/).textContent()
    expect(accounts).not.toMatch(/e2e/i)
  })

  test('un rechargement de /admin?vue=tableau-de-bord reste sur le Tableau de bord', async ({ page }) => {
    await openAdmin(page, '/admin?vue=tableau-de-bord')
    await expectDashboard(page)
    await expect(page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Tableau de bord', exact: true }))
      .toHaveAttribute('aria-current', 'page')

    await page.reload()
    await expectDashboard(page)
  })

  test('la route du tableau de bord donne la version et la date de démarrage à la colonne', async ({ page }) => {
    await openAdmin(page)
    await expectDashboard(page)
    const column = page.getByRole('complementary')
    await expect(column.getByText(/^Version \S+$/)).toBeVisible()
    await expect(column.getByText(/^en ligne depuis le \d{1,2} \S+ à \d{1,2} h \d{2}$/)).toBeVisible()
  })

  test('les lignes À suivre mènent à l\'entrée concernée, et la file s\'affiche à côté de Transcodage', async ({ page }) => {
    await page.route('**/api/admin/overview', (route) => route.fulfill({
      json: {
        generatedAt: new Date().toISOString(),
        catalog: { films: 522, series: 42, episodes: 2181, pendingConversion: 0 },
        volume: null,
        watching: { activeViewers: 0, accounts: 5 },
        transcode: { active: 1, pending: 12, failed: 1, queueSize: 13, current: { title: 'Dune (2021)', progress: 42 } },
        followUps: [
          { kind: 'pending-requests', tone: 'signal', count: 1 },
          { kind: 'failed-conversions', tone: 'signal', count: 1 },
          { kind: 'conversion-running', tone: 'neutral', title: 'Dune (2021)', progress: 42 },
        ],
        attentionCount: 2,
        build: { version: 'a1b2c3d4e5f6', startedAt: new Date().toISOString() },
      },
    }))

    await openAdmin(page)
    await expect(page.getByText('Deux choses demandent votre attention.')).toBeVisible({ timeout: 15_000 })
    await expect(region(page, 'Place sur le NAS').getByText('Indisponible pour le moment')).toBeVisible()

    const transcodage = page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Transcodage', exact: true })
    await expect(transcodage).toContainText('13')
    await expect(page.getByRole('complementary').getByText('Version a1b2c3d', { exact: true })).toBeVisible()

    const items = region(page, 'À suivre').getByRole('listitem')
    await expect(items).toHaveCount(3)
    await items.filter({ hasText: '1 demande de film en attente' }).getByRole('link', { name: 'Ouvrir la médiathèque' }).click()
    await expect(page).toHaveURL(/\/admin\?vue=mediatheque&onglet=bibliotheque#demandes$/)

    await page.goBack()
    await expect(items).toHaveCount(3)
    await items.filter({ hasText: 'Dune (2021)' }).getByRole('link', { name: 'Voir la file' }).click()
    await expect(page).toHaveURL(/\/admin\?vue=transcodage$/)
  })

  test.describe('a 390 px de large', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('les colonnes passent les unes sous les autres sans deborder', async ({ page }) => {
      await openAdmin(page)
      await expectDashboard(page)

      const boxes = []
      for (const name of COLUMNS) {
        const box = await region(page, name).boundingBox()
        expect(box).not.toBeNull()
        expect(box!.x).toBeGreaterThanOrEqual(0)
        expect(box!.x + box!.width).toBeLessThanOrEqual(390)
        boxes.push(box!)
      }
      // One column under the other
      for (let i = 1; i < boxes.length; i++) {
        expect(boxes[i].y).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height - 1)
      }

      const overflow = await page.getByRole('main').evaluate((element) => element.scrollWidth - element.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
    })
  })
})
