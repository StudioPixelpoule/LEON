/**
 * Tests E2E : en-tête et film à la une (FRONT-2)
 * Le titre le plus long du catalogue est mis à la une (réponse de l'API
 * réordonnée, rien n'est écrit) : il tient en 3 lignes au plus, jamais sous
 * l'en-tête, et les boutons restent entiers. À 360 px, rien ne déborde.
 * FRONT-3 : un mot long n'est jamais coupé ; le titre rapetisse jusqu'à 36 px
 * (24 px sur téléphone, sous 600 px), et seulement en dessous la coupure est
 * permise (titre simulé).
 */

import { test, expect, type Page, type Route } from '@playwright/test'

type Titled = { title: string; backdrop_url: string | null; created_at?: string | null }

// The pages load the catalogue twice: a rewritten response can still be in
// flight when a test ends, which Playwright reports as a failure
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

/**
 * Fetches the real answer, always with its body: the catalogue routes answer a
 * repeated request with a 304 and no body (ETag), which could not be rewritten.
 */
function fetchWithBody(route: Route) {
  const headers = { ...route.request().headers() }
  delete headers['if-none-match']
  delete headers['if-modified-since']
  return route.fetch({ headers })
}

/** Puts the longest title of the catalogue first, as the page would pick it. */
async function featureLongestTitle(page: Page, kind: 'films' | 'series') {
  // The pages pick the featured title at random among the first candidates
  await page.addInitScript(() => {
    Math.random = () => 0
  })
  if (kind === 'films') {
    await page.route('**/api/media/grouped?type=movie*', async (route) => {
      const response = await fetchWithBody(route)
      const body = (await response.json()) as { media: Titled[] }
      const longest = body.media.filter((m) => m.backdrop_url).sort((a, b) => b.title.length - a.title.length)[0]
      if (longest) longest.created_at = '2999-01-01T00:00:00Z'
      await route.fulfill({ response, json: body })
    })
  } else {
    await page.route('**/api/series/list*', async (route) => {
      const response = await fetchWithBody(route)
      const body = (await response.json()) as { series: Titled[] }
      const longest = body.series.filter((s) => s.backdrop_url).sort((a, b) => b.title.length - a.title.length)[0]
      if (longest) body.series = [longest, ...body.series.filter((s) => s !== longest)]
      await route.fulfill({ response, json: body })
    })
  }
}

/** Features a movie of the catalogue under a made-up title (response rewritten, nothing written). */
async function featureMovieTitled(page: Page, title: string) {
  await page.addInitScript(() => {
    Math.random = () => 0
  })
  await page.route('**/api/media/grouped?type=movie*', async (route) => {
    const response = await fetchWithBody(route)
    const body = (await response.json()) as { media: Titled[] }
    const featured = body.media.find((m) => m.backdrop_url)
    if (featured) {
      featured.title = title
      featured.created_at = '2999-01-01T00:00:00Z'
    }
    await route.fulfill({ response, json: body })
  })
}

/** Lines a word of the featured title spans, the title's size and its column. */
async function wordLayout(page: Page, word: string) {
  return page.evaluate(async (target) => {
    await document.fonts.ready
    const h1 = document.querySelector('section h1') as HTMLElement
    const text = h1.firstChild as Text
    const start = text.data.toLowerCase().indexOf(target.toLowerCase())
    const range = document.createRange()
    range.setStart(text, start)
    range.setEnd(text, start + target.length)
    const rects = [...range.getClientRects()].filter((r) => r.width > 0)
    return {
      lines: new Set(rects.map((r) => Math.round(r.top))).size,
      fontSize: parseFloat(getComputedStyle(h1).fontSize),
      column: h1.clientWidth,
    }
  }, word)
}

for (const width of [1440, 360]) {
  // Smallest size of the featured title: 36px, 24px on phones
  const min = width === 360 ? 24 : 36
  for (const [title, word] of [
    ['Les Ensorceleuses', 'Ensorceleuses'],
    ['Anticonstitutionnellement', 'Anticonstitutionnellement'],
  ] as const) {
    test(`à ${width} px, « ${title} » à la une : mot entier, ou ${min} px au plus petit`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 360 ? 740 : 900 })
      await featureMovieTitled(page, title)
      await page.goto('/films')
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible({ timeout: 30_000 })

      // The size settles once the display font has loaded
      await expect.poll(async () => {
        const settled = await wordLayout(page, word)
        return settled.lines === 1 || settled.fontSize === min
      }).toBe(true)
      const layout = await wordLayout(page, word)
      expect(layout.fontSize).toBeGreaterThanOrEqual(min)
      // The word is cut only when it cannot fit even at the smallest size
      if (layout.lines > 1) expect(layout.fontSize).toBe(min)
      // « ENSORCELEUSES » fits whole everywhere, the longer word on a computer
      if (width === 1440 || word === 'Ensorceleuses') expect(layout.lines).toBe(1)
    })
  }
}

