/**
 * E2E: the admin shell navigation (four entries, temporary sub-tabs, address).
 *
 * Only reads: every screen is opened, nothing is clicked inside the views.
 * The dashboard links (« À suivre ») are checked in dashboard.spec.ts.
 *
 * « Se déconnecter » is never clicked here: a real sign-out invalidates the
 * Supabase sessions every admin test shares (see auth-logout in
 * playwright.config.ts). The shell unit test checks it calls AuthContext.
 */

import { test, expect, type Page } from '@playwright/test'
import path from 'path'

const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')

interface ScreenCheck {
  /** Label of the sub-tab (null for an entry without sub-tabs) */
  tab: string | null
  /** Address of the screen */
  url: RegExp
  /** Heading the view shows */
  heading: string | RegExp
  /** Region the view shows, when its heading alone is not distinctive enough */
  region?: string
  /** The heading is in the page for screen readers only (the view shows a title-sentence) */
  hiddenTitle?: boolean
}

/** The Transcodage screen (ADMIN-3B): its heading and its running-conversion block */
const TRANSCODE_SCREEN: ScreenCheck = {
  tab: null,
  url: /\/admin\?vue=transcodage$/,
  heading: 'Transcodage',
  region: 'Conversion en cours',
}

const ENTRIES: { entry: string; screens: ScreenCheck[] }[] = [
  {
    entry: 'Tableau de bord',
    screens: [{ tab: null, url: /\/admin$/, heading: 'Tableau de bord' }],
  },
  {
    entry: 'Médiathèque',
    screens: [
      // The list (ADMIN-4A) opens on its title-sentence: the entry title is kept for screen readers
      { tab: 'Bibliothèque', url: /\/admin\?vue=mediatheque&onglet=bibliotheque$/, heading: 'Médiathèque', region: 'Liste des films', hiddenTitle: true },
      { tab: 'Affiches', url: /\/admin\?vue=mediatheque&onglet=affiches$/, heading: 'Gestion des affiches' },
      { tab: 'Génériques', url: /\/admin\?vue=mediatheque&onglet=generiques$/, heading: 'Paramètres des génériques' },
      { tab: 'Demandes', url: /\/admin\?vue=mediatheque&onglet=demandes$/, heading: 'Demandes' },
      { tab: 'Scanner', url: /\/admin\?vue=mediatheque&onglet=scanner$/, heading: 'Scanner les médias' },
    ],
  },
  {
    entry: 'Transcodage',
    screens: [TRANSCODE_SCREEN],
  },
  {
    entry: 'Personnes',
    screens: [
      { tab: 'Utilisateurs', url: /\/admin\?vue=personnes&onglet=utilisateurs$/, heading: /^Utilisateurs( \(\d+\))?$/ },
      { tab: 'Activité', url: /\/admin\?vue=personnes&onglet=activite$/, heading: 'Activité' },
    ],
  },
]

function menu(page: Page) {
  return page.getByRole('navigation', { name: 'Administration' })
}

function menuEntry(page: Page, name: string) {
  return menu(page).getByRole('link', { name, exact: true })
}

function subTab(page: Page, entry: string, name: string) {
  return page.getByRole('navigation', { name: `Sections de ${entry}` }).getByRole('link', { name, exact: true })
}

async function expectScreen(page: Page, screen: ScreenCheck) {
  await expect(page).toHaveURL(screen.url)
  const heading = page.getByRole('main')
    .getByRole('heading', { name: screen.heading, exact: typeof screen.heading === 'string' })
    .last()
  if (screen.hiddenTitle) await expect(heading).toBeAttached({ timeout: 15_000 })
  else await expect(heading).toBeVisible({ timeout: 15_000 })
  if (screen.region) {
    await expect(page.getByRole('main').getByRole('region', { name: screen.region, exact: true })).toBeVisible({ timeout: 15_000 })
  }
}

async function openAdmin(page: Page, address = '/admin') {
  await page.goto(address)
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur (.env)')
  }
}

