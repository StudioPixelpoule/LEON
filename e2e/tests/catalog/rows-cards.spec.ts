/**
 * Tests E2E : rangées et cartes d'affiche (FRONT-3)
 * Les titres de rangées (32 px, 24 px sur téléphone, sur une ligne) et les
 * premières cartes partent de la marge de l'en-tête ; cartes de 240 × 360
 * (128 × 192 à 360 px) ; filet de 8 %, à 26 % au survol et à la sélection au
 * clavier, avec titre, année, durée et note ; « Continuer le visionnage » avec
 * sa barre de progression de 3 px et ses boutons (32 px visibles sur
 * téléphone, zone de toucher de 44 px).
 *
 * La liste « en cours » est simulée à partir d'un vrai film du catalogue
 * (réponse interceptée) : rien n'est écrit dans la base. Les mesures portent
 * sur « Derniers ajouts », rangée stable (« À découvrir » est tirée au hasard
 * et se mélange de nouveau quand le catalogue se recharge).
 */

import { test, expect, type Page, type Locator } from '@playwright/test'

interface CatalogMovie {
  id: string
  title: string
  poster_url: string | null
}

const RULE = 'rgba(255, 255, 255, 0.08)'
const STROKE = 'rgba(255, 255, 255, 0.26)'
const ROW = 'Derniers ajouts'
const NEXT_ROW = 'Mieux notés'

/** A real movie with a poster, shown in "Continuer le visionnage", 24 % watched. */
async function mockMovieInProgress(page: Page): Promise<CatalogMovie> {
  const response = await page.request.get('/api/media/grouped?type=movie')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { media: CatalogMovie[] }
  const movie = body.media.find((m) => m.poster_url)
  expect(movie, 'a movie with a poster').toBeTruthy()
  await page.route('**/api/media/in-progress*', (route) =>
    route.fulfill({
      json: {
        success: true,
        media: [{
          ...movie,
          content_type: 'movie',
          position: 1440,
          saved_duration: 6000,
          progress_percent: 24,
          playback_updated_at: '2026-12-09T10:00:00Z',
        }],
      },
    }),
  )
  return movie as CatalogMovie
}

/** Opens /films and waits until its rows stop moving (catalogue and "en cours" loaded). */
async function openFilms(page: Page): Promise<CatalogMovie> {
  const movie = await mockMovieInProgress(page)
  await page.goto('/films')
  await expect(page.getByRole('button', { name: `Reprendre la lecture de ${movie.title}`, exact: true }))
    .toBeVisible({ timeout: 30_000 })
  await expect(rowCards(page, ROW).first()).toBeVisible()
  return movie
}

const rowTitle = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true })
const rowOf = (page: Page, name: string) => page.locator('section').filter({ has: rowTitle(page, name) })
const rowCards = (page: Page, name: string) => rowOf(page, name).getByRole('button', { name: /^Lire / })
/** Block of title, year and rating over a poster */
const infoOf = (card: Locator) => card.locator('h3').locator('xpath=..')

/** Left edge of the header's content: where the logo starts. */
async function headerMargin(page: Page): Promise<number> {
  return (await page.locator('header a[href="/films"]').first().boundingBox())!.x
}

/** Left edge of a heading's text (inside its padding). */
async function textLeft(heading: Locator): Promise<number> {
  return heading.evaluate((el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft))
}

/** Same size, same place (within a subpixel scroll): nothing grew nor moved. */
async function expectSameBox(target: Locator, before: { x: number; y: number; width: number; height: number }) {
  const after = (await target.boundingBox())!
  expect([after.width, after.height]).toEqual([before.width, before.height])
  expect(Math.abs(after.x - before.x)).toBeLessThan(1)
  expect(Math.abs(after.y - before.y)).toBeLessThan(1)
}

/** Outline colour of a poster card, drawn by its ::after. */
async function cardRule(card: Locator): Promise<string> {
  return card.evaluate((el) => getComputedStyle(el, '::after').borderTopColor)
}

