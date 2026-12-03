// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'

const BACKDROP = 'https://image.tmdb.org/t/p/original/6e2yeFZgtD7RKpUYEOjj5v7oAUz.jpg'
const POSTER = 'https://image.tmdb.org/t/p/w500/gSJzgltK1mx2m6SNQhStbXiqu7l.jpg'
const STILL = 'https://image.tmdb.org/t/p/w500/abcStill123.jpg'

function attrs(html: string): { src: string; srcset: string; sizes: string | null } {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const img = doc.querySelector('img')
  if (!img) throw new Error('no <img> rendered')
  return { src: img.getAttribute('src') ?? '', srcset: img.getAttribute('srcset') ?? '', sizes: img.getAttribute('sizes') }
}

describe('TmdbImage', () => {
  it('serves a full-screen backdrop straight from TMDB, capped at w1280', () => {
    const { src, srcset, sizes } = attrs(
      renderToStaticMarkup(<TmdbImage src={BACKDROP} kind="backdrop" sizes={IMAGE_SIZES.fullBleed} alt="" fill />)
    )
    expect(sizes).toBe('100vw')
    expect(srcset).toContain('https://image.tmdb.org/t/p/w1280/6e2yeFZgtD7RKpUYEOjj5v7oAUz.jpg')
    expect(`${src} ${srcset}`).not.toContain('/original/')
    expect(`${src} ${srcset}`).not.toContain('/_next/image')
  })

  it('offers poster sizes up to w500 for row cards', () => {
    const { srcset, sizes } = attrs(
      renderToStaticMarkup(
        <TmdbImage src={POSTER} kind="poster" sizes={IMAGE_SIZES.rowPoster} alt="x" width={240} height={360} />
      )
    )
    expect(sizes).toBe(IMAGE_SIZES.rowPoster)
    expect(srcset).toContain('/t/p/w342/')
    expect(srcset).toContain('/t/p/w500/')
    expect(srcset).not.toMatch(/\/t\/p\/w(780|1280)\//)
    expect(srcset).not.toContain('/_next/image')
  })

  it('serves episode stills straight from TMDB, sized, without the proxy', () => {
    const { src, srcset } = attrs(
      renderToStaticMarkup(
        <TmdbImage src={STILL} kind="still" sizes={IMAGE_SIZES.playerEpisodeThumbnail} alt="e" fill />
      )
    )
    const urls = [src, ...srcset.split(',').map((c) => c.trim().split(' ')[0])]
    for (const url of urls) {
      expect(url).toMatch(/^https:\/\/image\.tmdb\.org\/t\/p\/w(92|185|300|500)\/abcStill123\.jpg$/)
    }
    expect(urls.join(' ')).not.toContain('/api/proxy-image')
  })

  it('shows any other source as it is, without the optimizer', () => {
    const { src, srcset } = attrs(
      renderToStaticMarkup(
        <TmdbImage src="/placeholder-poster.svg" kind="poster" sizes={IMAGE_SIZES.rowPoster} alt="p" width={240} height={360} />
      )
    )
    expect(src).toBe('/placeholder-poster.svg')
    expect(srcset).toBe('')
  })

  it('shows a non-TMDB episode still as it is', () => {
    const upload = 'https://xyz.supabase.co/storage/v1/object/public/stills/ep.jpg'
    const { src, srcset } = attrs(
      renderToStaticMarkup(
        <TmdbImage src={upload} kind="still" sizes={IMAGE_SIZES.episodeStill} alt="e" width={160} height={90} />
      )
    )
    expect(src).toBe(upload)
    expect(srcset).toBe('')
  })
})
