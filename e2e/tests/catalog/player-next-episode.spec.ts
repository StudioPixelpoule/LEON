/**
 * Tests E2E : carte « épisode suivant » du lecteur
 * La carte arrive au générique en bas à droite, avec « À SUIVRE DANS n », le
 * bouton « Fermer » et l'anneau qui se remplit ; elle reçoit la sélection.
 * Un clic sur la carte ou OK au clavier lance l'épisode suivant ; « Fermer »
 * annule et laisse finir l'épisode ; les flèches vont de la carte à « Fermer »
 * sans déplacer la lecture ; rien ne déborde à 360 px.
 *
 * Same fake player as player-look.spec.ts (FRONT-5), with the 2 min clip:
 * the card only comes for a video longer than a minute. The catalogue and
 * the series sheet are real; the credits' length is answered here (45 s, the
 * default) so the card's moment is known. Nothing is written to the database.
 */

import { test, expect, type Locator, type Page } from '@playwright/test'
import { routeFakePlayback } from '../../helpers/fake-playback'

/** A row whose order does not change while the page is open */
const STABLE_ROW = 'Récemment ajoutées'
/** Credits' length answered to the sheet: the card comes 45 s before the end */
const CREDITS_SECONDS = 45
/** Where the test puts the video: inside the credits, 25 s before the end */
const SECONDS_BEFORE_END = 25

interface CardOnScreen {
  player: Locator
  region: Locator
  card: Locator
  close: Locator
  /** « S1 É2 », read on the card's name */
  nextCode: string
}

test.beforeEach(() => {
  // Opening a series, its player and reaching the credits takes a while on CI
  test.setTimeout(90_000)
})

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

/** Seconds of the video being played */
function videoTime(page: Page): Promise<number> {
  return page.evaluate(() => document.querySelector('video')?.currentTime ?? 0)
}

/**
 * Opens the first episode of the first series of a stable row, waits for the
 * fake video to play, then moves it into the credits: the card is on screen.
 * With `hideControls`, the controls are first left to hide (no key, no move).
 */
