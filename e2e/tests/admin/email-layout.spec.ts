/**
 * E2E: the layout of the Courriel screen of the admin, with very long titles,
 * on a wide screen, a laptop and a phone.
 *
 * Each line of « Nouveautés », « À découvrir » and the results of the search
 * keeps its title on two lines at most, readable (never one letter per line),
 * beside its poster, with the buttons beside or under it and never over it.
 * The preview of the email fits the window and scrolls inside its frame.
 *
 * As in email-digest.spec.ts, every call of the screen is answered in the
 * browser by a simulated server: nothing reaches LEON, no email leaves.
 */

import { test, expect, type Locator, type Page, type Route } from '@playwright/test'

const SEND_AT = '2026-12-11T22:00:00.000Z'

const JIM = 'Jim Queen à la Recherche de la Chloroqueer'
const YOU_CAN = 'You Can See Everything'
const CHRONICLES = 'Les Chroniques Interminables d\'un Quartier Qui Ne Dort Jamais Vraiment'
const LONGEST = 'Une Série au Titre Particulièrement Long pour Vérifier les Points de Suspension en Fin de Deuxième Ligne, Encore et Encore'

function entry(key: string, title: string, year: number, extra: Record<string, unknown> = {}) {
  const [kind, id] = key.split(':')
  return { key, kind, id, title, year, posterUrl: null, detail: null, pick: false, rating: 7, wide: false, ...extra }
}

// Every kind of detail line, and every set of buttons (« Film de la semaine » and « Reporter » or not)
const ENTRIES = [
  entry('film:jim', JIM, 2026, { wide: true, rating: 8.4 }),
  entry('film:you', YOU_CAN, 2026, { wide: true, carried: true }),
  entry('series:chronicles', CHRONICLES, 2025, { detail: 'Nouvelle série' }),
  entry('episodes:longest', LONGEST, 2019, { detail: 'Saison 1 : 8 nouveaux épisodes', wide: true }),
  entry('film:classic', 'Le Classique Ajouté par Lionel', 1985, { pick: true }),
]

const DISCOVERIES = [
  { kind: 'film', id: 'd1', title: JIM, year: 2026, posterUrl: null },
  { kind: 'series', id: 'd2', title: CHRONICLES, year: 2025, posterUrl: null },
  { kind: 'film', id: 'd3', title: LONGEST, year: 2019, posterUrl: null },
]

const SEARCH_RESULTS = [
  { kind: 'film', id: 's1', title: 'You Can See Everything, la Version Longue Restaurée du Réalisateur', year: 2026, posterUrl: null },
  { kind: 'series', id: 's2', title: LONGEST, year: 2019, posterUrl: null },
]