for (const width of [1440, 360]) {
  test(`/films à ${width} px : titres de rangées alignés sur l’en-tête, cartes et espacements`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 360 ? 740 : 900 })
    await openFilms(page)

    const margin = await headerMargin(page)
    expect(margin).toBe(width === 360 ? 16 : 64)

    // Every row title starts on the header's margin, on one line, at 32px
    // (24px on a phone), weight 500 to 510
    const titleSize = width === 360 ? 24 : 32
    const titles = page.locator('main section h2')
    const count = await titles.count()
    expect(count).toBeGreaterThanOrEqual(3)
    for (let i = 0; i < count; i++) {
      const title = titles.nth(i)
      const name = (await title.textContent()) ?? ''
      expect(Math.round(await textLeft(title)), name).toBe(margin)
      const style = await title.evaluate((el) => {
        const s = getComputedStyle(el)
        return {
          size: s.fontSize,
          weight: Number(s.fontWeight),
          lineHeight: s.lineHeight,
          spacing: s.letterSpacing,
          height: el.getBoundingClientRect().height,
        }
      })
      expect(style.size, name).toBe(`${titleSize}px`)
      expect(style.weight, name).toBeGreaterThanOrEqual(500)
      expect(style.weight, name).toBeLessThanOrEqual(510)
      expect(parseFloat(style.lineHeight), name).toBeCloseTo(titleSize * 1.05, 0)
      expect(parseFloat(style.spacing), name).toBeCloseTo(titleSize * -0.022, 1)
      expect(style.height, `${name} tient sur une ligne`).toBeLessThan(parseFloat(style.lineHeight) * 1.5)
    }

    // Card size, first card on the margin, 24px under the title, 16px between cards
    const cards = rowCards(page, ROW)
    await cards.first().scrollIntoViewIfNeeded()
    const first = (await cards.nth(0).boundingBox())!
    const second = (await cards.nth(1).boundingBox())!
    const titleBox = (await rowTitle(page, ROW).boundingBox())!
    expect(Math.round(first.x)).toBe(margin)
    expect([Math.round(first.width), Math.round(first.height)]).toEqual(width === 360 ? [128, 192] : [240, 360])
    expect(Math.round(first.y - (titleBox.y + titleBox.height))).toBe(24)
    expect(Math.round(second.x - (first.x + first.width))).toBe(16)
    expect(await cards.first().evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('10px')
    if (width === 360) {
      // About two and a half cards on a phone
      const visible = (360 - first.x) / (first.width + 16)
      expect(visible).toBeGreaterThan(2.2)
      expect(visible).toBeLessThan(2.8)
    }

    // 64px between two rows: from the bottom of the cards to the next title
    const nextBox = (await rowTitle(page, NEXT_ROW).boundingBox())!
    expect(Math.round(nextBox.y - (first.y + first.height))).toBe(64)

    // Nothing runs off the page sideways
    const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    expect(overflowX).toBe(false)
  })
}

