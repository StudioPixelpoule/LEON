/**
 * GET /api/health (AUTO-1, MISE-À-JOUR-1): busy while a playback or an upload
 * is under way, and nothing else than the version and that yes or no about
 * the activity: not which activity, nor who, nor which file.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { GET } from '@/app/api/health/route'
import { ActivityTracker } from '@/lib/server-activity'

const THREE_MINUTES = 3 * 60 * 1000

let now = 0

async function health(): Promise<Record<string, unknown>> {
  const response = await GET()
  expect(response.status).toBe(200)
  return (await response.json()) as Record<string, unknown>
}

beforeEach(() => {
  now = 1_000_000
  // A fresh tracker with a simulated clock, in place of the process one
  globalThis.__leonActivityTracker = new ActivityTracker(() => now)
  globalThis.__leonPlaybackActivityTracker = undefined
})

describe('GET /api/health', () => {
  it('is not busy at startup', async () => {
    expect((await health()).busy).toBe(false)
  })

  it('is busy during an upload, then free 3 minutes after its last chunk', async () => {
    globalThis.__leonActivityTracker?.record('upload')
    expect((await health()).busy).toBe(true)
    now += THREE_MINUTES
    expect((await health()).busy).toBe(false)
  })

  it('is busy during a playback, as before', async () => {
    globalThis.__leonActivityTracker?.record('playback')
    expect((await health()).busy).toBe(true)
  })

  it('adds nothing to the answer during an upload', async () => {
    const idle = await health()
    globalThis.__leonActivityTracker?.record('upload')
    const busy = await health()
    const keys = ['busy', 'status', 'timestamp', 'uptime', 'version']
    expect(Object.keys(idle).sort()).toEqual(keys)
    expect(Object.keys(busy).sort()).toEqual(keys)
    expect(busy.busy).toBe(true)
  })

  it('cannot be cached', async () => {
    const response = await GET()
    expect(response.headers.get('cache-control')).toContain('no-store')
  })
})
