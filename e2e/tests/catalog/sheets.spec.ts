/**
 * Tests E2E : fiches d'un film et d'une série (FRONT-4)
 * Fenêtre de 1000 px au plus (rayon 10 px) sur un voile noir à 92 % ; titre en
 * Geist 40 px ; « Lire » (ou « Commencer » / « Reprendre » pour une série),
 * « Ma liste » pour un film ; distribution quand le film en a une ; pilules de
 * saisons. Fermeture par le bouton « Fermer », Échap et un clic sur le fond ;
 * la sélection reste dans la fenêtre et revient sur l'affiche d'origine ;
 * rien ne déborde à 360 px.
 *
 * Read only: nothing is written to the database. The catalogue is read with
 * page.request (no browser cache, so never an empty 304 answer).
 */

import { test, expect, type Locator, type Page } from '@playwright/test'

interface CatalogMovie {
  title: string
  movie_cast: Array<{ name: string }> | null
  director: string | { name: string } | null
}

/**
 * Rows whose order does not change while the page is open (« À découvrir » is
 * shuffled again each time the catalogue reloads, so its first card moves).
 */
const STABLE_ROW = { '/films': 'Derniers ajouts', '/series': 'Récemment ajoutées' } as const

const sheet = (page: Page): Locator => page.getByRole('dialog')

/** Opens the page and returns its first poster card in a stable row, pinned by its name */
async function openCatalogue(page: Page, path: keyof typeof STABLE_ROW): Promise<Locator> {
  await page.goto(path)
  const row = page.locator('section').filter({
    has: page.getByRole('heading', { level: 2, name: STABLE_ROW[path], exact: true }),
  })
  const first = row.getByRole('button', { name: /^Lire / }).first()
  await expect(first).toBeVisible({ timeout: 30_000 })
  const label = await first.getAttribute('aria-label')
  return row.locator(`[aria-label=${JSON.stringify(label)}]`).first()
}

/** The selection is back on the poster that opened the sheet (found again by its name if re-rendered) */
async function expectSelectionOn(page: Page, card: Locator) {
  const label = await card.getAttribute('aria-label')
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null))
    .toBe(label)
}

/** Opens the sheet of a card with a click and waits for its title */
async function openSheet(page: Page, card: Locator): Promise<Locator> {
  await card.click()
  const dialog = sheet(page)
  await expect(dialog.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 })
  return dialog
}

/** True while the focused element is inside the sheet */
function focusInSheet(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]')
    return Boolean(dialog && dialog.contains(document.activeElement))
  })
}

/** Nothing sticks out of the screen: page, window, and every block outside the sideways rows */
async function expectNoOverflow(page: Page, width: number) {
  const report = await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement
    const box = dialog.getBoundingClientRect()
    const outside = Array.from(dialog.querySelectorAll<HTMLElement>('h1, h2, p, button, dl'))
      // Season pills and the cast scroll sideways on purpose
      .filter((element) => !element.closest('[aria-label="Distribution"], [aria-label="Saisons"]'))
      .filter((element) => element.getBoundingClientRect().width > 0)
      .filter((element) => {
        const rect = element.getBoundingClientRect()
        return rect.left < -0.5 || rect.right > window.innerWidth + 0.5
      })
      .map((element) => element.textContent?.slice(0, 40))
    return {
      page: document.documentElement.scrollWidth,
      windowLeft: box.left,
      windowWidth: box.width,
      dialogScroll: dialog.scrollWidth - dialog.clientWidth,
      outside,
    }
  })
  expect(report.page).toBeLessThanOrEqual(width)
  // Full screen on phones
  expect(report.windowLeft).toBe(0)
  expect(report.windowWidth).toBe(width)
  expect(report.dialogScroll).toBeLessThanOrEqual(0)
  expect(report.outside).toEqual([])
}

