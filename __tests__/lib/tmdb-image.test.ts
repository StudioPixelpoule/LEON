import { readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import {
  TMDB_WIDTH_LADDERS,
  createTmdbLoader,
  isTmdbImageUrl,
  parseTmdbImageUrl,
  pickTmdbWidth,
  proxyImageUrl,
  tmdbImageUrl,
  tmdbImageUrlAtCap,
  withTmdbSize,
  type TmdbImageKind,
} from '@/lib/images/tmdb-image'

const POSTER = 'https://image.tmdb.org/t/p/w500/gSJzgltK1mx2m6SNQhStbXiqu7l.jpg'
const BACKDROP = 'https://image.tmdb.org/t/p/original/6e2yeFZgtD7RKpUYEOjj5v7oAUz.jpg'
const STILL = 'https://image.tmdb.org/t/p/w500/abcStill123.jpg'
const PROFILE = 'https://image.tmdb.org/t/p/w185/abcProfile123.jpg'
const SUPABASE = 'https://xyz.supabase.co/storage/v1/object/public/posters/w500/my.jpg'

describe('parseTmdbImageUrl', () => {
  it('splits size and file path', () => {
    expect(parseTmdbImageUrl(BACKDROP)).toEqual({ size: 'original', filePath: '/6e2yeFZgtD7RKpUYEOjj5v7oAUz.jpg' })
    expect(parseTmdbImageUrl(POSTER)).toEqual({ size: 'w500', filePath: '/gSJzgltK1mx2m6SNQhStbXiqu7l.jpg' })
    expect(parseTmdbImageUrl('https://image.tmdb.org/t/p/h632/p.png')).toEqual({ size: 'h632', filePath: '/p.png' })
  })

  it.each([
    ['empty', ''],
    ['null', null],
    ['undefined', undefined],
    ['number', 42],
    ['supabase upload', SUPABASE],
    ['local placeholder', '/placeholder-poster.svg'],
    ['proxy url', proxyImageUrl(POSTER)],
    ['http scheme', 'http://image.tmdb.org/t/p/w500/x.jpg'],
    ['other host', 'https://images.tmdb.org/t/p/w500/x.jpg'],
    ['missing file', 'https://image.tmdb.org/t/p/w500/'],
    ['missing size', 'https://image.tmdb.org/t/p//x.jpg'],
    ['unknown size token', 'https://image.tmdb.org/t/p/big/x.jpg'],
    ['nested path', 'https://image.tmdb.org/t/p/w500/a/x.jpg'],
    ['query string', 'https://image.tmdb.org/t/p/w500/x.jpg?v=1'],
    ['no extension', 'https://image.tmdb.org/t/p/w500/x'],
  ])('rejects %s', (_label, value) => {
    expect(parseTmdbImageUrl(value)).toBeNull()
    expect(isTmdbImageUrl(value)).toBe(false)
  })
})

describe('pickTmdbWidth', () => {
  it('returns the next TMDB size up for each kind', () => {
    expect(pickTmdbWidth('poster', 1)).toBe(92)
    expect(pickTmdbWidth('poster', 92)).toBe(92)
    expect(pickTmdbWidth('poster', 93)).toBe(154)
    expect(pickTmdbWidth('poster', 240)).toBe(342)
    expect(pickTmdbWidth('poster', 480)).toBe(500)
    expect(pickTmdbWidth('backdrop', 300)).toBe(300)
    expect(pickTmdbWidth('backdrop', 640)).toBe(780)
    expect(pickTmdbWidth('backdrop', 1080)).toBe(1280)
    expect(pickTmdbWidth('profile', 45)).toBe(45)
    expect(pickTmdbWidth('profile', 160)).toBe(185)
    expect(pickTmdbWidth('still', 150)).toBe(185)
    expect(pickTmdbWidth('still', 320)).toBe(500)
  })

  it('caps at the largest size of the kind, never original', () => {
    expect(pickTmdbWidth('poster', 3840)).toBe(500)
    expect(pickTmdbWidth('backdrop', 3840)).toBe(1280)
    expect(pickTmdbWidth('profile', 1000)).toBe(185)
    expect(pickTmdbWidth('still', 1920)).toBe(500)
  })

  it('gives the cap for invalid widths', () => {
    expect(pickTmdbWidth('backdrop', 0)).toBe(1280)
    expect(pickTmdbWidth('backdrop', -5)).toBe(1280)
    expect(pickTmdbWidth('backdrop', Number.NaN)).toBe(1280)
    expect(pickTmdbWidth('backdrop', Number.POSITIVE_INFINITY)).toBe(1280)
  })
})

describe('withTmdbSize / tmdbImageUrl', () => {
  it('replaces only the size segment', () => {
    expect(withTmdbSize(BACKDROP, 'w1280')).toBe('https://image.tmdb.org/t/p/w1280/6e2yeFZgtD7RKpUYEOjj5v7oAUz.jpg')
    expect(tmdbImageUrl(POSTER, 'poster', 200)).toBe('https://image.tmdb.org/t/p/w342/gSJzgltK1mx2m6SNQhStbXiqu7l.jpg')
    expect(tmdbImageUrl(BACKDROP, 'backdrop', 2880)).toBe('https://image.tmdb.org/t/p/w1280/6e2yeFZgtD7RKpUYEOjj5v7oAUz.jpg')
    expect(tmdbImageUrl(STILL, 'still', 90)).toBe('https://image.tmdb.org/t/p/w92/abcStill123.jpg')
    expect(tmdbImageUrl(PROFILE, 'profile', 200)).toBe(PROFILE)
  })

  it('leaves any other URL unchanged', () => {
    for (const url of [SUPABASE, '/placeholder-backdrop.png', '', 'not a url', 'https://image.tmdb.org/t/p/w500/']) {
      expect(withTmdbSize(url, 'w92')).toBe(url)
      expect(tmdbImageUrl(url, 'poster', 100)).toBe(url)
      expect(tmdbImageUrlAtCap(url, 'backdrop')).toBe(url)
    }
  })

  it('sizes full-screen posters at the cap', () => {
    expect(tmdbImageUrlAtCap(BACKDROP, 'backdrop')).toBe('https://image.tmdb.org/t/p/w1280/6e2yeFZgtD7RKpUYEOjj5v7oAUz.jpg')
  })
})

describe('createTmdbLoader', () => {
  it('maps the requested width to a TMDB URL', () => {
    const loader = createTmdbLoader('backdrop')
    expect(loader({ src: BACKDROP, width: 750 })).toBe('https://image.tmdb.org/t/p/w780/6e2yeFZgtD7RKpUYEOjj5v7oAUz.jpg')
  })

  it('wraps the sized URL in the proxy when asked', () => {
    const loader = createTmdbLoader('still', true)
    expect(loader({ src: STILL, width: 150 })).toBe(
      `/api/proxy-image?url=${encodeURIComponent('https://image.tmdb.org/t/p/w185/abcStill123.jpg')}`
    )
  })

  it('returns non-TMDB sources as they are', () => {
    expect(createTmdbLoader('poster')({ src: '/placeholder-poster.svg', width: 500 })).toBe('/placeholder-poster.svg')
    expect(createTmdbLoader('poster', true)({ src: SUPABASE, width: 500 })).toBe(SUPABASE)
  })

  it('never produces an original URL', () => {
    const kinds: TmdbImageKind[] = ['poster', 'backdrop', 'profile', 'still']
    for (const kind of kinds) {
      for (const width of [16, 45, 300, 640, 1080, 1920, 3840]) {
        expect(createTmdbLoader(kind)({ src: BACKDROP, width })).not.toContain('/original/')
      }
    }
  })
})

describe('next.config.js srcset widths', () => {
  it('offers every TMDB width as a srcset candidate', () => {
    const config = readFileSync(path.join(__dirname, '../../next.config.js'), 'utf8')
    const match = /imageSizes:\s*\[([^\]]*)\]/.exec(config)
    expect(match).not.toBeNull()
    const imageSizes = match![1].split(',').map((s) => Number(s.trim()))
    const ladderWidths = new Set(Object.values(TMDB_WIDTH_LADDERS).flat())
    for (const width of ladderWidths) {
      // 1280 is a deviceSizes entry
      if (width === 1280) continue
      expect(imageSizes).toContain(width)
    }
    expect(config).toMatch(/deviceSizes:\s*\[[^\]]*\b1280\b/)
  })
})
