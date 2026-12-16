/**
 * POST /api/incidents (ALERTES-1): a report from the browser. Signed-in
 * members only, content checked, frequency bounded, an empty answer.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const env = vi.hoisted(() => ({
  signedIn: true,
  noted: [] as unknown[],
}))

vi.mock('@/lib/api-auth', () => ({
  requireAuth: async () => (
    env.signedIn
      ? { user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'marie@example.test' }, error: null }
      : { user: null, error: 'Non authentifié', status: 401 }
  ),
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

vi.mock('@/lib/incidents/record', () => ({
  noteIncident: (input: unknown) => { env.noted.push(input) },
}))

import { POST } from '@/app/api/incidents/route'
import { resetRateLimits } from '@/lib/rate-limit'

const DUNE = '11111111-1111-4111-8111-111111111111'
const EPISODE = '22222222-2222-4222-8222-222222222222'

function post(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/incidents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

beforeEach(() => {
  env.signedIn = true
  env.noted = []
  resetRateLimits()
})

describe('POST /api/incidents', () => {
  it('refuses a visitor who is not signed in', async () => {
    env.signedIn = false
    const response = await POST(post({ kind: 'page' }))
    expect(response.status).toBe(401)
    expect(env.noted).toHaveLength(0)
  })

  it('notes a valid report and answers 204, empty', async () => {
    const response = await POST(post({ kind: 'playback_start', mediaId: DUNE, detail: 'manifestLoadError\n404' }))
    expect(response.status).toBe(204)
    expect(await response.text()).toBe('')
    expect(env.noted).toEqual([{
      kind: 'playback_start',
      source: 'browser',
      userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      title: { mediaId: DUNE },
      detail: 'manifestLoadError 404',
    }])
  })

  it('takes an episode, or no title at all', async () => {
    await POST(post({ kind: 'subtitles', episodeId: EPISODE }))
    await POST(post({ kind: 'page' }))
    expect(env.noted).toMatchObject([{ title: { episodeId: EPISODE } }, { title: null, detail: null }])
  })

  it.each([
    ['an unknown kind', { kind: 'disk_on_fire' }],
    ['no kind', { mediaId: DUNE }],
    ['an id that is no UUID', { kind: 'sheet', mediaId: "1' or '1'='1" }],
    ['two titles', { kind: 'sheet', mediaId: DUNE, episodeId: EPISODE }],
    ['a detail that is not text', { kind: 'other', detail: { a: 1 } }],
    ['a list', [{ kind: 'other' }]],
    ['no JSON', 'kind=other'],
    ['a body over 2 KB', { kind: 'other', detail: 'x'.repeat(3000) }],
  ])('refuses %s with an empty 400', async (_, body) => {
    const response = await POST(post(body))
    expect(response.status).toBe(400)
    expect(await response.text()).toBe('')
    expect(env.noted).toHaveLength(0)
  })

  it('cuts a long detail', async () => {
    await POST(post({ kind: 'other', detail: 'y'.repeat(1000) }))
    expect((env.noted[0] as { detail: string }).detail).toHaveLength(300)
  })

  it('drops reports above 20 per member in ten minutes, without saying so', async () => {
    for (let index = 0; index < 25; index++) {
      const response = await POST(post({ kind: 'page' }))
      expect(response.status).toBe(204)
    }
    expect(env.noted).toHaveLength(20)
  })
})