test.describe('Fiche d\'un film', () => {
  test('habillage : fenêtre, voile, titre, « Lire », « Ma liste », son et faits', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const card = await openCatalogue(page, '/films')
    const dialog = await openSheet(page, card)

    const styles = await dialog.evaluate((element) => {
      const frame = getComputedStyle(element)
      const veil = getComputedStyle(element.parentElement as HTMLElement)
      const title = getComputedStyle(element.querySelector('h1') as HTMLElement)
      return {
        width: element.getBoundingClientRect().width,
        radius: frame.borderRadius,
        background: frame.backgroundColor,
        veil: veil.backgroundColor,
        titleSize: title.fontSize,
        titleFont: title.fontFamily,
        titleWeight: title.fontWeight,
      }
    })
    expect(styles.width).toBeLessThanOrEqual(1000)
    expect(styles.radius).toBe('10px')
    expect(styles.background).toBe('rgb(15, 16, 17)')
    expect(styles.veil).toBe('rgba(8, 9, 10, 0.92)')
    expect(styles.titleSize).toBe('40px')
    expect(styles.titleFont).not.toMatch(/archivo/i)
    expect(styles.titleWeight).toBe('510')

    await expect(dialog.getByRole('button', { name: 'Lire', exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Ma liste', exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Fermer', exact: true })).toBeVisible()
    // Year, runtime and rating as on the featured film: « 7,0/10 »
    await expect(dialog.getByText(/^\d,\d\/10$/)).toBeVisible()
  })

  test('« Réalisation » et la distribution du film, quand le catalogue les a', async ({ page }) => {
    const card = await openCatalogue(page, '/films')
    const dialog = await openSheet(page, card)
    const title = ((await dialog.getByRole('heading', { level: 1 }).textContent()) ?? '').trim()

    const response = await page.request.get('/api/media/grouped?type=movie')
    expect(response.status()).toBe(200)
    const body = (await response.json()) as { media: CatalogMovie[] }
    const movie = body.media.find((m) => m.title === title)
    expect(movie, `« ${title} » in the catalogue`).toBeTruthy()

    const castShown = Math.min((movie?.movie_cast ?? []).length, 8)
    const cast = dialog.getByRole('list', { name: 'Distribution' })
    if (castShown > 0) {
      await expect(dialog.getByRole('heading', { level: 2, name: 'Distribution' })).toBeVisible()
      await expect(cast.getByRole('listitem')).toHaveCount(castShown)
      // Round 104px portraits
      const portrait = await cast.getByRole('listitem').first().evaluate((item) => {
        const round = item.firstElementChild as HTMLElement
        const rect = round.getBoundingClientRect()
        return { width: rect.width, height: rect.height, radius: getComputedStyle(round).borderRadius }
      })
      expect(portrait.width).toBe(104)
      expect(portrait.height).toBe(104)
      expect(portrait.radius).toBe('9999px')
    } else {
      await expect(dialog.getByRole('heading', { level: 2, name: 'Distribution' })).toHaveCount(0)
    }

    const director = typeof movie?.director === 'string' ? movie.director : movie?.director?.name
    if (director) {
      // In the credits on the right: a director may also be in the cast
      const credits = dialog.locator('dl')
      await expect(credits.getByText('Réalisation :', { exact: true })).toBeVisible()
      await expect(credits.getByText(director, { exact: true })).toBeVisible()
    }
  })

  test('fermeture par le bouton, par Échap et par un clic sur le fond, sélection rendue à l\'affiche', async ({ page }) => {
    const card = await openCatalogue(page, '/films')

    // « Fermer »
    let dialog = await openSheet(page, card)
    await dialog.getByRole('button', { name: 'Fermer', exact: true }).click()
    await expect(sheet(page)).toHaveCount(0)
    await expectSelectionOn(page, card)

    // Échap
    dialog = await openSheet(page, card)
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expectSelectionOn(page, card)

    // Click on the veil, outside the window
    dialog = await openSheet(page, card)
    await page.mouse.click(8, 8)
    await expect(sheet(page)).toHaveCount(0)
    await expectSelectionOn(page, card)
  })

  test('au clavier : « Lire » sélectionné, Tab reste dans la fiche, la page ne défile pas', async ({ page }) => {
    const card = await openCatalogue(page, '/films')
    await card.focus()
    await page.keyboard.press('Enter')
    const dialog = sheet(page)
    await expect(dialog.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 })

    const play = dialog.getByRole('button', { name: 'Lire', exact: true })
    await expect(play).toBeFocused()
    // 2px selection outline, as on the featured film and the cards
    const outline = await play.evaluate((button) => {
      const style = getComputedStyle(button)
      return `${style.outlineStyle} ${style.outlineWidth}`
    })
    expect(outline).toBe('solid 2px')

    // Page frozen behind the sheet
    expect(await page.evaluate(() => getComputedStyle(document.body).overflow)).toBe('hidden')

    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab')
      expect(await focusInSheet(page)).toBe(true)
    }
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Shift+Tab')
      expect(await focusInSheet(page)).toBe(true)
    }

    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expectSelectionOn(page, card)
    expect(await page.evaluate(() => getComputedStyle(document.body).overflow)).not.toBe('hidden')
  })

  test('à 360 px : plein écran, rien ne déborde', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 })
    const card = await openCatalogue(page, '/films')
    const dialog = await openSheet(page, card)
    await expect(dialog.getByRole('button', { name: 'Lire', exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Ma liste', exact: true })).toBeVisible()
    await expectNoOverflow(page, 360)
  })
})