async function openCardInCredits(page: Page, { hideControls = false } = {}): Promise<CardOnScreen> {
  await routeFakePlayback(page, { clip: 'long' })
  await page.route(/\/api\/credits-duration\?/, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, credits_duration: CREDITS_SECONDS, level: 'default' }),
  }))

  await page.goto('/series')
  const row = page.locator('section').filter({
    has: page.getByRole('heading', { level: 2, name: STABLE_ROW, exact: true }),
  })
  const poster = row.getByRole('button', { name: /^Lire / }).first()
  await expect(poster).toBeVisible({ timeout: 30_000 })
  await poster.click()
  const episode = page.getByRole('dialog').getByRole('button', { name: /^Lire .*, Saison \d+ Épisode \d+$/ }).first()
  await expect(episode).toBeVisible({ timeout: 15_000 })
  await episode.click()

  // The player's root holds the <video> itself
  const player = page.locator('div:has(> video)')
  await expect(player.getByRole('button', { name: 'Fermer le lecteur' })).toBeAttached({ timeout: 15_000 })
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return Boolean(video && video.duration > 100 && !video.paused && video.currentTime > 0.2)
  }, undefined, { timeout: 20_000 })
  const nextInBar = player.getByRole('button', { name: 'Épisode suivant', exact: true })
  test.skip(await nextInBar.count() === 0, 'The first episode of this series has no next episode')

  if (hideControls) {
    await page.mouse.move(0, 0)
    // Hidden 3 s after the last move while the video plays
    await expect(player.locator('[class*="controls"]').first()).toHaveCSS('opacity', '0', { timeout: 8_000 })
  }

  await page.evaluate((before) => {
    const video = document.querySelector('video')
    if (video) video.currentTime = video.duration - before
  }, SECONDS_BEFORE_END)

  const region = player.getByRole('region', { name: 'Épisode suivant' })
  await expect(region).toBeVisible({ timeout: 10_000 })
  const card = region.getByRole('button', { name: /^Lire l'épisode suivant : S\d+ É\d+/ })
  const close = region.getByRole('button', { name: 'Fermer', exact: true })
  const name = (await card.getAttribute('aria-label')) ?? ''
  const nextCode = /: (S\d+ É\d+)/.exec(name)?.[1] ?? ''
  expect(nextCode).not.toBe('')
  return { player, region, card, close, nextCode }
}

test.describe('Lecteur : carte « épisode suivant »', () => {
  test('la carte arrive en bas à droite avec le compte à rebours et l\'anneau, et reçoit la sélection', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const { region, card, close } = await openCardInCredits(page, { hideControls: true })

    await expect(card).toBeFocused()

    // « À SUIVRE DANS n », counting down second by second
    const countdown = region.getByText(/^À suivre dans [1-5]$/)
    await expect(countdown).toBeVisible()
    await expect(countdown).toHaveCSS('font-size', '13px')
    await expect(countdown).toHaveCSS('font-weight', '510')
    await expect(countdown).toHaveCSS('text-transform', 'uppercase')
    await expect(countdown).toHaveCSS('letter-spacing', '1.82px')
    await expect(countdown).toHaveCSS('color', 'rgb(247, 248, 248)')
    const first = Number((await countdown.textContent())?.replace(/\D/g, ''))
    await expect.poll(async () => Number((await region.locator('p').textContent())?.replace(/\D/g, '')),
      { timeout: 3_000 }).toBeLessThan(first)

    // Card: 520px at most, 40px from the right and bottom edges (controls hidden)
    const box = await card.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.width).toBe(520)
    expect(Math.abs(1440 - (box!.x + box!.width) - 40)).toBeLessThanOrEqual(1)
    expect(Math.abs(900 - (box!.y + box!.height) - 40)).toBeLessThanOrEqual(1)
    await expect(card).toHaveCSS('background-color', 'rgb(15, 16, 17)')
    await expect(card).toHaveCSS('border-radius', '10px')
    await expect(card).toHaveCSS('padding-top', '12px')
    await expect(card).toHaveCSS('column-gap', '20px')

    // Still 16:9, 220px, 8px radius; round white button with the rust triangle
    const still = card.locator('[class*="nextEpisodeThumbnail"]')
    const stillBox = await still.boundingBox()
    expect(stillBox?.width).toBe(220)
    expect(Math.round(stillBox?.height ?? 0)).toBe(124)
    await expect(still).toHaveCSS('border-radius', '8px')
    const disc = card.locator('[class*="nextEpisodeDisc"]')
    expect((await disc.boundingBox())?.width).toBe(48)
    await expect(disc).toHaveCSS('background-color', 'rgb(247, 248, 248)')
    await expect(disc.locator('path')).toHaveCSS('fill', 'rgb(236, 70, 36)')

    // Ring of 64px: white at 26 % for the track, white for the part filled, in one linear second per tick
    const ring = card.locator('svg[data-progress]')
    expect((await ring.boundingBox())?.width).toBe(64)
    await expect(ring.locator('circle').first()).toHaveCSS('stroke', 'rgba(255, 255, 255, 0.26)')
    await expect(ring.locator('circle').last()).toHaveCSS('stroke', 'rgb(247, 248, 248)')
    await expect(ring.locator('circle').last()).toHaveCSS('transition-timing-function', 'linear')
    const progress = async () => Number(await ring.getAttribute('data-progress'))
    const start = await progress()
    await expect.poll(progress, { timeout: 3_000 }).toBeGreaterThan(start)

    // Words: the series, « S1 · É2 Titre » in 20px, two lines at most
    const title = card.locator('[class*="nextEpisodeTitle"]')
    await expect(title).toHaveText(/^S\d+ · É\d+/)
    await expect(title).toHaveCSS('font-size', '20px')
    await expect(title).toHaveCSS('-webkit-line-clamp', '2')
    await expect(card.locator('[class*="nextEpisodeSeries"]')).toHaveCSS('font-size', '14px')

    // « Fermer »: a pill of 44px, darker veil, × at a 1.5 stroke
    const closeBox = await close.boundingBox()
    expect(closeBox?.height).toBe(44)
    await expect(close).toHaveCSS('background-color', 'rgba(8, 9, 10, 0.6)')
    await expect(close).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.26)')
    await expect(close.locator('svg')).toHaveAttribute('stroke-width', '1.5')
  })

  test('un clic sur la carte lance l\'épisode suivant', async ({ page }) => {
    const { player, region, card, nextCode } = await openCardInCredits(page)
    await card.click()
    await expect(region).toBeHidden()
    await expect(player.getByRole('heading', { level: 2 })).toContainText(nextCode)
  })

  test('« Fermer » annule et laisse finir l\'épisode', async ({ page }) => {
    const { player, region, close } = await openCardInCredits(page)
    const heading = player.getByRole('heading', { level: 2 })
    const current = (await heading.textContent()) ?? ''

    await close.click()
    await expect(region).toBeHidden()
    // Past the countdown's 5 s: still this episode, still playing
    await page.waitForTimeout(6_500)
    await expect(region).toBeHidden()
    await expect(heading).toHaveText(current)
    expect(await page.evaluate(() => document.querySelector('video')?.paused)).toBe(false)
  })

  test('au clavier : les flèches vont à « Fermer » et reviennent, OK lance l\'épisode', async ({ page }) => {
    const { player, region, card, close, nextCode } = await openCardInCredits(page)
    await expect(card).toBeFocused()

    const before = await videoTime(page)
    await page.keyboard.press('ArrowRight')
    await expect(close).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(card).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(close).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(card).toBeFocused()
    // The arrows moved the selection, not the video (±10 s otherwise)
    expect(Math.abs((await videoTime(page)) - before)).toBeLessThan(5)

    // Selected: the card's rule at 26 %, the white outline and its dark ring, no scale
    await expect(card).toHaveCSS('outline-style', 'solid')
    await expect(card).toHaveCSS('outline-width', '2px')
    await expect(card).toHaveCSS('outline-color', 'rgb(247, 248, 248)')
    await expect(card).toHaveCSS('box-shadow', 'rgba(8, 9, 10, 0.6) 0px 0px 0px 7px')
    await expect(card).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.26)')
    await expect(card).toHaveCSS('transform', 'none')

    await page.keyboard.press('Enter')
    await expect(region).toBeHidden()
    await expect(player.getByRole('heading', { level: 2 })).toContainText(nextCode)
  })

  test('mouvement réduit : l\'anneau avance sans transition', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { region, card } = await openCardInCredits(page)
    const fill = card.locator('svg[data-progress] circle').last()
    await expect(fill).toHaveCSS('transition-duration', '0s')
    // The ring shows the seconds gone, step by step (both read at the same moment)
    const read = () => region.evaluate((section) => ({
      seconds: Number(section.querySelector('p')?.textContent?.replace(/\D/g, '')),
      shown: Number(section.querySelector('svg[data-progress]')?.getAttribute('data-progress')),
    }))
    const { seconds, shown } = await read()
    expect(shown).toBeCloseTo((5 - seconds) / 5, 2)
  })

  test('360 px : la carte tient en largeur, rien ne déborde', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    const { region, card, close } = await openCardInCredits(page)

    const report = await page.evaluate(() => {
      const section = document.querySelector('section[aria-label="Épisode suivant"]') as HTMLElement
      const items = Array.from(section.querySelectorAll<HTMLElement>('button, p, span'))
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
    expect(report.page).toBeLessThanOrEqual(360)
    expect(report.outside).toEqual([])

    // Full width with 16px margins; a smaller still
    const box = await region.boundingBox()
    expect(Math.round(box?.x ?? 0)).toBe(16)
    expect(Math.round(box?.width ?? 0)).toBe(328)
    const still = await card.locator('[class*="nextEpisodeThumbnail"]').boundingBox()
    expect(still?.width).toBe(128)
    // The ring still fits in the smaller still
    expect((await card.locator('svg[data-progress]').boundingBox())?.height).toBeLessThanOrEqual(still?.height ?? 0)
    // « Fermer » keeps its 44px
    expect((await close.boundingBox())?.height).toBe(44)
  })
})
