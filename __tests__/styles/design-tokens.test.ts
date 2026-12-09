/**
 * FRONT-1: fonts served by LEON and shared design tokens.
 * Reads the sources as text: next/font is a build-time transform that cannot
 * run under Vitest, and the tokens are plain CSS.
 */

import { describe, it, expect } from 'vitest'
import { readFileSync, statSync } from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '..', '..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

/** Custom properties declared in the first `selector { ... }` block of a stylesheet. */
function declaredTokens(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`${selector} block not found`)
  const body = css.slice(start, css.indexOf('\n}', start))
  const tokens = new Map<string, string>()
  for (const match of body.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    tokens.set(match[1], match[2].replace(/\s+/g, ' ').trim())
  }
  return tokens
}

describe('root layout fonts', () => {
  const layout = read('app/layout.tsx')

  it('no longer uses Google Fonts nor Nunito', () => {
    expect(layout).not.toMatch(/next\/font\/google/)
    expect(layout).not.toMatch(/Nunito/)
  })

  it('serves Geist from the geist package and Archivo Expanded from the repository', () => {
    expect(layout).toMatch(/from 'geist\/font\/sans'/)
    expect(layout).toMatch(/from 'next\/font\/local'/)
    expect(layout).toMatch(/src: '\.\.\/styles\/fonts\/ArchivoExpanded-Black\.woff2'/)
    expect(layout).toMatch(/variable: '--font-archivo-expanded'/)
  })

  it('puts both font variables on <html>', () => {
    expect(layout).toMatch(/const fontVariables = `\$\{GeistSans\.variable\} \$\{archivoExpanded\.variable\}`/)
    expect(layout).toMatch(/<html lang="fr" className=\{fontVariables\}>/)
  })

  it('ships the Archivo file with its licence, and nothing else is fetched from Google', () => {
    expect(statSync(path.join(ROOT, 'styles/fonts/ArchivoExpanded-Black.woff2')).size).toBeGreaterThan(5_000)
    expect(read('styles/fonts/OFL-Archivo.txt')).toMatch(/SIL Open Font License, Version 1\.1/)
    expect(read('styles/globals.css')).not.toMatch(/fonts\.(googleapis|gstatic)\.com/)
    expect(read('styles/tokens.css')).not.toMatch(/fonts\.(googleapis|gstatic)\.com/)
  })

  it('preloads Archivo Expanded, so the featured film title does not flash (FRONT-2)', () => {
    const archivo = layout.slice(layout.indexOf('const archivoExpanded'), layout.indexOf('})', layout.indexOf('const archivoExpanded')))
    expect(archivo).toMatch(/preload: true/)
  })

  it('does not load Geist a second time for the admin', () => {
    expect(read('app/admin/layout.tsx')).not.toMatch(/from 'geist\//)
  })
})

describe('shared tokens', () => {
  const tokens = declaredTokens(read('styles/tokens.css'), ':root')

  it('holds the colours, rules, radius, weights and fonts of the identity', () => {
    expect(Object.fromEntries(tokens)).toMatchObject({
      '--leon-bg': '#08090a',
      '--leon-surface': '#0f1011',
      '--leon-text': '#8a8f98',
      '--leon-text-strong': '#f7f8f8',
      '--leon-rule': 'rgba(255, 255, 255, 0.08)',
      '--leon-rule-strong': 'rgba(255, 255, 255, 0.12)',
      '--leon-rust': '#ec4624',
      '--leon-veil': 'rgba(8, 9, 10, 0.4)',
      '--leon-hairline': '0.5px',
      '--leon-radius': '10px',
      '--leon-weight-regular': '400',
      '--leon-weight-medium': '510',
    })
  })

  it('exposes the two fonts with system fallbacks', () => {
    expect(tokens.get('--font-sans')).toMatch(/^var\(--font-geist-sans, system-ui\), system-ui,.*sans-serif$/)
    expect(tokens.get('--font-display')).toMatch(/^var\(--font-archivo-expanded, 'Arial Black'\),.*sans-serif$/)
  })

  it('holds the sheet colours: veil at 92 %, picture placeholder, fade under the title (FRONT-4)', () => {
    expect(tokens.get('--leon-overlay')).toBe('rgba(8, 9, 10, 0.92)')
    expect(tokens.get('--leon-placeholder')).toBe('#161718')
    expect(tokens.get('--leon-sheet-scrim')).toMatch(/^linear-gradient\(to top, #0f1011 0%,.*rgba\(15, 16, 17, 0\) 65%\)$/)
  })

  it('is imported by the global stylesheet', () => {
    expect(read('styles/globals.css')).toMatch(/@import '\.\/tokens\.css';/)
  })

  it('keeps the legacy tokens still read by components', () => {
    const legacy = declaredTokens(read('styles/globals.css'), ':root')
    for (const name of ['--color-black', '--color-white', '--font-weight-bold', '--spacing-md', '--font-size-base']) {
      expect(legacy.has(name)).toBe(true)
    }
  })
})

describe('page base', () => {
  const globals = read('styles/globals.css')
  const body = globals.slice(globals.indexOf('\nbody {'), globals.indexOf('\n}', globals.indexOf('\nbody {')))

  it('uses the identity background, text colour, Geist and a regular weight', () => {
    expect(body).toMatch(/background-color: var\(--leon-bg\);/)
    expect(body).toMatch(/color: var\(--leon-text\);/)
    expect(body).toMatch(/font-family: var\(--font-sans\);/)
    expect(body).toMatch(/font-weight: var\(--leon-weight-regular\);/)
  })

  it('declares literal fallbacks first for browsers without CSS variables', () => {
    expect(body.indexOf('background-color: #08090a;')).toBeLessThan(body.indexOf('background-color: var(--leon-bg);'))
    expect(body.indexOf('color: #8a8f98;')).toBeLessThan(body.indexOf('color: var(--leon-text);'))
    expect(body.indexOf('font-family: system-ui')).toBeLessThan(body.indexOf('font-family: var(--font-sans);'))
    expect(body.indexOf('font-weight: 400;')).toBeLessThan(body.indexOf('font-weight: var(--leon-weight-regular);'))
  })
})

describe('admin tokens', () => {
  const admin = declaredTokens(read('components/admin/shell/adminTokens.module.css'), '.root')
  const shared = declaredTokens(read('styles/tokens.css'), ':root')

  it('read the shared values, so the admin look is unchanged', () => {
    const expected: Record<string, string> = {
      '--admin-bg': '#08090a',
      '--admin-surface': '#0f1011',
      '--admin-ink': '#f7f8f8',
      '--admin-grey': '#8a8f98',
      '--admin-grey-faint': '#62666d',
      '--admin-rule': 'rgba(255, 255, 255, 0.08)',
      '--admin-rule-strong': 'rgba(255, 255, 255, 0.12)',
      '--admin-stroke': 'rgba(255, 255, 255, 0.26)',
      '--admin-signal': '#ec4624',
      '--admin-hairline': '0.5px',
      '--admin-radius-pill': '9999px',
      '--admin-radius-frame': '10px',
      '--admin-weight-regular': '400',
      '--admin-weight-medium': '510',
    }
    for (const [name, value] of Object.entries(expected)) {
      const reference = admin.get(name)?.match(/^var\((--leon-[a-z-]+)\)$/)
      expect(reference, name).not.toBeNull()
      expect(shared.get(reference![1]), name).toBe(value)
    }
  })
})