test.describe('Fiche d\'une série', () => {
  test('habillage, action principale et fermeture (bouton, Échap, fond) avec retour sur l\'affiche', async ({ page }) => {
    const card = await openCatalogue(page, '/series')

    let dialog = await openSheet(page, card)
    expect(await dialog.evaluate((element) => getComputedStyle(element.querySelector('h1') as HTMLElement).fontSize))
      .toBe('40px')
    // Start or resume the episode the sheet offers, as before FRONT-4
    await expect(dialog.getByRole('button', { name: /^(Commencer|Reprendre)\s*S\d+E\d+$/ })).toBeVisible({ timeout: 10_000 })
    await expect(dialog.getByRole('heading', { level: 2, name: 'Épisodes' })).toBeVisible()

    await dialog.getByRole('button', { name: 'Fermer', exact: true }).click()
    await expect(sheet(page)).toHaveCount(0)
    await expectSelectionOn(page, card)

    dialog = await openSheet(page, card)
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expectSelectionOn(page, card)

    dialog = await openSheet(page, card)
    await page.mouse.click(8, 8)
    await expect(sheet(page)).toHaveCount(0)
    await expectSelectionOn(page, card)
  })

  test('changement de saison par les pilules', async ({ page }) => {
    const card = await openCatalogue(page, '/series')
    const dialog = await openSheet(page, card)

    const pills = dialog.getByRole('group', { name: 'Saisons' }).getByRole('button')
    await expect(pills.first()).toBeVisible({ timeout: 10_000 })
    await expect(pills.first()).toHaveAttribute('aria-pressed', 'true')
    test.skip(await pills.count() < 2, 'The first series has a single season')

    const second = pills.nth(1)
    const label = ((await second.textContent()) ?? '').trim()
    const seasonNumber = label.replace(/\D/g, '')
    await second.click()

    await expect(second).toHaveAttribute('aria-pressed', 'true')
    await expect(pills.first()).toHaveAttribute('aria-pressed', 'false')
    await expect(dialog.getByText(new RegExp(`^${label} · \\d+ épisodes?$`))).toBeVisible()
    // The episodes listed are those of the chosen season
    const firstEpisode = dialog.getByRole('button', { name: /^Lire .*, Saison \d+ Épisode \d+$/ }).first()
    await expect(firstEpisode).toHaveAttribute('aria-label', new RegExp(`, Saison ${seasonNumber} Épisode \\d+$`))

    // The chosen pill is light, the others outlined (after the 150ms colour transition)
    await expect(second).toHaveCSS('background-color', 'rgb(247, 248, 248)')
    await expect(pills.first()).toHaveCSS('background-color', 'rgba(8, 9, 10, 0.4)')
  })

  test('à 360 px : plein écran, rien ne déborde', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 })
    const card = await openCatalogue(page, '/series')
    const dialog = await openSheet(page, card)
    await expect(dialog.getByRole('group', { name: 'Saisons' })).toBeVisible({ timeout: 10_000 })
    await expectNoOverflow(page, 360)
  })
})
