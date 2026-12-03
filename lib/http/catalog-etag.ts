/**
 * Conditional answers for the catalog lists (/api/media/grouped, /api/series/list).
 *
 * The movie list weighs about 1 MB before compression and the screens ask for
 * it at every visit and every time the tab comes back to the front. These
 * helpers let the browser keep the last answer and ask "has it changed?":
 *
 * - every answer carries a weak ETag computed from what it contains (the list
 *   itself and the parameters that shape it), so it changes as soon as the
 *   content changes, whether the list came from server memory or Supabase;
 * - `Cache-Control: private, no-cache` lets the browser store the answer but
 *   makes it ask again every time (never `no-store`, which forbids storing);
 * - a request whose If-None-Match matches gets a 304 without a body, and the
 *   browser hands the stored list to the page as a normal 200.
 *
 * The ETag is weak (W/"...") on purpose: Cloudflare drops strong ETags when it
 * compresses a response, and the answer only needs to be equivalent, not
 * byte-identical (the `cached` flag differs between two equivalent answers).
 */

import { createHash } from 'crypto'
import { NextResponse } from 'next/server'

/** Store in the browser, but check with LEON before every use. */
export const CATALOG_CACHE_CONTROL = 'private, no-cache'

/**
 * Weak ETag of a list and the parameters that shaped it.
 *
 * @param params the effective parameters of the request (after the admin-only
 *   ones were dropped for other users), so two requests that get the same
 *   answer share the same ETag
 * @param data the list as it will be sent
 */
export function computeCatalogEtag(params: Record<string, string | number | boolean>, data: unknown): string {
  const keys = Object.keys(params).sort()
  const canonicalParams = keys.map(key => `${key}=${String(params[key])}`).join('&')
  const hash = createHash('sha1')
    .update(canonicalParams)
    .update('\n')
    .update(JSON.stringify(data))
    .digest('base64url')
  return `W/"${hash}"`
}

/** Opaque part of an entity tag, without the weak marker. */
function opaqueTag(tag: string): string {
  return tag.trim().replace(/^W\//, '')
}

/**
 * True when the If-None-Match header names this ETag (weak comparison, as
 * HTTP requires for If-None-Match). Handles lists and `*`.
 */
export function ifNoneMatchHits(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false
  const wanted = opaqueTag(etag)
  return ifNoneMatch.split(',').some(candidate => {
    const tag = candidate.trim()
    return tag === '*' || (tag !== '' && opaqueTag(tag) === wanted)
  })
}

/**
 * Answers a catalog request: 304 without a body when the browser already has
 * this version, otherwise the JSON body. Both carry the ETag and the
 * Cache-Control header, as HTTP asks of a 304.
 *
 * @param buildBody only called for a 200, so a 304 never serializes the list
 */
export function catalogResponse(request: Request, etag: string, buildBody: () => unknown): NextResponse {
  const headers = {
    ETag: etag,
    'Cache-Control': CATALOG_CACHE_CONTROL,
  }

  if (ifNoneMatchHits(request.headers.get('if-none-match'), etag)) {
    return new NextResponse(null, { status: 304, headers })
  }

  return NextResponse.json(buildBody(), { headers })
}

/**
 * Remembers the ETag of each answer served from one state of a route's
 * memory, so that a 1 MB list is not hashed again at every visit. Forgets
 * everything as soon as the memory is rebuilt (new timestamp).
 */
export function createEtagMemo() {
  let stamp = -1
  const tags = new Map<string, string>()

  return {
    /** ETag for `key` within the memory built at `memoryStamp`, computed once. */
    get(memoryStamp: number, key: string, compute: () => string): string {
      if (memoryStamp !== stamp) {
        stamp = memoryStamp
        tags.clear()
      }
      const known = tags.get(key)
      if (known) return known
      const tag = compute()
      tags.set(key, tag)
      return tag
    },
  }
}