test('carte d’affiche : filet à 26 % et informations au survol, sans agrandissement', async ({ page }) => {
  await openFilms(page)
  const card = rowCards(page, ROW).first()
  const info = infoOf(card)

  await card.scrollIntoViewIfNeeded()
  expect(await cardRule(card)).toBe(RULE)
  expect(await info.evaluate((el) => getComputedStyle(el).opacity)).toBe('0')
  const before = (await card.boundingBox())!

  await card.hover()
  await expect.poll(() => cardRule(card)).toBe(STROKE)
  await expect.poll(() => info.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')

  // Same size and place, no shadow
  await expectSameBox(card, before)
  expect(await card.evaluate((el) => [getComputedStyle(el).transform, getComputedStyle(el).boxShadow]))
    .toEqual(['none', 'none'])

  // Title at 17px, year and runtime at 13px, rating with a star, one decimal and a comma
  const title = card.locator('h3')
  await expect(title).toBeVisible()
  expect(await title.evaluate((el) => getComputedStyle(el).fontSize)).toBe('17px')
  const lines = info.locator(':scope > div')
  expect(await lines.count()).toBeGreaterThanOrEqual(1)
  for (let i = 0; i < (await lines.count()); i++) {
    expect(await lines.nth(i).evaluate((el) => getComputedStyle(el).fontSize)).toBe('13px')
  }
  const rating = lines.filter({ has: page.locator('svg') })
  if (await rating.count()) await expect(rating).toHaveText(/^\d+,\d$/)
})

test('carte d’affiche : sélection au clavier visible (filet à 26 %, contour de 2 px, informations)', async ({ page }) => {
  await openFilms(page)
  const cards = rowCards(page, ROW)

  // Keyboard path: from the first card to the second with Tab
  await cards.nth(0).focus()
  await page.keyboard.press('Tab')
  const card = cards.nth(1)
  await expect(card).toBeFocused()

  const outline = await card.evaluate((el) => {
    const s = getComputedStyle(el)
    return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) }
  })
  expect(outline.style).toBe('solid')
  expect(outline.width).toBeGreaterThanOrEqual(2)
  await expect.poll(() => cardRule(card)).toBe(STROKE)
  await expect.poll(() => infoOf(card).evaluate((el) => getComputedStyle(el).opacity)).toBe('1')

  // The outline (2px, 3px away) is not clipped by the scrolling row
  const room = await card.evaluate((el) => {
    const c = el.getBoundingClientRect()
    const s = (el.parentElement as HTMLElement).getBoundingClientRect()
    return { above: c.top - s.top, below: s.bottom - c.bottom }
  })
  expect(room.above).toBeGreaterThanOrEqual(5)
  expect(room.below).toBeGreaterThanOrEqual(5)

  // Enter still opens the details sheet
  await page.keyboard.press('Enter')
  await expect(page.locator('[class*="modal" i] h1').first()).toBeVisible({ timeout: 10_000 })
})

test('« Continuer le visionnage » : carte 240 × 360, barre de 3 px, boutons de 44 px, titre et temps restant', async ({ page }) => {
  const movie = await openFilms(page)

  const row = rowOf(page, 'Continuer le visionnage')
  const play = row.getByRole('button', { name: `Reprendre la lecture de ${movie.title}`, exact: true })
  const poster = play.locator('xpath=..')
  await poster.scrollIntoViewIfNeeded()
  const posterBox = (await poster.boundingBox())!
  expect([Math.round(posterBox.width), Math.round(posterBox.height)]).toEqual([240, 360])

  // Progress bar: 3px at the bottom of the poster, dark track, watched part white
  const bar = await poster.evaluate((el) => {
    const track = [...el.children].find((c) => c.getAttribute('aria-hidden') === 'true' && c.firstElementChild) as HTMLElement
    const fill = track.firstElementChild as HTMLElement
    const t = track.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    return {
      height: t.height,
      bottomGap: box.bottom - t.bottom,
      width: t.width,
      fillRatio: fill.getBoundingClientRect().width / t.width,
      track: getComputedStyle(track).backgroundColor,
      fill: getComputedStyle(fill).backgroundColor,
    }
  })
  expect(bar.height).toBe(3)
  expect(Math.round(bar.bottomGap)).toBe(0)
  expect(Math.round(bar.width)).toBe(240)
  expect(bar.fillRatio).toBeCloseTo(0.24, 2)
  expect(bar.track).toBe('rgb(28, 29, 31)')
  expect(bar.fill).toBe('rgb(247, 248, 248)')

  // Two round buttons of 44px, top right, veil and 26 % outline
  for (const name of [`Ouvrir la fiche de ${movie.title}`, `Retirer ${movie.title} de la liste`]) {
    const button = row.getByRole('button', { name, exact: true })
    await expect(button).toBeVisible()
    const box = (await button.boundingBox())!
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([44, 44])
    expect(box.y - posterBox.y).toBeLessThan(20)
    expect(posterBox.x + posterBox.width - (box.x + box.width)).toBeLessThan(70)
    const style = await button.evaluate((el) => {
      const s = getComputedStyle(el)
      return { radius: s.borderTopLeftRadius, background: s.backgroundColor, border: s.borderTopColor }
    })
    expect(parseFloat(style.radius)).toBeGreaterThanOrEqual(22)
    expect(style.background).toBe('rgba(8, 9, 10, 0.6)')
    expect(style.border).toBe(STROKE)
  }

  // Under the poster: the title (15px) and the time left (13px): 4560 s = 1 h 16
  const card = poster.locator('xpath=..')
  const caption = card.getByText(movie.title, { exact: true })
  await expect(caption).toBeVisible()
  expect(await caption.evaluate((el) => getComputedStyle(el).fontSize)).toBe('15px')
  const remaining = card.getByText('reste 1 h 16', { exact: true })
  await expect(remaining).toBeVisible()
  expect(await remaining.evaluate((el) => getComputedStyle(el).fontSize)).toBe('13px')

  // Hover: the poster outline brightens, no scale
  const rule = () => play.evaluate((el) => getComputedStyle(el).borderTopColor)
  expect(await rule()).toBe(RULE)
  await poster.hover()
  await expect.poll(rule).toBe(STROKE)
  await expectSameBox(poster, posterBox)
})

