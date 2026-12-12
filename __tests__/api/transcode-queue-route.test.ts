/**
 * /api/admin/transcode-queue (ADMIN-3A): dismissing and retrying failures, the reason
 * of a pause in the state, and the actions no screen sends refused. The
 * service is simulated: its own behaviour is covered by
 * transcoding-manual-pause.test.ts.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const state = vi.hoisted(() => ({
  admin: true,
  dismissCalls: [] as Array<string | undefined>,
  failed: ['f1', 'f2'] as string[],
  calls: [] as string[],
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => state.admin
    ? { user: { id: 'admin-id', email: 'admin@example.test' }, error: null }
    : { user: null, error: 'Accès réservé aux administrateurs', status: 403 },
  authErrorResponse: (message: string, status: number) =>
    new Response(JSON.stringify({ error: message }), { status }),
}))

vi.mock('@/lib/transcoding-service', () => ({
  default: {
    dismissFailed: async (jobId?: string) => {
      state.dismissCalls.push(jobId)
      const before = state.failed.length
      state.failed = jobId === undefined ? [] : state.failed.filter(id => id !== jobId)
      return before - state.failed.length
    },
    retryFailed: async (jobId: string) => {
      state.calls.push(`retry:${jobId}`)
      if (!state.failed.includes(jobId)) return { found: false, job: null }
      state.failed = state.failed.filter(id => id !== jobId)
      return { found: true, job: { id: 'new-job' } }
    },
    getFailedJobs: () => state.failed.map(id => ({ id })),
    getQueue: () => [],
    getStats: async () => ({
      isRunning: true,
      isPaused: true,
      suspendedForPlayback: false,
      pauseReason: 'manual',
      failedFiles: state.failed.length,
    }),
  },
}))

function post(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/admin/transcode-queue', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

async function call(body: unknown) {
  const { POST } = await import('@/app/api/admin/transcode-queue/route')
  const response = await POST(post(body))
  return { status: response.status, json: await response.json() }
}

// These routes act only on LEON of the NAS (lib/nas-only.ts): these tests stand on it
beforeEach(() => {
  vi.stubEnv('LEON_BACKGROUND_JOBS', 'on')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('POST /api/admin/transcode-queue', () => {
  beforeEach(() => {
    state.admin = true
    state.dismissCalls = []
    state.failed = ['f1', 'f2']
    state.calls = []
  })

  it('dismisses one failure by its id', async () => {
    const { status, json } = await call({ action: 'dismiss-failed', jobId: 'f1' })
    expect(status).toBe(200)
    expect(state.dismissCalls).toEqual(['f1'])
    expect(json.success).toBe(true)
    expect(json.stats.failedFiles).toBe(1)
  })

  it('dismisses every failure without an id', async () => {
    const { json } = await call({ action: 'dismiss-failed' })
    expect(state.dismissCalls).toEqual([undefined])
    expect(json.success).toBe(true)
    expect(json.message).toBe('2 échec(s) effacé(s)')
    expect(json.stats.failedFiles).toBe(0)
  })

  it('reports an unknown failure id', async () => {
    const { json } = await call({ action: 'dismiss-failed', jobId: 'nope' })
    expect(json.success).toBe(false)
    expect(json.stats.failedFiles).toBe(2)
  })

  it('refuses a malformed id', async () => {
    const { status } = await call({ action: 'dismiss-failed', jobId: 42 })
    expect(status).toBe(400)
    expect(state.dismissCalls).toEqual([])
  })

  it('refuses a non-administrator', async () => {
    state.admin = false
    const { status } = await call({ action: 'dismiss-failed' })
    expect(status).toBe(403)
    expect(state.dismissCalls).toEqual([])
  })

  it('retries a failure by its id', async () => {
    const { status, json } = await call({ action: 'retry-failed', jobId: 'f2' })
    expect(status).toBe(200)
    expect(state.calls).toEqual(['retry:f2'])
    expect(json.success).toBe(true)
    expect(json.stats.failedFiles).toBe(1)
  })

  it('reports an unknown failure to retry, and requires an id', async () => {
    expect((await call({ action: 'retry-failed', jobId: 'nope' })).json.success).toBe(false)
    expect((await call({ action: 'retry-failed' })).status).toBe(400)
    expect(state.calls).toEqual(['retry:nope'])
  })

  it('lists the failures', async () => {
    const { GET } = await import('@/app/api/admin/transcode-queue/route')
    const response = await GET(new NextRequest('http://localhost/api/admin/transcode-queue'))
    const json = await response.json()
    expect(json.failedJobs).toEqual([{ id: 'f1' }, { id: 'f2' }])
  })

  it('gives the reason of the pause in the state', async () => {
    const { json } = await call({ action: 'dismiss-failed', jobId: 'f1' })
    expect(json.stats.isPaused).toBe(true)
    expect(json.stats.pauseReason).toBe('manual')
  })

  it('refuses the actions no screen sends, without touching the queue', async () => {
    for (const action of ['start', 'pause', 'resume', 'stop', 'move-up', 'move-down', 'reorder', 'remove-duplicates']) {
      const { status } = await call({ action, jobId: 'f1', jobIds: ['f1'] })
      expect(status).toBe(400)
    }
    expect((await call({ action: 'remove', jobIds: ['f1'] })).status).toBe(400)
    expect(state.calls).toEqual([])
    expect(state.dismissCalls).toEqual([])
  })
})