for (const width of [1440, 360]) {
  for (const kind of ['films', 'series'] as const) {
    test(`/${kind} à ${width} px : titre à la une lisible, boutons entiers, rien ne déborde`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 360 ? 740 : 900 })
      await featureLongestTitle(page, kind)
      await page.goto(`/${kind}`)

      const hero = page.locator('section').filter({ has: page.getByRole('heading', { level: 1 }) }).first()
      const title = hero.getByRole('heading', { level: 1 })
      await expect(title).toBeVisible({ timeout: 15_000 })

      const layout = await page.evaluate(() => {
        const h1 = document.querySelector('section h1') as HTMLElement
        const header = document.querySelector('header') as HTMLElement
        const lineHeight = parseFloat(getComputedStyle(h1).lineHeight)
        return {
          titleTop: h1.getBoundingClientRect().top,
          titleLines: Math.round(h1.getBoundingClientRect().height / lineHeight),
          headerBottom: header.getBoundingClientRect().bottom,
          overflowX: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > window.innerWidth,
        }
      })
      expect(layout.titleTop).toBeGreaterThanOrEqual(layout.headerBottom)
      expect(layout.titleLines).toBeLessThanOrEqual(3)
      expect(layout.overflowX).toBe(false)

      // Every button of the featured film is whole inside its block
      const heroBox = (await hero.boundingBox())!
      const info = hero.getByRole('button', { name: "Plus d'infos" })
      for (const button of [info, ...(kind === 'films' ? [hero.getByRole('button', { name: 'Lire', exact: true })] : [])]) {
        const box = (await button.boundingBox())!
        expect(box.height).toBeGreaterThanOrEqual(48)
        expect(box.y).toBeGreaterThanOrEqual(heroBox.y)
        expect(box.y + box.height).toBeLessThanOrEqual(heroBox.y + heroBox.height)
      }

      // A rating, when shown, has one decimal and a comma
      const rating = hero.getByText(/\/10$/)
      if (await rating.count()) await expect(rating.first()).toHaveText(/^\d+,\d\/10$/)
    })
  }
}

test('à 360 px, les éléments de l’en-tête font 44 px et ne se chevauchent pas', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/films')
  await expect(page.getByRole('button', { name: 'Rechercher' })).toBeVisible({ timeout: 15_000 })

  const boxes = await page.evaluate(() =>
    [...document.querySelectorAll('header a, header button')].map((el) => {
      const r = el.getBoundingClientRect()
      return { name: el.textContent?.trim() || el.getAttribute('aria-label'), x: r.x, y: r.y, w: r.width, h: r.height }
    }),
  )
  expect(boxes.length).toBeGreaterThanOrEqual(7)
  for (const box of boxes) {
    expect(box.h, box.name ?? '').toBeGreaterThanOrEqual(44)
    expect(box.x + box.w, box.name ?? '').toBeLessThanOrEqual(360)
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
      expect(overlap, `${a.name} / ${b.name}`).toBe(false)
    }
  }
})

test('le repère de sélection au clavier est visible sur l’en-tête et le film à la une', async ({ page }) => {
  await page.goto('/films')
  await expect(page.getByRole('button', { name: 'Lire', exact: true })).toBeVisible({ timeout: 15_000 })

  for (const target of [
    page.getByRole('navigation', { name: 'Catalogue' }).getByRole('link', { name: 'Séries' }),
    page.getByRole('button', { name: 'Menu utilisateur' }),
    page.getByRole('button', { name: 'Lire', exact: true }),
    page.getByRole('button', { name: "Plus d'infos" }),
  ]) {
    await target.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    const outline = await target.evaluate((el) => {
      const style = getComputedStyle(el)
      return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) }
    })
    expect(outline.style).toBe('solid')
    expect(outline.width).toBeGreaterThanOrEqual(2)
  }
})
