/**
 * Refusals of the playback routes noted by the server (ALERTES-1).
 *
 * The case that started the ALERTES project: files whose name holds two dots
 * (« Le Rêve de Bobby..mkv ») were refused by every playback route, and
 * nobody knew until a member said so. Here the old path check comes back
 * (it refused any path containing ".."), and the refusal of /api/hls must
 * create an incident for the film, with its email to Lionel.
 *
 * Real route, real wrapper, real lib/incidents/record.ts; only the database,
 * the session and Resend are stood in for.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { FakeStore } from '../lib/incidents/fake-store'

const env = vi.hoisted(() => {
  // Read at import time by lib/path-validator.ts: a transcoded folder that does not exist
  process.env.MEDIA_ROOT = '/leon/media'
  process.env.TRANSCODED_DIR = '/nonexistent-leon-test/transcoded'
  return {
    signedIn: true,
    store: null as FakeStore | null,
    sent: [] as Array<{ to: string; subject: string; text: string }>,
  }
})

vi.mock('@/lib/api-auth', () => ({
  requireAuth: async () => (
    env.signedIn
      ? { user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'marie@example.test' }, error: null }
      : { user: null, error: 'Non authentifié', status: 401 }
  ),
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message }, { status }),
}))

// The path check as it was before POINTS-DOUBLES: any ".." is a traversal
vi.mock('@/lib/path-validator', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/path-validator')>()
  return {
    ...actual,
    validateMediaPath: (filepath: string | null | undefined, options?: Parameters<typeof actual.validateMediaPath>[1]) =>
      typeof filepath === 'string' && filepath.includes('..')
        ? { valid: false, error: 'Chemin invalide - path traversal détecté' }
        : actual.validateMediaPath(filepath, options),
  }
})

vi.mock('@/lib/incidents/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/incidents/store')>()
  return { ...actual, createSupabaseIncidentStore: () => env.store }
})

vi.mock('@/lib/email/send', () => ({
  sendEmail: async (email: { to: string; subject: string; text: string }) => {
    env.sent.push(email)
    return { status: 'sent', id: 'resend-test' }
  },
}))

import { GET } from '@/app/api/hls/route'
import { resetIncidentMemory } from '@/lib/incidents/record'
import { fakeStore } from '../lib/incidents/fake-store'

const BOBBY_PATH = '/leon/media/films/Le Rêve de Bobby..mkv'
const BOBBY = {
  kind: 'film' as const,
  mediaId: '44444444-4444-4444-8444-444444444444',
  episodeId: null,
  seriesId: null,
  label: 'Le Rêve de Bobby Kennedy',
}
const DUNE_PATH = '/leon/media/films/Dune.mkv'

function hls(path: string, extra = ''): NextRequest {
  return new NextRequest(`http://localhost/api/hls?path=${encodeURIComponent(path)}${extra}`)
}

/** Let the noting, which the route does not wait for, finish. */
async function settle(): Promise<void> {
  for (let round = 0; round < 20; round++) await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  process.env.LEON_BACKGROUND_JOBS = 'on'
  process.env.ADMIN_EMAILS = 'lionel@example.test'
  env.signedIn = true
  env.sent = []
  env.store = fakeStore()
  env.store.titles.set(`path:${BOBBY_PATH}`, BOBBY)
  env.store.titles.set(`path:${DUNE_PATH}`, { ...BOBBY, mediaId: '55555555-5555-4555-8555-555555555555', label: 'Dune' })
  env.store.names.set('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Marie')
  resetIncidentMemory()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
})

afterEach(() => {
  delete process.env.LEON_BACKGROUND_JOBS
  delete process.env.ADMIN_EMAILS
  vi.restoreAllMocks()
})

describe('a refusal of a playback route for a title of the catalogue', () => {
  it('« Bobby Kennedy »: the refused playlist creates an incident and its email', async () => {
    const response = await GET(hls(BOBBY_PATH))
    expect(response.status).toBe(400)
    await vi.waitFor(() => expect(env.sent).toHaveLength(1))

    const store = env.store!
    expect(store.rows).toHaveLength(1)
    expect(store.rows[0]).toMatchObject({
      kind: 'playback_start',
      source: 'server',
      userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      title: BOBBY,
      titleKey: `film:${BOBBY.mediaId}`,
    })
    expect(store.rows[0].detail).toBe('/api/hls, liste de lecture : 400 « Chemin invalide - path traversal détecté »')
    expect(store.rows[0].emailedAt).not.toBeNull()

    expect(env.sent).toHaveLength(1)
    expect(env.sent[0].to).toBe('lionel@example.test')
    expect(env.sent[0].subject).toBe('Le Rêve de Bobby Kennedy : la lecture ne démarre pas')
    expect(env.sent[0].text).toContain('LEON a refusé une demande de lecture de Marie pour « Le Rêve de Bobby Kennedy »')
    expect(env.sent[0].text).toContain(`https://leon.direct/films?fiche=${BOBBY.mediaId}`)
  })

  it('a missing segment asked again and again makes one row, and one database read', async () => {
    for (let index = 0; index < 200; index++) {
      const response = await GET(hls(DUNE_PATH, `&segment=segment${index}.ts`))
      expect(response.status).toBe(404)
    }
    await vi.waitFor(() => expect(env.sent).toHaveLength(1))
    await settle()
    expect(env.store!.rows).toHaveLength(1)
    expect(env.store!.rows[0]).toMatchObject({ kind: 'segment_missing', source: 'server' })
    expect(env.store!.lookups).toHaveLength(1)
    expect(env.sent).toHaveLength(1)
  })

  it('notes nothing without a signed-in member', async () => {
    env.signedIn = false
    expect((await GET(hls(BOBBY_PATH))).status).toBe(401)
    await settle()
    expect(env.store!.rows).toHaveLength(0)
  })

  it('notes nothing for a path that is no title of the catalogue', async () => {
    expect((await GET(hls('/leon/media/films/Inconnu..mkv'))).status).toBe(400)
    await settle()
    expect(env.store!.rows).toHaveLength(0)
    expect(env.sent).toHaveLength(0)
  })

  it('notes and sends nothing outside the NAS', async () => {
    delete process.env.LEON_BACKGROUND_JOBS
    expect((await GET(hls(BOBBY_PATH))).status).toBe(400)
    await settle()
    expect(env.store!.rows).toHaveLength(0)
    expect(env.store!.lookups).toHaveLength(0)
    expect(env.sent).toHaveLength(0)
  })
})
