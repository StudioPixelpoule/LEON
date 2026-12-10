/**
 * Tests E2E : habillage du lecteur vidéo (FRONT-5)
 * Boutons ronds de 44 px au moins, avec un nom ; titre en Geist 17 px ; temps
 * en chiffres à largeur fixe ; barre de progression fine, blanche, sans
 * Rouille ; menu « Audio et sous-titres » ouvert et fermé au clavier ;
 * contour blanc de 2 px (et son anneau sombre) à la sélection ; une touche fait
 * réapparaître les commandes ; les flèches avancent et reculent la vidéo
 * depuis la barre de progression et le menu ; rien ne déborde à 360 px.
 *
 * The NAS's films are not here: the catalogue and the sheet are real, the
 * video, its tracks and the playback position are answered by
 * e2e/helpers/fake-playback.ts. Nothing is written to the database. The
 * project « player », which needs the real films, is not used.
 */

import { test, expect, type Locator, type Page } from '@playwright/test'
import { routeFakePlayback, type FakeClip } from '../../helpers/fake-playback'

/** A row whose order does not change while the page is open */
const STABLE_ROW = 'Derniers ajouts'

/** The buttons of the bar, by name. Play/pause and sound change name with their state. */
const BAR_BUTTONS = [
  /^(Lecture|Pause)$/,
  /^Reculer de 10 secondes$/,
  /^Avancer de 10 secondes$/,
  /^(Couper|Activer) le son$/,
  /^Audio et sous-titres$/,
  /^(Plein écran|Quitter le plein écran)$/,
  /^Fermer le lecteur$/,
]

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

/**
 * Opens the first film of a stable row, then « Lire »: the player is on
 * screen. The 6 s clip by default; the 2 min one where 10 s seeks must fit.
 */
async function openPlayer(page: Page, clip: FakeClip = 'short'): Promise<Locator> {
  await routeFakePlayback(page, { clip })
  await page.goto('/films')
  const row = page.locator('section').filter({
    has: page.getByRole('heading', { level: 2, name: STABLE_ROW, exact: true }),
  })
  const card = row.getByRole('button', { name: /^Lire / }).first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Lire', exact: true }).click()

  // The player's root holds the <video> itself
  const player = page.locator('div:has(> video)')
  await expect(player.getByRole('button', { name: 'Fermer le lecteur' })).toBeAttached({ timeout: 15_000 })
  // The fake video is loaded: the bar knows its duration
  await expect(player.locator('[class*="duration"]')).toHaveText(/^\u2212\d:\d\d$/, { timeout: 15_000 })
  return player
}

/**
 * Pauses the video and brings the controls up (a paused video keeps them).
 * Once it plays only: the player starts it by itself when it can.
 */
async function pauseWithControls(page: Page, player: Locator) {
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return Boolean(video && !video.paused && video.currentTime > 0.2)
  }, undefined, { timeout: 15_000 })
  await page.evaluate(() => document.querySelector('video')?.pause())
  const box = await player.boundingBox()
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect(player.locator('[class*="controls"]').first()).toHaveCSS('opacity', '1')
}

/** Presses Tab until the selection is on the element with this name (or fails) */
async function tabTo(page: Page, name: RegExp): Promise<void> {
  for (let i = 0; i < 25; i += 1) {
    await page.keyboard.press('Tab')
    const label = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')
    if (name.test(label)) return
  }
  throw new Error(`No element named ${name} reached with Tab`)
}