test.describe('Navigation admin', () => {
  test.use({ storageState: ADMIN_STATE })

  test('parcourt les 4 entrees et leurs sous-onglets', async ({ page }) => {
    await openAdmin(page)

    for (const { entry, screens } of ENTRIES) {
      await menuEntry(page, entry).click()
      await expect(menuEntry(page, entry)).toHaveAttribute('aria-current', 'page')
      // Only one entry is announced as the current one
      await expect(menu(page).locator('[aria-current="page"]')).toHaveCount(1)

      for (const screen of screens) {
        if (screen.tab) {
          await subTab(page, entry, screen.tab).click()
          await expect(subTab(page, entry, screen.tab)).toHaveAttribute('aria-current', 'page')
          const title = page.getByRole('heading', { level: 1, name: entry, exact: true })
          if (screen.hiddenTitle) await expect(title).toBeAttached()
          else await expect(title).toBeVisible()
        }
        await expectScreen(page, screen)
      }
    }

    // The statistics screen is no longer offered
    await expect(menu(page).getByText('Statistiques')).toHaveCount(0)
  })

  test('une adresse avec vue et onglet ouvre le bon ecran, y compris apres rechargement', async ({ page }) => {
    await openAdmin(page, '/admin?vue=mediatheque&onglet=affiches')
    const affiches: ScreenCheck = { tab: 'Affiches', url: /\/admin\?vue=mediatheque&onglet=affiches$/, heading: 'Gestion des affiches' }

    await expectScreen(page, affiches)
    await expect(menuEntry(page, 'Médiathèque')).toHaveAttribute('aria-current', 'page')
    await expect(subTab(page, 'Médiathèque', 'Affiches')).toHaveAttribute('aria-current', 'page')

    await page.reload()
    await expectScreen(page, affiches)
    await expect(subTab(page, 'Médiathèque', 'Affiches')).toHaveAttribute('aria-current', 'page')

    await openAdmin(page, '/admin?vue=personnes&onglet=activite')
    await expectScreen(page, { tab: 'Activité', url: /\/admin\?vue=personnes&onglet=activite$/, heading: 'Activité' })
    await expect(menuEntry(page, 'Personnes')).toHaveAttribute('aria-current', 'page')
    await expect(subTab(page, 'Personnes', 'Activité')).toHaveAttribute('aria-current', 'page')
  })

  test('une valeur inconnue retombe sur le Tableau de bord', async ({ page }) => {
    for (const address of ['/admin?vue=statistiques', '/admin?vue=mediatheque&onglet=inconnu']) {
      await openAdmin(page, address)
      await expectScreen(page, { tab: null, url: /\/admin$/, heading: 'Tableau de bord' })
      await expect(menuEntry(page, 'Tableau de bord')).toHaveAttribute('aria-current', 'page')
    }
  })

  test('le menu est utilisable au clavier, avec un focus visible', async ({ page }) => {
    await openAdmin(page)
    await expect(menuEntry(page, 'Tableau de bord')).toBeVisible()

    const transcodage = menuEntry(page, 'Transcodage')
    let focused = false
    for (let i = 0; i < 8 && !focused; i++) {
      await page.keyboard.press('Tab')
      focused = await transcodage.evaluate((element) => element === document.activeElement)
    }
    expect(focused).toBe(true)
    expect(await transcodage.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe('none')

    await page.keyboard.press('Enter')
    await expectScreen(page, TRANSCODE_SCREEN)
  })

  test('« Retour à LEON » ramene au site', async ({ page }) => {
    await openAdmin(page, '/admin?vue=transcodage')

    const back = page.getByRole('complementary').getByRole('link', { name: 'Retour à LEON', exact: true })
    await expect(back).toBeVisible()
    await expect(page.getByRole('complementary').getByRole('button', { name: 'Se déconnecter', exact: true })).toBeVisible()

    await back.click()
    await page.waitForURL('**/films', { timeout: 15_000 })
    await expect(page).toHaveURL(/\/films$/)
    // Still signed in: the site does not send the admin to the login page
    await expect(page).not.toHaveURL(/\/login/)
  })

  test.describe('a 390 px de large', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('le menu passe au-dessus du contenu et ne deborde pas', async ({ page }) => {
      await openAdmin(page, '/admin?vue=mediatheque&onglet=bibliotheque')
      await expect(menuEntry(page, 'Personnes')).toBeVisible()

      const menuBox = await menu(page).boundingBox()
      const mainBox = await page.getByRole('main').boundingBox()
      expect(menuBox).not.toBeNull()
      expect(mainBox).not.toBeNull()
      // The menu sits above the content
      expect(menuBox!.y + menuBox!.height).toBeLessThanOrEqual(mainBox!.y)

      // Every entry and every sub-tab fits within the screen width
      const links = [
        ...(await menu(page).getByRole('link').all()),
        ...(await page.getByRole('navigation', { name: 'Sections de Médiathèque' }).getByRole('link').all()),
      ]
      expect(links).toHaveLength(9)

      // The way back to the site and the sign-out stay reachable (not clicked)
      const column = page.getByRole('complementary')
      links.push(
        column.getByRole('link', { name: 'Retour à LEON', exact: true }),
        column.getByRole('button', { name: 'Se déconnecter', exact: true }),
      )
      for (const action of links.slice(-2)) await expect(action).toBeVisible()
      for (const link of links) {
        const box = await link.boundingBox()
        expect(box).not.toBeNull()
        expect(box!.x).toBeGreaterThanOrEqual(0)
        expect(box!.x + box!.width).toBeLessThanOrEqual(390)
      }

      // The shell itself adds no horizontal overflow
      const pageHeader = page.getByRole('main').locator('header').first()
      for (const part of [column, pageHeader]) {
        const overflow = await part.evaluate((element) => element.scrollWidth - element.clientWidth)
        expect(overflow).toBeLessThanOrEqual(0)
      }
    })
  })
})
