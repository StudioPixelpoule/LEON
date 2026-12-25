/**
 * E2E: the admin shell navigation (five entries, address).
 * No entry has sub-tabs left: the former addresses of the Médiathèque
 * (ADMIN-4C) are checked in library-finish.spec.ts, those of Personnes
 * (ADMIN-5) in people.spec.ts.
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
    // The list opens on its title-sentence: its own title is for screen readers (ADMIN-4C: no sub-tabs)
    screens: [{ tab: null, url: /\/admin\?vue=mediatheque$/, heading: 'Médiathèque', region: 'Liste des films', hiddenTitle: true }],
  },
  {
    entry: 'Transcodage',
    screens: [TRANSCODE_SCREEN],
  },
  {
    entry: 'Personnes',
    // A single screen since ADMIN-5, opening on its title-sentence
    screens: [{ tab: null, url: /\/admin\?vue=personnes$/, heading: 'Personnes', region: 'Liste des personnes', hiddenTitle: true }],
  },
  {
    entry: 'Courriel',
    // The Friday digest (COURRIELS-2b), opening on its title-sentence
    screens: [{ tab: null, url: /\/admin\?vue=courriel$/, heading: 'Courriel', hiddenTitle: true }],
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

  test('parcourt les 5 entrees et leurs sous-onglets', async ({ page }) => {
    await openAdmin(page)

    for (const { entry, screens } of ENTRIES) {
      await menuEntry(page, entry).click()
      await expect(menuEntry(page, entry)).toHaveAttribute('aria-current', 'page')
      // Only one entry is announced as the current one
      await expect(menu(page).locator('[aria-current="page"]')).toHaveCount(1)

      // Only an entry with sub-tabs shows them
      const sections = page.getByRole('navigation', { name: `Sections de ${entry}` })
      if (screens.some((screen) => screen.tab)) await expect(sections).toBeVisible()
      else await expect(sections).toHaveCount(0)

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

  test('une adresse ouvre le bon ecran, y compris apres rechargement', async ({ page }) => {
    await openAdmin(page, '/admin?vue=personnes')
    const personnes: ScreenCheck = { tab: null, url: /\/admin\?vue=personnes$/, heading: 'Personnes', region: 'Liste des personnes', hiddenTitle: true }

    await expectScreen(page, personnes)
    await expect(menuEntry(page, 'Personnes')).toHaveAttribute('aria-current', 'page')

    await page.reload()
    await expectScreen(page, personnes)

    const mediatheque: ScreenCheck = { tab: null, url: /\/admin\?vue=mediatheque$/, heading: 'Médiathèque', region: 'Liste des films', hiddenTitle: true }
    await openAdmin(page, '/admin?vue=mediatheque')
    await expectScreen(page, mediatheque)
    await expect(menuEntry(page, 'Médiathèque')).toHaveAttribute('aria-current', 'page')
    await page.reload()
    await expectScreen(page, mediatheque)
  })

  test('une valeur inconnue retombe sur le Tableau de bord', async ({ page }) => {
    for (const address of ['/admin?vue=statistiques', '/admin?vue=mediatheque&onglet=inconnu', '/admin?vue=transcodage&onglet=affiches']) {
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

  // Under 800 px the column becomes a compact bar (MENU-MOBILE)
  test.describe('a 375 px de large', () => {
    const WIDTH = 375
    const HEIGHT = 667
    test.use({ viewport: { width: WIDTH, height: HEIGHT } })

    test('le menu tient sur une ligne, le contenu commence dans le premier ecran', async ({ page }) => {
      await openAdmin(page)
      await expect(menuEntry(page, 'Tableau de bord')).toBeVisible()

      // The five entries sit on one line, each at least 44 px high
      const links = await menu(page).getByRole('link').all()
      expect(links).toHaveLength(5)
      const boxes = []
      for (const link of links) {
        const box = await link.boundingBox()
        expect(box).not.toBeNull()
        boxes.push(box!)
      }
      for (const box of boxes) {
        expect(box.y).toBe(boxes[0].y)
        expect(box.height).toBeGreaterThanOrEqual(44)
      }
      // In reading order, left to right, without overlap
      for (let i = 1; i < boxes.length; i++) {
        expect(boxes[i].x).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width)
      }

      // The active entry is fully on screen, with its signal square
      const dashboard = menuEntry(page, 'Tableau de bord')
      await expect(dashboard).toHaveAttribute('aria-current', 'page')
      await expect(dashboard).toBeInViewport({ ratio: 1 })

      // The dashboard starts in the first screen, well above its middle
      const main = page.getByRole('main')
      const mainBox = await main.boundingBox()
      expect(mainBox).not.toBeNull()
      expect(boxes[0].y + boxes[0].height).toBeLessThanOrEqual(mainBox!.y)
      expect(mainBox!.y).toBeLessThan(HEIGHT / 2)
      await expect(main.getByRole('heading', { name: 'Tableau de bord', exact: true }).last()).toBeAttached({ timeout: 15_000 })

      // The way back to the site and the sign-out come after the content (not clicked)
      const back = page.getByRole('link', { name: 'Retour à LEON', exact: true })
      const signOut = page.getByRole('button', { name: 'Se déconnecter', exact: true })
      await expect(back).toHaveCount(1)
      await expect(signOut).toHaveCount(1)
      for (const action of [back, signOut]) {
        await action.scrollIntoViewIfNeeded()
        await expect(action).toBeVisible()
      }
      // Measured in the page, whatever the scroll position
      const pageTop = (locator: typeof main) => locator.evaluate((element) => element.getBoundingClientRect().top + window.scrollY)
      const mainBottom = await main.evaluate((element) => element.getBoundingClientRect().bottom + window.scrollY)
      expect(await pageTop(back)).toBeGreaterThanOrEqual(mainBottom)
      expect(await pageTop(signOut)).toBeGreaterThanOrEqual(mainBottom)

      // The line scrolls by itself; the page gets no horizontal overflow
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
    })

    test('la rubrique active est visible au chargement, meme au bout de la ligne', async ({ page }) => {
      await openAdmin(page, '/admin?vue=courriel')

      const courriel = menuEntry(page, 'Courriel')
      await expect(courriel).toHaveAttribute('aria-current', 'page')
      // Brought into view by the shell: the last entry does not fit at 375 px otherwise
      await expect(courriel).toBeInViewport({ ratio: 1 })
      const box = await courriel.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(WIDTH)

      // The first entry went out on the left: the line did scroll
      await expect(menuEntry(page, 'Tableau de bord')).not.toBeInViewport({ ratio: 1 })
    })
  })
})