test.describe('Lecteur : habillage', () => {
  test('boutons ronds de 44 px avec un nom, titre en Geist 17 px, temps à chiffres fixes', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const player = await openPlayer(page)
    await pauseWithControls(page, player)

    for (const name of BAR_BUTTONS) {
      const button = player.getByRole('button', { name })
      await expect(button, `${name}`).toBeVisible()
      const box = await button.boundingBox()
      expect(box?.width, `${name} width`).toBeGreaterThanOrEqual(44)
      expect(box?.height, `${name} height`).toBeGreaterThanOrEqual(44)
    }
    // Icons drawn with the header's stroke
    const strokes = await player.locator('[class*="controls"] button svg').evaluateAll(
      (icons) => icons.map((icon) => icon.getAttribute('stroke-width')),
    )
    expect(strokes.length).toBeGreaterThan(0)
    expect(new Set(strokes)).toEqual(new Set(['1.5']))

    const title = player.getByRole('heading', { level: 2 })
    await expect(title).toHaveCSS('font-size', '17px')
    await expect(title).toHaveCSS('font-weight', '510')
    expect(await title.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/geist/i)

    for (const time of [player.locator('[class*="currentTime"]'), player.locator('[class*="duration"]')]) {
      await expect(time).toHaveCSS('font-size', '13px')
      await expect(time).toHaveCSS('font-variant-numeric', 'tabular-nums')
    }

    // Central button: round, veiled, rust triangle
    const play = player.getByRole('button', { name: 'Lancer la lecture' })
    await expect(play).toBeVisible()
    await expect(play).toHaveCSS('border-radius', '9999px')
    await expect(play).toHaveCSS('background-color', 'rgba(8, 9, 10, 0.4)')
    await expect(play.locator('path')).toHaveCSS('fill', 'rgb(236, 70, 36)')
  })

  test('barre de progression : 3 px au repos, blanche, sans Rouille', async ({ page }) => {
    const player = await openPlayer(page)
    await pauseWithControls(page, player)

    const bar = player.getByRole('slider', { name: 'Position de lecture' })
    const look = await bar.evaluate((el) => {
      const part = (selector: string) => getComputedStyle(el.querySelector(selector) as HTMLElement)
      return {
        track: getComputedStyle(el, '::before').backgroundColor,
        trackHeight: getComputedStyle(el, '::before').height,
        buffered: part('[class*="progressBuffered"]').backgroundColor,
        filled: part('[class*="progressFilled"]').backgroundColor,
        filledHeight: part('[class*="progressFilled"]').height,
        thumb: part('[class*="progressThumb"]').backgroundColor,
      }
    })
    expect(look.trackHeight).toBe('3px')
    expect(look.filledHeight).toBe('3px')
    expect(look.track).toBe('rgba(255, 255, 255, 0.12)')
    expect(look.buffered).toBe('rgba(255, 255, 255, 0.26)')
    expect(look.filled).toBe('rgb(247, 248, 248)')
    expect(look.thumb).toBe('rgb(247, 248, 248)')

    // Thicker on hover, with the white dot
    await bar.hover()
    await expect(bar.locator('[class*="progressFilled"]')).toHaveCSS('height', '6px')
    await expect(bar.locator('[class*="progressThumb"]')).toHaveCSS('opacity', '1')
  })

  test('menu « Audio et sous-titres » : ouverture et fermeture au clavier', async ({ page }) => {
    const player = await openPlayer(page)
    await pauseWithControls(page, player)

    await tabTo(page, /^Audio et sous-titres$/)
    const settings = player.getByRole('button', { name: 'Audio et sous-titres' })
    await expect(settings).toBeFocused()
    await expect(settings).toHaveAttribute('aria-expanded', 'false')

    await page.keyboard.press('Enter')
    await expect(settings).toHaveAttribute('aria-expanded', 'true')
    const menu = player.locator('#player-settings-menu')
    await expect(menu).toBeVisible()
    await expect(menu).toHaveCSS('background-color', 'rgb(15, 16, 17)')
    await expect(menu).toHaveCSS('border-radius', '10px')

    // Each choice is a line of 44 px at least; the chosen one is marked by a check, no colour
    const choices = menu.getByRole('button')
    expect(await choices.count()).toBeGreaterThanOrEqual(5)
    for (const height of await choices.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) {
      expect(height).toBeGreaterThanOrEqual(44)
    }
    const chosen = menu.locator('[aria-pressed="true"]')
    await expect(chosen).toHaveCount(2) // one audio track, one subtitle choice
    await expect(chosen.first().locator('svg')).toHaveCSS('color', 'rgb(247, 248, 248)')

    // Tab goes into the menu; Escape closes it and gives the selection back to its button
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('#player-settings-menu')))).toBe(true)
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(settings).toHaveAttribute('aria-expanded', 'false')
    await expect(settings).toBeFocused()
  })

  test('contour blanc de 2 px et anneau sombre à la sélection', async ({ page }) => {
    const player = await openPlayer(page)
    await pauseWithControls(page, player)

    await tabTo(page, /^(Lecture|Pause)$/)
    const play = player.getByRole('button', { name: /^(Lecture|Pause)$/ })
    await expect(play).toBeFocused()
    await expect(play).toHaveCSS('outline-style', 'solid')
    await expect(play).toHaveCSS('outline-width', '2px')
    await expect(play).toHaveCSS('outline-color', 'rgb(247, 248, 248)')
    // The dark ring keeps the white outline visible on a light picture
    await expect(play).toHaveCSS('box-shadow', 'rgba(8, 9, 10, 0.6) 0px 0px 0px 7px')
    await expect(play).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.08)')

    // The progress bar can be selected too: outline and thicker line
    await page.keyboard.press('Shift+Tab')
    const bar = player.getByRole('slider', { name: 'Position de lecture' })
    await expect(bar).toBeFocused()
    await expect(bar).toHaveCSS('outline-width', '2px')
    await expect(bar.locator('[class*="progressFilled"]')).toHaveCSS('height', '6px')
  })

  test('les flèches déplacent la vidéo de 10 s depuis la barre et le menu, Échap ferme le menu', async ({ page }) => {
    // The shortcuts skip a key an element already used (the next-episode
    // card's arrows): the bar and the menu use none, the arrows still seek
    const player = await openPlayer(page, 'long')
    await pauseWithControls(page, player)
    const at = (seconds: number) => page.evaluate((s) => {
      const video = document.querySelector('video')
      if (video) video.currentTime = s
    }, seconds)
    const time = () => page.evaluate(() => document.querySelector('video')?.currentTime ?? 0)

    // Progress bar selected: right goes 10 s on, left 10 s back
    await tabTo(page, /^Position de lecture$/)
    const bar = player.getByRole('slider', { name: 'Position de lecture' })
    await expect(bar).toBeFocused()
    await at(30)
    await page.keyboard.press('ArrowRight')
    await expect.poll(time).toBeCloseTo(40, 0)
    await page.keyboard.press('ArrowLeft')
    await expect.poll(time).toBeCloseTo(30, 0)

    // Menu open, a choice selected: the arrows still seek, Escape closes it
    await tabTo(page, /^Audio et sous-titres$/)
    await page.keyboard.press('Enter')
    const menu = player.locator('#player-settings-menu')
    await expect(menu).toBeVisible()
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('#player-settings-menu')))).toBe(true)
    await at(60)
    await page.keyboard.press('ArrowRight')
    await expect.poll(time).toBeCloseTo(70, 0)
    await page.keyboard.press('ArrowLeft')
    await expect.poll(time).toBeCloseTo(60, 0)
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(player.getByRole('button', { name: 'Audio et sous-titres' })).toBeFocused()
  })

  test('une touche fait réapparaître les commandes', async ({ page }) => {
    const player = await openPlayer(page)
    const controls = player.locator('[class*="controls"]').first()
    await page.evaluate(() => document.querySelector('video')?.play())
    await page.mouse.move(0, 0)
    // Hidden 3 s after the last move while the video plays
    await expect(controls).toHaveCSS('opacity', '0', { timeout: 8_000 })

    await page.keyboard.press('Shift')
    await expect(controls).toHaveCSS('opacity', '1')
  })

  test('360 px : rien ne déborde, commandes et menu compris', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    const player = await openPlayer(page)
    await pauseWithControls(page, player)

    const outside = () => page.evaluate(() => {
      const root = document.querySelector('video')?.parentElement as HTMLElement
      const items = Array.from(root.querySelectorAll<HTMLElement>(
        'button, [role="slider"], h2, [class*="currentTime"], [class*="duration"], #player-settings-menu',
      ))
      return {
        page: document.documentElement.scrollWidth,
        outside: items
          .filter((el) => el.getBoundingClientRect().width > 0)
          .filter((el) => {
            const rect = el.getBoundingClientRect()
            return rect.left < -0.5 || rect.right > window.innerWidth + 0.5
          })
          .map((el) => el.getAttribute('aria-label') ?? el.textContent?.slice(0, 30)),
      }
    })

    let report = await outside()
    expect(report.page).toBeLessThanOrEqual(360)
    expect(report.outside).toEqual([])
    // Title and controls span the screen, they do not shrink to their content
    for (const part of [player.locator('h2').locator('xpath=../..'), player.locator('[class*="controls"]').first()]) {
      expect(await part.evaluate((el) => el.getBoundingClientRect().width)).toBe(360)
    }

    // Icon only on phones, still 44 px and named
    const settings = player.getByRole('button', { name: 'Audio et sous-titres' })
    const box = await settings.boundingBox()
    expect(box?.width).toBeGreaterThanOrEqual(44)
    expect(box?.height).toBeGreaterThanOrEqual(44)

    await settings.click()
    await expect(player.locator('#player-settings-menu')).toBeVisible()
    report = await outside()
    expect(report.page).toBeLessThanOrEqual(360)
    expect(report.outside).toEqual([])
  })
})
