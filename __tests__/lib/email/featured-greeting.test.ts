/**
 * « Le film de la semaine » (default, Lionel's choice, no wide picture) and
 * the first name of the greeting (simple, compound, an address, empty):
 * COURRIELS-2c.
 */

import { describe, it, expect, vi } from 'vitest'

// The store module reaches Supabase only when called; nothing is called here
vi.mock('@/lib/supabase', () => ({ createSupabaseAdmin: () => { throw new Error('no database in this test') } }))

import { parseAdjustments } from '@/lib/email/edition-store'
import { defaultFeaturedKey, featureCandidate, resolveFeaturedKey, type FeatureCandidate } from '@/lib/email/featured'
import { greeting, greetingName } from '@/lib/email/greeting'
import type { DigestEntry } from '@/lib/email/digest'

const CANDIDATES: FeatureCandidate[] = [
  { key: 'film:toy', rating: 8.2, wide: false },
  { key: 'film:sirat', rating: 7.4, wide: true },
  { key: 'episodes:ovnis', rating: 7.4, wide: true },
  { key: 'film:old', rating: null, wide: true },
]

describe('the film of the week', () => {
  it('is by default the best rated new title that has a wide picture', () => {
    expect(defaultFeaturedKey(CANDIDATES)).toBe('film:sirat')
  })

  it('keeps the digest’s order on equal ratings, and puts unrated titles last', () => {
    expect(defaultFeaturedKey([CANDIDATES[2], CANDIDATES[1]])).toBe('episodes:ovnis')
    expect(defaultFeaturedKey([CANDIDATES[3], CANDIDATES[1]])).toBe('film:sirat')
    expect(defaultFeaturedKey([CANDIDATES[3]])).toBe('film:old')
  })

  it('is Lionel’s choice when he made one, even less well rated', () => {
    expect(resolveFeaturedKey(CANDIDATES, 'film:old')).toBe('film:old')
    expect(resolveFeaturedKey(CANDIDATES, null)).toBe('film:sirat')
  })

  it('falls back to LEON’s choice when Lionel’s title is gone or has no wide picture', () => {
    expect(resolveFeaturedKey(CANDIDATES, 'film:gone')).toBe('film:sirat')
    expect(resolveFeaturedKey(CANDIDATES, 'film:toy')).toBe('film:sirat')
  })

  it('is nobody when no new title has a wide picture', () => {
    expect(defaultFeaturedKey([CANDIDATES[0]])).toBeNull()
    expect(resolveFeaturedKey([CANDIDATES[0]], 'film:toy')).toBeNull()
    expect(defaultFeaturedKey([])).toBeNull()
  })

  it('only takes TMDB wide pictures', () => {
    const entry = (backdropUrl: string | null): DigestEntry => ({
      kind: 'film', id: 'a', title: 'A', year: 2020, posterUrl: null, addedAt: new Date(), rating: 7, backdropUrl,
    })
    expect(featureCandidate(entry('https://image.tmdb.org/t/p/original/a.jpg'))).toEqual({ key: 'film:a', rating: 7, wide: true })
    expect(featureCandidate(entry('https://tracker.example/a.jpg')).wide).toBe(false)
    expect(featureCandidate(entry(null)).wide).toBe(false)
  })
})

describe('the greeting', () => {
  it('uses a simple first name', () => {
    expect(greetingName('Marie')).toBe('Marie')
    expect(greeting('Marie')).toBe('Salut Marie,')
    expect(greetingName('  Zoé  ')).toBe('Zoé')
  })

  it('keeps a compound first name, and the first of two words', () => {
    expect(greetingName('Jean-Pierre')).toBe('Jean-Pierre')
    expect(greetingName('Marie Dupont')).toBe('Marie')
    expect(greetingName('Jean-Pierre Martin')).toBe('Jean-Pierre')
    expect(greetingName('N’Golo')).toBe('N’Golo')
  })

  it('puts a capital on a name typed in lower case, and keeps one typed with capitals', () => {
    expect(greetingName('marie')).toBe('Marie')
    expect(greetingName('jean-pierre')).toBe('Jean-Pierre')
    expect(greetingName('McLean')).toBe('McLean')
  })

  it('says « Salut, » for an address, digits, more than two words or nothing', () => {
    expect(greetingName('lv@pixelpoule.com')).toBeNull()
    expect(greetingName('lionel42')).toBeNull()
    expect(greetingName('Le salon de Marie')).toBeNull()
    expect(greetingName('lionel.vernay')).toBeNull()
    expect(greetingName('')).toBeNull()
    expect(greetingName('   ')).toBeNull()
    expect(greetingName(null)).toBeNull()
    expect(greetingName(undefined)).toBeNull()
    expect(greeting('lv@pixelpoule.com')).toBe('Salut,')
    expect(greeting('')).toBe('Salut,')
  })
})

describe('the choice as the database keeps it', () => {
  it('reads « featured » from the adjustments, and nothing from adjustments saved before', () => {
    expect(parseAdjustments({ order: null, added: [], discoveries: null, featured: 'episodes:abc-1' }).featured).toBe('episodes:abc-1')
    expect(parseAdjustments({ order: null, added: [], discoveries: null }).featured).toBeNull()
    expect(parseAdjustments({ featured: 'film:<script>' }).featured).toBeNull()
  })
})
