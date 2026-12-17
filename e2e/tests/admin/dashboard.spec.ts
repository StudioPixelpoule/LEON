/**
 * E2E: the admin dashboard (ADMIN-2), with the e2e-admin account.
 *
 * Read-only: the screen is opened, never acted upon. The first tests read the
 * real figures (whatever they are); the others answer the overview route
 * with fixed figures, so the "À suivre" links, the queue counter and the
 * error messages seen by members (ALERTES-3) can be checked whatever the
 * state of the server. « Réglé » is answered here and never reaches the
 * server.
 */

import { test, expect, type Page } from '@playwright/test'
import path from 'path'

const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')
const COLUMNS = ['Catalogue', 'Place sur le NAS', 'En ce moment', 'Conversion']
const INCIDENTS = 'Messages d’erreur vus par les membres'
const DUNE_ID = '11111111-1111-4111-8111-111111111111'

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
  await expect(region(page, INCIDENTS).getByRole('listitem').first()).toBeVisible()
}

/** Overview answer with fixed figures, and the given groups of incidents */
function fixedOverview(groups: unknown[]) {
  return {
    generatedAt: new Date().toISOString(),
    catalog: { films: 522, series: 42, episodes: 2181, pendingConversion: 0 },
    volume: null,
    watching: { activeViewers: 0, accounts: 5 },
    transcode: { active: 0, pending: 0, failed: 0, queueSize: 0, current: null },
    followUps: [],
    incidents: { groups, complete: true },
    attentionCount: groups.length,
    build: { version: 'a1b2c3d4e5f6', startedAt: new Date().toISOString() },
  }
}

const DUNE_GROUP = {
  kind: 'playback_start',
  titleKey: `film:${DUNE_ID}`,
  titleLabel: 'Dune',
  sheet: { kind: 'film', id: DUNE_ID },
  count: 3,
  members: 2,
  lastAt: '2026-12-16T19:32:10.123456+00:00',
  lastDetail: 'manifestLoadError 404',
  lastId: 42,
}

const PAGE_GROUP = {
  kind: 'page',
  titleKey: '',
  titleLabel: null,
  sheet: null,
  count: 1,
  members: 1,
  lastAt: '2026-12-16T15:00:00+00:00',
  lastDetail: null,
  lastId: 12,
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
    await expect(page).toHaveURL(/\/admin\?vue=mediatheque#demandes$/)

    await page.goBack()
    await expect(items).toHaveCount(3)
    await items.filter({ hasText: 'Dune (2021)' }).getByRole('link', { name: 'Voir la file' }).click()
    await expect(page).toHaveURL(/\/admin\?vue=transcodage$/)
  })

  test('les messages d\'erreur vus par les membres : une ligne par titre et problème, « Réglé » règle le groupe', async ({ page }) => {
    let groups: unknown[] = [DUNE_GROUP, PAGE_GROUP]
    await page.route('**/api/admin/overview', (route) => route.fulfill({ json: fixedOverview(groups) }))
    const resolved: unknown[] = []
    await page.route('**/api/admin/incidents/resolve', async (route) => {
      resolved.push(route.request().postDataJSON())
      groups = [PAGE_GROUP]
      await route.fulfill({ json: { success: true, resolved: 3 } })
    })

    await openAdmin(page)
    await expect(page.getByText('Deux choses demandent votre attention.')).toBeVisible({ timeout: 15_000 })

    const items = region(page, INCIDENTS).getByRole('listitem')
    await expect(items).toHaveCount(2)
    const dune = items.filter({ hasText: 'Dune : la lecture ne démarre pas' })
    await expect(dune.getByText('3 fois, 2 membres, la dernière le 16 décembre 2026 à 14 h 32 (heure de Toronto)')).toBeVisible()
    await expect(dune.getByText('manifestLoadError 404')).toBeVisible()
    await expect(dune.getByRole('link', { name: 'Voir la fiche' })).toHaveAttribute('href', `/films?fiche=${DUNE_ID}`)
    await expect(items.filter({ hasText: 'Une page ne s’affiche pas' })).toHaveCount(1)

    await dune.getByRole('button', { name: /comme réglé$/ }).click()

    await expect(region(page, INCIDENTS).getByRole('status')).toHaveText('« Dune : la lecture ne démarre pas » est marqué comme réglé.')
    await expect(items).toHaveCount(1)
    await expect(page.getByText('Une chose demande votre attention.')).toBeVisible()
    expect(resolved).toEqual([{ kind: 'playback_start', titleKey: `film:${DUNE_ID}`, throughId: 42 }])

    // Nothing left: the part says so
    groups = []
    await page.reload()
    await expect(region(page, INCIDENTS).getByRole('listitem')).toHaveText(['Aucun message d’erreur à régler'])
  })

  test('le lien « Voir dans l\'admin » du courriel mène à ces messages', async ({ page }) => {
    await page.route('**/api/admin/overview', (route) => route.fulfill({ json: fixedOverview([DUNE_GROUP]) }))
    await openAdmin(page, '/admin#incidents')
    await expect(page).toHaveURL(/\/admin#incidents$/)
    await expect(page.getByRole('heading', { name: INCIDENTS })).toBeFocused({ timeout: 15_000 })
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