test('« Continuer le visionnage » à 360 px : boutons de 32 px, zones de toucher de 44 px qui ne se chevauchent pas', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const movie = await openFilms(page)

  const row = rowOf(page, 'Continuer le visionnage')
  const poster = row.getByRole('button', { name: `Reprendre la lecture de ${movie.title}`, exact: true }).locator('xpath=..')
  await poster.scrollIntoViewIfNeeded()
  const posterBox = (await poster.boundingBox())!

  const zones: { left: number; top: number; right: number; bottom: number }[] = []
  for (const name of [`Ouvrir la fiche de ${movie.title}`, `Retirer ${movie.title} de la liste`]) {
    const button = row.getByRole('button', { name, exact: true })
    await expect(button).toBeVisible()
    const box = (await button.boundingBox())!
    expect([Math.round(box.width), Math.round(box.height)], name).toEqual([32, 32])

    // Touch area: the invisible ring drawn by ::before, from the padding edge
    const zone = await button.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const s = getComputedStyle(el)
      const ring = getComputedStyle(el, '::before')
      return {
        left: r.left + parseFloat(s.borderLeftWidth) + parseFloat(ring.left),
        top: r.top + parseFloat(s.borderTopWidth) + parseFloat(ring.top),
        right: r.right - parseFloat(s.borderRightWidth) - parseFloat(ring.right),
        bottom: r.bottom - parseFloat(s.borderBottomWidth) - parseFloat(ring.bottom),
      }
    })
    expect(zone.right - zone.left, name).toBeGreaterThanOrEqual(44)
    expect(zone.bottom - zone.top, name).toBeGreaterThanOrEqual(44)
    // Inside the poster
    expect(zone.left, name).toBeGreaterThanOrEqual(posterBox.x)
    expect(zone.top, name).toBeGreaterThanOrEqual(posterBox.y)
    expect(zone.right, name).toBeLessThanOrEqual(posterBox.x + posterBox.width)
    zones.push(zone)

    // A tap 5px off the visible circle, on each side, still reaches the button
    const hits = await button.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const midX = r.left + r.width / 2
      const midY = r.top + r.height / 2
      const points = [[r.left - 5, midY], [r.right + 5, midY], [midX, r.top - 5], [midX, r.bottom + 5]]
      return points.map(([x, y]) => document.elementFromPoint(x, y)?.closest('button') === el)
    })
    expect(hits, name).toEqual([true, true, true, true])
  }

  // The two areas do not overlap
  expect(zones[0].right).toBeLessThanOrEqual(zones[1].left)
})
