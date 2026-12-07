import { describe, it, expect } from 'vitest'
import {
  MAX_REDIRECT_LENGTH,
  isPublicPath,
  loginUrlFor,
  postLoginDestination,
  safeRedirectPath,
} from '@/lib/safe-redirect'

describe('safeRedirectPath', () => {
  it.each([
    '/',
    '/films',
    '/series',
    '/ma-liste',
    '/movie/1234',
    '/films?genre=drame&tri=annee',
    '/series?q=les%20revenants#saison-2',
    '/films?next=https://example.com',
    '/admin?vue=transcodage',
    '/admin?vue=mediatheque&onglet=demandes',
    '/admin?vue=mediatheque#demandes',
    '/films?q=a//b',
    '/films?q=%2F%2Fevil.example',
    '/%2F%2Fevil.example',
    '/films/../series',
  ])('accepts the internal path %s', path => {
    expect(safeRedirectPath(path)).toBe(path)
  })

  it.each([
    ['protocol-relative address', '//evil.example'],
    ['protocol-relative address with a path', '//evil.example/films'],
    ['backslash read as a slash by browsers', '/\\evil.example'],
    ['backslash further in the path', '/films\\..\\evil'],
    ['full address', 'https://evil.example/films'],
    ['full address without TLS', 'http://evil.example'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['data scheme', 'data:text/html,<script>alert(1)</script>'],
    ['relative path', 'films'],
    ['tab dropped by browsers, leaving //', '/\t/evil.example'],
    ['line break dropped by browsers, leaving //', '/\n/evil.example'],
    ['leading space', ' /films'],
    ['empty value', ''],
    ['dot segment leading to //', '/..//evil.example'],
    ['single dot segment leading to //', '/.//evil.example'],
    ['encoded dot segment leading to //', '/%2e%2e//evil.example'],
    ['dot segment further in the path', '/films/..//evil.example'],
    ['protocol-relative address with parameters', '//evil.example?vue=transcodage'],
    ['parameters far too long', `/admin?vue=transcodage&q=${'x'.repeat(MAX_REDIRECT_LENGTH)}`],
  ])('refuses a %s', (_label, value) => {
    expect(safeRedirectPath(value)).toBeNull()
  })

  it('accepts a path up to the length limit and refuses one character more', () => {
    const atLimit = `/films?q=${'x'.repeat(MAX_REDIRECT_LENGTH - '/films?q='.length)}`
    expect(atLimit).toHaveLength(MAX_REDIRECT_LENGTH)
    expect(safeRedirectPath(atLimit)).toBe(atLimit)
    expect(safeRedirectPath(`${atLimit}x`)).toBeNull()
  })

  it('refuses a missing value', () => {
    expect(safeRedirectPath(null)).toBeNull()
    expect(safeRedirectPath(undefined)).toBeNull()
  })
})

describe('postLoginDestination', () => {
  it('goes to the home page without a redirect parameter', () => {
    expect(postLoginDestination('')).toBe('/')
    expect(postLoginDestination('?other=1')).toBe('/')
  })

  it('goes to the page asked for', () => {
    expect(postLoginDestination('?redirect=%2Fseries')).toBe('/series')
    expect(postLoginDestination('?redirect=/ma-liste')).toBe('/ma-liste')
    expect(postLoginDestination('?a=1&redirect=%2Fmovie%2F42')).toBe('/movie/42')
  })

  it('keeps the query string of the page asked for', () => {
    expect(postLoginDestination('?redirect=%2Ffilms%3Fgenre%3Ddrame%26tri%3Dannee')).toBe(
      '/films?genre=drame&tri=annee'
    )
  })

  it.each([
    '?redirect=%2F%2Fevil.example',
    '?redirect=//evil.example',
    '?redirect=%2F%5Cevil.example',
    '?redirect=https%3A%2F%2Fevil.example',
    '?redirect=javascript%3Aalert(1)',
    '?redirect=%2F%09%2Fevil.example',
    '?redirect=',
    '?redirect=%E0%A4%A',
  ])('goes to the home page for %s', search => {
    expect(postLoginDestination(search)).toBe('/')
  })

  it('brings back to an admin entry with its parameters', () => {
    expect(postLoginDestination('?redirect=%2Fadmin%3Fvue%3Dtranscodage')).toBe('/admin?vue=transcodage')
  })

  it('goes to the home page when the way back is far too long', () => {
    const tooLong = `/films?q=${'x'.repeat(MAX_REDIRECT_LENGTH)}`
    expect(postLoginDestination(`?redirect=${encodeURIComponent(tooLong)}`)).toBe('/')
  })

  it.each(['%2F..%2F%2Fevil.example', '%2F%252e%252e%2F%2Fevil.example'])(
    'goes to the home page for a path leading to another site once resolved (%s)',
    encoded => {
      expect(postLoginDestination(`?redirect=${encoded}`)).toBe('/')
    }
  )

  it('round-trips with loginUrlFor', () => {
    const url = loginUrlFor('/films', '?genre=drame&tri=annee')
    expect(url).toBe('/login?redirect=%2Ffilms%3Fgenre%3Ddrame%26tri%3Dannee')
    expect(postLoginDestination(url.slice('/login'.length))).toBe('/films?genre=drame&tri=annee')
  })
})

describe('loginUrlFor', () => {
  it('keeps the path and the parameters of the page', () => {
    expect(loginUrlFor('/admin', '?vue=transcodage')).toBe('/login?redirect=%2Fadmin%3Fvue%3Dtranscodage')
    expect(loginUrlFor('/ma-liste', '')).toBe('/login?redirect=%2Fma-liste')
  })

  it('keeps the path alone when the parameters are too long', () => {
    expect(loginUrlFor('/admin', `?vue=transcodage&q=${'x'.repeat(MAX_REDIRECT_LENGTH)}`)).toBe(
      '/login?redirect=%2Fadmin'
    )
  })

  it.each([
    ['//evil.example', '?vue=transcodage'],
    ['/..//evil.example', ''],
    ['/\\evil.example', ''],
    [`/${'x'.repeat(MAX_REDIRECT_LENGTH)}`, ''],
  ])('gives the plain login page for an unusable path (%s)', (pathname, search) => {
    expect(loginUrlFor(pathname, search)).toBe('/login')
  })
})

describe('isPublicPath', () => {
  it('knows the pages that work without a session', () => {
    expect(isPublicPath('/login')).toBe(true)
    expect(isPublicPath('/mot-de-passe-oublie')).toBe(true)
    expect(isPublicPath('/choisir-mot-de-passe')).toBe(true)
  })

  it('does not take the others for public', () => {
    expect(isPublicPath('/films')).toBe(false)
    expect(isPublicPath('/login/extra')).toBe(false)
    expect(isPublicPath('/')).toBe(false)
  })
})
