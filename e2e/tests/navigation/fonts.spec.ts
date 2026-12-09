/**
 * Tests E2E : polices servies par LEON (FRONT-1)
 * Geist et Archivo Expanded viennent de LEON, jamais de Google Fonts ;
 * les variables de police et le fond de la charte sont posés sur la page.
 */

import { test, expect } from '@playwright/test'

test.describe('Polices et base de la charte', () => {
  test('les variables de police sont posées et Geist est la police du texte', async ({ page }) => {
    const fontRequests: string[] = []
    page.on('request', (request) => {
      const url = request.url()
      if (/fonts\.(googleapis|gstatic)\.com/.test(url) || /\.woff2?(\?|$)/.test(url)) fontRequests.push(url)
    })

    await page.goto('/films')
    await page.waitForLoadState('networkidle')
    await page.evaluate(() => document.fonts.ready)

    const base = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement)
      const body = getComputedStyle(document.body)
      return {
        sans: root.getPropertyValue('--font-sans'),
        display: root.getPropertyValue('--font-display'),
        geistLoaded: [...document.fonts].some((font) => /GeistSans/.test(font.family) && font.status === 'loaded'),
        bodyFont: body.fontFamily,
        bodyBg: body.backgroundColor,
        bodyWeight: body.fontWeight,
      }
    })

    expect(base.sans).toMatch(/GeistSans/)
    expect(base.display).toMatch(/archivoExpanded/i)
    expect(base.bodyFont).toMatch(/GeistSans/)
    expect(base.geistLoaded).toBe(true)
    expect(base.bodyBg).toBe('rgb(8, 9, 10)')
    expect(Number(base.bodyWeight)).toBeLessThanOrEqual(510)

    // Every font file comes from LEON itself
    expect(fontRequests.length).toBeGreaterThan(0)
    for (const url of fontRequests) {
      expect(new URL(url).origin).toBe(new URL(page.url()).origin)
    }
  })

  test('Archivo Expanded est disponible pour les grands titres', async ({ page }) => {
    await page.goto('/films')
    await page.waitForLoadState('networkidle')

    // Load the Archivo face alone: the fallback faces next/font declares use
    // local("Arial"), absent from Linux runners, which would reject the whole load.
    const face = await page.evaluate(async () => {
      const display = getComputedStyle(document.documentElement).getPropertyValue('--font-display')
      const archivo = [...document.fonts].find(
        (font) => /archivoExpanded/i.test(font.family) && !/Fallback/i.test(font.family),
      )
      if (!archivo) return { display, status: 'missing', weight: '' }
      await archivo.load()
      return { display, status: archivo.status, weight: archivo.weight }
    })
    expect(face.display).toMatch(/archivoExpanded/i)
    expect(face.status).toBe('loaded')
    expect(face.weight).toBe('900')
  })
})
