/**
 * lib/http/catalog-etag.ts: ETag computation and If-None-Match matching.
 */

import { describe, it, expect } from 'vitest'
import {
  CATALOG_CACHE_CONTROL,
  catalogResponse,
  computeCatalogEtag,
  createEtagMemo,
  ifNoneMatchHits,
} from '@/lib/http/catalog-etag'

describe('computeCatalogEtag', () => {
  it('is weak and stable for the same content and parameters', () => {
    const a = computeCatalogEtag({ sort: 'recent', limit: 0 }, [{ id: 1 }])
    const b = computeCatalogEtag({ limit: 0, sort: 'recent' }, [{ id: 1 }])
    expect(a).toMatch(/^W\/"[A-Za-z0-9_-]+"$/)
    expect(b).toBe(a)
  })

  it('changes with the content or the parameters', () => {
    const base = computeCatalogEtag({ limit: 0 }, [{ id: 1 }])
    expect(computeCatalogEtag({ limit: 0 }, [{ id: 2 }])).not.toBe(base)
    expect(computeCatalogEtag({ limit: 5 }, [{ id: 1 }])).not.toBe(base)
  })
})

describe('ifNoneMatchHits', () => {
  const etag = 'W/"abc"'
  it.each([
    ['W/"abc"', true],
    ['"abc"', true],
    ['W/"old", W/"abc"', true],
    ['*', true],
    ['W/"old"', false],
    ['', false],
    [null, false],
  ])('%s → %s', (header, expected) => {
    expect(ifNoneMatchHits(header, etag)).toBe(expected)
  })
})

describe('catalogResponse', () => {
  it('builds no body for a 304', async () => {
    let built = 0
    const request = new Request('http://localhost/x', { headers: { 'If-None-Match': 'W/"abc"' } })
    const response = catalogResponse(request, 'W/"abc"', () => {
      built++
      return {}
    })
    expect(response.status).toBe(304)
    expect(built).toBe(0)
    expect(await response.text()).toBe('')
    expect(response.headers.get('cache-control')).toBe(CATALOG_CACHE_CONTROL)
  })

  it('sends the body with the ETag otherwise', async () => {
    const response = catalogResponse(new Request('http://localhost/x'), 'W/"abc"', () => ({ ok: true }))
    expect(response.status).toBe(200)
    expect(response.headers.get('etag')).toBe('W/"abc"')
    expect(await response.json()).toEqual({ ok: true })
  })
})

describe('createEtagMemo', () => {
  it('computes once per memory state and key', () => {
    const memo = createEtagMemo()
    let computed = 0
    const compute = () => `W/"${++computed}"`
    expect(memo.get(1, 'a', compute)).toBe('W/"1"')
    expect(memo.get(1, 'a', compute)).toBe('W/"1"')
    expect(memo.get(1, 'b', compute)).toBe('W/"2"')
    // Memory rebuilt: everything is computed again
    expect(memo.get(2, 'a', compute)).toBe('W/"3"')
  })
})
