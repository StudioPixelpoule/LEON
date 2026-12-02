import { describe, it, expect } from 'vitest'
import {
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
  ])('refuses a %s', (_label, value) => {
    expect(safeRedirectPath(value)).toBeNull()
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

  it('round-trips with loginUrlFor', () => {
    const url = loginUrlFor('/films', '?genre=drame&tri=annee')
    expect(url).toBe('/login?redirect=%2Ffilms%3Fgenre%3Ddrame%26tri%3Dannee')
    expect(postLoginDestination(url.slice('/login'.length))).toBe('/films?genre=drame&tri=annee')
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