// A tall email, like the real one: the frame must show it can scroll down to the signature
const PREVIEW_HTML = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Aperçu</title></head>
<body style="margin:0;background:#08090a;color:#d4d4d4;font-family:Arial,sans-serif;">
<div style="width:600px;margin:0 auto;">
<h1 style="height:420px;margin:0;">Salut,</h1>
<h2 style="height:520px;margin:0;">LE FILM DE LA SEMAINE</h2>
<h2 style="height:640px;margin:0;">AUSSI ARRIVÉS CETTE SEMAINE</h2>
<h2 style="height:520px;margin:0;">À DÉCOUVRIR</h2>
<p id="signature" style="margin:0;padding:40px 0;">Bon visionnage, et à vendredi prochain.</p>
</div></body></html>`

function json(route: Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
}

async function openEmail(page: Page) {
  await page.route('**/api/admin/email-digest', (route) => json(route, {
    success: true,
    setup: 'ready',
    now: '2026-12-09T15:00:00.000Z',
    edition: {
      sendAt: SEND_AT,
      status: 'draft',
      adjusted: false,
      note: '',
      entries: ENTRIES,
      discoveries: DISCOVERIES,
      removedCount: 0,
      recipients: 5,
      featured: null,
      postponed: [],
    },
    recent: null,
    pool: DISCOVERIES,
    history: [],
  }))
  await page.route('**/api/admin/email-digest/preview', (route) => json(route, {
    success: true,
    empty: false,
    subject: `Cette semaine sur LEON : 5 nouveautés, dont ${JIM}`,
    html: PREVIEW_HTML,
  }))
  await page.route('**/api/admin/email-digest/search**', (route) => json(route, { success: true, titles: SEARCH_RESULTS }))
  await page.route('**/api/admin/email-digest/send-preview', (route) => route.abort())
  await page.route('**/api/admin/email-test', (route) => route.abort())

  await page.goto('/admin?vue=courriel')
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirected: TEST_ADMIN_EMAIL must be listed in ADMIN_EMAILS of the server')
  }
  await expect(page.getByText('Envoi prévu vendredi 11 décembre à 17 h, à 5 personnes.')).toBeVisible({ timeout: 15_000 })
}

interface Box { x: number; y: number; width: number; height: number }

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/**
 * Each title of the list: two lines at most, a readable width, a line of a
 * reasonable height, and no button over it.
 */
async function expectReadableLines(list: Locator, titles: string[], maxLineHeight: number) {
  await expect(list.getByRole('listitem')).toHaveCount(titles.length)
  for (const text of titles) {
    const title = list.getByText(text, { exact: true })
    const line = title.locator('xpath=ancestor::li[1]')
    const metrics = await title.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return { width: rect.width, height: rect.height, lineHeight: parseFloat(getComputedStyle(element).lineHeight) }
    })
    expect(metrics.height, `« ${text} » : deux lignes au plus`).toBeLessThanOrEqual(metrics.lineHeight * 2 + 1)
    expect(metrics.width, `« ${text} » : une colonne lisible`).toBeGreaterThanOrEqual(150)

    const lineBox = await line.boundingBox()
    expect(lineBox, `« ${text} » : la ligne est affichée`).not.toBeNull()
    expect(lineBox!.height, `« ${text} » : hauteur de la ligne`).toBeLessThan(maxLineHeight)

    const titleBox = (await title.boundingBox())!
    const buttons = line.getByRole('button')
    for (let index = 0; index < await buttons.count(); index++) {
      const button = buttons.nth(index)
      // A search result is itself the button that holds the title
      if (await button.evaluate((element, inner) => element.contains(inner), await title.elementHandle())) continue
      const buttonBox = (await button.boundingBox())!
      expect(overlaps(titleBox, buttonBox), `« ${text} » : le bouton ${await button.textContent()} ne le couvre pas`).toBe(false)
    }
  }
}

const SCREENS = [
  // On a computer the buttons sit beside the text or on one row under it; on a
  // phone they take two rows of 44px under a title of two lines
  { name: 'ordinateur large', width: 1920, height: 1080, maxLineHeight: 140 },
  { name: 'portable', width: 1440, height: 900, maxLineHeight: 140 },
  { name: 'téléphone', width: 360, height: 800, maxLineHeight: 180 },
]

for (const screen of SCREENS) {
  test.describe(`Ecran Courriel - mise en page, ${screen.name} (${screen.width} px)`, () => {
    test.use({ viewport: { width: screen.width, height: screen.height } })

    test('les titres tres longs restent lisibles, sur deux lignes au plus', async ({ page }) => {
      await openEmail(page)

      const entries = page.getByRole('list', { name: 'Nouveautés du résumé, dans l\'ordre' })
      await expectReadableLines(entries, ENTRIES.map((item) => `${item.title} (${item.year})`), screen.maxLineHeight)
      // The detail lines stay under the title
      await expect(entries.getByRole('listitem').nth(1)).toContainText('Reporté de la semaine dernière')
      await expect(entries.getByRole('listitem').nth(3)).toContainText('Saison 1 : 8 nouveaux épisodes')

      const discoveries = page.getByRole('list', { name: 'Titres à découvrir' })
      await expectReadableLines(discoveries, DISCOVERIES.map((item) => `${item.title} (${item.year})`), screen.maxLineHeight)

      // The whole title stays available, in the tooltip and for screen readers
      await expect(entries.getByText(`${LONGEST} (2019)`, { exact: true })).toHaveAttribute('title', `${LONGEST} (2019)`)

      await page.getByRole('button', { name: 'Ajouter un titre' }).click()
      await page.getByLabel('Ajouter un titre du catalogue').fill('long')
      const results = page.getByRole('list', { name: 'Résultats' })
      await expectReadableLines(results, SEARCH_RESULTS.map((item) => `${item.title} (${item.year})`), screen.maxLineHeight)
    })

    test('l\'apercu tient dans la fenetre et defile jusqu\'a la signature', async ({ page }) => {
      await openEmail(page)
      const frame = page.locator('iframe[title="Aperçu du courriel"]')
      const email = page.frameLocator('iframe[title="Aperçu du courriel"]')
      await expect(email.locator('#signature')).toBeAttached()
      // Still an empty sandbox
      await expect(frame).toHaveAttribute('sandbox', '')
      await expect(frame).toHaveAccessibleDescription('Le courriel défile dans le cadre, jusqu\'à sa signature.')

      // The frame fits the window: its bottom edge is never out of sight
      await frame.scrollIntoViewIfNeeded()
      const box = (await frame.boundingBox())!
      expect(box.height).toBeLessThanOrEqual(screen.height)
      expect(box.height).toBeGreaterThanOrEqual(400)

      // The email scrolls inside the frame, its scrollbar always shown, down to the signature
      const scrolling = await email.locator('html').evaluate((root) => ({
        overflowY: getComputedStyle(root).overflowY,
        scrollable: root.scrollHeight > root.clientHeight,
      }))
      expect(scrolling).toEqual({ overflowY: 'scroll', scrollable: true })
      await email.locator('#signature').scrollIntoViewIfNeeded()
      await expect(email.locator('#signature')).toBeInViewport()
    })
  })
}
