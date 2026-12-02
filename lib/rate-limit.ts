/**
 * Small in-memory rate limiter for the public authentication routes.
 * One LEON instance runs in production, so a process-wide map is enough.
 */

interface Bucket {
  count: number
  resetAt: number
}

const buckets = new Map<string, Bucket>()
const MAX_BUCKETS = 5000

/** Client address as seen by Cloudflare, falling back to the proxy header. */
export function getClientAddress(request: Request): string {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  )
}

/**
 * Count one attempt for `key`. Returns false once `limit` attempts have been
 * made within `windowMs`.
 */
export function allowAttempt(key: string, limit: number, windowMs: number, now: number = Date.now()): boolean {
  const bucket = buckets.get(key)

  if (!bucket || bucket.resetAt <= now) {
    if (buckets.size >= MAX_BUCKETS) {
      buckets.forEach((value, name) => {
        if (value.resetAt <= now) buckets.delete(name)
      })
      // Still full of live buckets: drop them all rather than grow without bound
      if (buckets.size >= MAX_BUCKETS) buckets.clear()
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }

  bucket.count += 1
  return bucket.count <= limit
}

/** Test helper. */
export function resetRateLimits(): void {
  buckets.clear()
}
