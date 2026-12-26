/**
 * Tests E2E : barre de lecture au doigt (BARRE-TACTILE)
 * Sur un écran tactile de 375 px, le doigt fait glisser le rond de la barre :
 * la barre et le temps suivent le doigt, la vidéo ne saute qu'une fois, au
 * relâchement ; la zone à toucher fait 44 px de haut ; un geste annulé par le
 * système laisse la vidéo où elle était ; les commandes restent affichées.
 *
 * Same fake player as player-look.spec.ts (e2e/helpers/fake-playback.ts), with
 * the 2 min clip: the project « player » needs the NAS's films and does not
 * run on GitHub, this file does. Nothing is written to the database.
 *
 * Touches are sent through Chromium's own input pipeline (CDP
 * Input.dispatchTouchEvent): the page receives real pointer events of type
 * « touch », as from a finger.
 */

import { test, expect, type CDPSession, type Locator, type Page } from '@playwright/test'
import { routeFakePlayback } from '../../helpers/fake-playback'

/** A row whose order does not change while the page is open */
const STABLE_ROW = 'Derniers ajouts'

test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true })

test.beforeEach(() => {
  test.setTimeout(90_000)
})

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

interface ScrubSetup {
  player: Locator
  bar: Locator
  /** The bar's box on screen */
  box: { x: number, y: number, width: number, height: number }
  touch: (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', x?: number, y?: number) => Promise<void>
}

/** Seconds of the video, and how many seeks it has started since the count began */
function videoState(page: Page): Promise<{ time: number, seeks: number, duration: number }> {
  return page.evaluate(() => {
    const video = document.querySelector('video')
    return {
      time: video?.currentTime ?? 0,
      duration: video?.duration ?? 0,
      seeks: (window as unknown as { __seeks?: number }).__seeks ?? 0,
    }
  })
}

/**
 * Opens the first film of a stable row with the fake 2 min video, pauses it
 * with the controls shown, and starts counting the video's seeks.
 */
async function openPausedPlayer(page: Page): Promise<ScrubSetup> {
  await routeFakePlayback(page, { clip: 'long' })
  await page.goto('/films')
  const row = page.locator('section').filter({
    has: page.getByRole('heading', { level: 2, name: STABLE_ROW, exact: true }),
  })
  const card = row.getByRole('button', { name: /^Lire / }).first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.click()
  await page.getByRole('dialog').getByRole('button', { name: 'Lire', exact: true }).click()

  const player = page.locator('div:has(> video)')
  await expect(player.getByRole('button', { name: 'Fermer le lecteur' })).toBeAttached({ timeout: 15_000 })
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return Boolean(video && video.duration > 100 && !video.paused && video.currentTime > 0.2)
  }, undefined, { timeout: 20_000 })
  await page.evaluate(() => {
    const video = document.querySelector('video')
    if (!video) return
    video.pause()
    const counter = window as unknown as { __seeks?: number }
    counter.__seeks = 0
    video.addEventListener('seeking', () => { counter.__seeks = (counter.__seeks ?? 0) + 1 })
  })
  // A paused video keeps its controls once they are shown
  await page.mouse.move(180, 300)
  await expect(player.locator('[class*="controls"]').first()).toHaveCSS('opacity', '1')

  const bar = player.getByRole('slider', { name: 'Position de lecture' })
  const box = await bar.boundingBox()
  if (!box) throw new Error('The progress bar is not on screen')

  const session: CDPSession = await page.context().newCDPSession(page)
  const touch: ScrubSetup['touch'] = async (type, x, y) => {
    await session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: x === undefined || y === undefined ? [] : [{ x: Math.round(x), y: Math.round(y) }],
    })
  }
  return { player, bar, box, touch }
}

test.describe('Lecteur : barre de lecture au doigt', () => {
  test('le doigt fait glisser le rond : la barre suit, un seul saut au relâchement', async ({ page }) => {
    const { player, bar, box, touch } = await openPausedPlayer(page)
    const before = await videoState(page)
    const y = box.y + box.height / 2

    // The dot shows without hover on a touch screen
    await expect(bar.locator('[class*="progressThumb"]')).toHaveCSS('opacity', '1')

    await touch('touchStart', box.x + box.width * 0.1, y)
    for (const ratio of [0.15, 0.2, 0.25, 0.3, 0.35, 0.4]) {
      await touch('touchMove', box.x + box.width * ratio, y)
    }

    // Finger still down at 40 %: the bar and the time are there, the video is not
    const target = before.duration * 0.4
    await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow'))).toBeGreaterThan(target - 4)
    expect(Number(await bar.getAttribute('aria-valuenow'))).toBeLessThan(target + 4)
    await expect(bar).toHaveClass(/dragging/)
    const during = await videoState(page)
    expect(during.seeks).toBe(0)
    expect(during.time).toBeCloseTo(before.time, 1)
    await expect(player.locator('[class*="controls"]').first()).toHaveCSS('opacity', '1')

    await touch('touchEnd')

    await expect.poll(async () => (await videoState(page)).time).toBeGreaterThan(target - 4)
    const after = await videoState(page)
    expect(after.time).toBeLessThan(target + 4)
    // The video announces its seek just after the position is written
    await expect.poll(async () => (await videoState(page)).seeks).toBe(1)
    await page.waitForTimeout(500)
    expect((await videoState(page)).seeks).toBe(1)
    await expect(bar).not.toHaveClass(/dragging/)
    // The page did not scroll under the finger
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
  })

  test('la zone à toucher fait 44 px de haut autour de la barre', async ({ page }) => {
    const { bar, box, touch } = await openPausedPlayer(page)
    const before = await videoState(page)

    // 10 px above the bar's own 24 px band: still the bar
    const x = box.x + box.width * 0.3
    const y = box.y - 10
    const zone = await bar.evaluate((el) => {
      const after = getComputedStyle(el, '::after')
      return el.getBoundingClientRect().height - parseFloat(after.top) - parseFloat(after.bottom)
    })
    expect(zone).toBeGreaterThanOrEqual(44)
    expect(await bar.evaluate((el, point) => document.elementFromPoint(point.x, point.y) === el, { x, y })).toBe(true)

    await touch('touchStart', x, y)
    await touch('touchEnd')

    const target = before.duration * 0.3
    await expect.poll(async () => (await videoState(page)).time).toBeGreaterThan(target - 4)
    const after = await videoState(page)
    expect(after.time).toBeLessThan(target + 4)
    // The video announces its seek just after the position is written
    await expect.poll(async () => (await videoState(page)).seeks).toBe(1)
    await page.waitForTimeout(500)
    expect((await videoState(page)).seeks).toBe(1)
  })

  test('un geste annulé par le système laisse la vidéo où elle était', async ({ page }) => {
    const { bar, box, touch } = await openPausedPlayer(page)
    const before = await videoState(page)
    const y = box.y + box.height / 2

    await touch('touchStart', box.x + box.width * 0.1, y)
    await touch('touchMove', box.x + box.width * 0.4, y)
    await expect(bar).toHaveClass(/dragging/)
    await touch('touchCancel')

    await expect(bar).not.toHaveClass(/dragging/)
    const after = await videoState(page)
    expect(after.seeks).toBe(0)
    expect(after.time).toBeCloseTo(before.time, 1)
    expect(Number(await bar.getAttribute('aria-valuenow'))).toBe(Math.round(before.time))
  })
})
