/**
 * E2E: every API route that used to answer anonymous callers now requires a
 * session. /api/health stays public (Docker health probe).
 */

import { test, expect, type APIRequestContext } from '@playwright/test'
import path from 'path'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'
const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')
const SAMPLE_PATH = encodeURIComponent('/leon/media/films/sample.mkv')
/** No upload is ever opened by these tests: the id designates nothing */
const UPLOAD_ID = '00000000-0000-4000-8000-000000000000'

interface ProtectedRoute {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  url: string
}

const USER_ROUTES: ProtectedRoute[] = [
  { method: 'GET', url: `/api/credits-duration?path=${SAMPLE_PATH}` },
  { method: 'POST', url: '/api/download' },
  { method: 'GET', url: `/api/hls?path=${SAMPLE_PATH}&playlist=true` },
  { method: 'GET', url: `/api/hls?path=${SAMPLE_PATH}&segment=segment0.ts` },
  { method: 'GET', url: `/api/hls/subtitles?path=${SAMPLE_PATH}&track=0` },
  { method: 'GET', url: `/api/media-info?path=${SAMPLE_PATH}` },
  { method: 'GET', url: '/api/media/grouped?type=movie' },
  { method: 'GET', url: '/api/media/in-progress?userId=00000000-0000-0000-0000-000000000000' },
  { method: 'GET', url: '/api/series/00000000-0000-0000-0000-000000000000' },
  { method: 'GET', url: '/api/series/list' },
  { method: 'GET', url: `/api/stream-audio?path=${SAMPLE_PATH}&audio=1` },
  { method: 'GET', url: `/api/stream?path=${SAMPLE_PATH}` },
  { method: 'GET', url: `/api/subtitles/external?path=${SAMPLE_PATH}&lang=fr` },
  { method: 'GET', url: `/api/subtitles/fetch?path=${SAMPLE_PATH}` },
  { method: 'GET', url: `/api/subtitles?path=${SAMPLE_PATH}&track=0` },
  { method: 'GET', url: `/api/subtitles/search?path=${SAMPLE_PATH}&lang=fra` },
  { method: 'GET', url: '/api/trailer?tmdb_id=603&type=movie' },
]

const ADMIN_ROUTES: ProtectedRoute[] = [
  { method: 'GET', url: '/api/transcode?quick=true' },
  { method: 'GET', url: '/api/media/list' },
  // Under /api/admin the middleware answers first: a refusal, never a redirect to /login
  { method: 'GET', url: '/api/admin/invitations' },
  { method: 'GET', url: '/api/admin/overview' },
  // « Réglé » on the incidents of the dashboard (ALERTES-3): refused before the body is read
  { method: 'POST', url: '/api/admin/incidents/resolve' },
  // Upload of films and episodes (TÉLÉVERSEMENT-1): refusals only, nothing is ever sent
  { method: 'GET', url: '/api/admin/uploads' },
  { method: 'POST', url: '/api/admin/uploads' },
  { method: 'GET', url: '/api/admin/uploads/destinations' },
  { method: 'GET', url: `/api/admin/uploads/${UPLOAD_ID}` },
  { method: 'PUT', url: `/api/admin/uploads/${UPLOAD_ID}?offset=0` },
  { method: 'DELETE', url: `/api/admin/uploads/${UPLOAD_ID}` },
  { method: 'POST', url: `/api/admin/uploads/${UPLOAD_ID}/complete` },
]

function send(context: APIRequestContext, route: ProtectedRoute) {
  const options = { maxRedirects: 0, failOnStatusCode: false }
  const url = `${BASE_URL}${route.url}`
  if (route.method === 'POST') return context.post(url, { ...options, data: {} })
  if (route.method === 'PUT') return context.put(url, { ...options, data: Buffer.alloc(0) })
  if (route.method === 'DELETE') return context.delete(url, options)
  return context.get(url, options)
}

test.describe('API without a session', () => {
  let anonymous: APIRequestContext

  test.beforeAll(async ({ playwright }) => {
    // Fresh context: no cookie at all, unlike the project default (signed-in user)
    anonymous = await playwright.request.newContext({
      storageState: { cookies: [], origins: [] },
    })
  })

  test.afterAll(async () => {
    await anonymous.dispose()
  })

  for (const route of [...USER_ROUTES, ...ADMIN_ROUTES]) {
    test(`${route.method} ${route.url.split('?')[0]} answers 401 (${route.url.includes('segment=') ? 'segment' : 'no cookie'})`, async () => {
      const response = await send(anonymous, route)

      expect(response.status()).toBe(401)
      const body = await response.json()
      expect(body.authenticated).toBe(false)
      expect(typeof body.error).toBe('string')
    })
  }

  test('a forged token answers 401', async () => {
    const response = await anonymous.get(`${BASE_URL}/api/media/grouped?type=movie`, {
      headers: { Authorization: 'Bearer not-a-real-token' },
      failOnStatusCode: false,
    })
    expect(response.status()).toBe(401)
  })

  test('GET /api/health stays public', async () => {
    const response = await anonymous.get(`${BASE_URL}/api/health`)
    expect(response.status()).toBe(200)
  })
})

test.describe('API with the test user', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/films')
  })

  for (const url of ['/api/media/grouped?type=movie', '/api/series/list']) {
    test(`GET ${url} still answers 200`, async ({ page }) => {
      const response = await page.request.get(`${BASE_URL}${url}`)
      expect(response.status()).toBe(200)
    })
  }

  for (const route of ADMIN_ROUTES) {
    test(`${route.method} ${route.url.split('?')[0]} answers 403 to a non-admin`, async ({ page }) => {
      const response = await send(page.request, route)
      expect(response.status()).toBe(403)
    })
  }
})

test.describe('API with the test admin', () => {
  test.use({ storageState: ADMIN_STATE })

  for (const url of ['/api/transcode?quick=true', '/api/media/list', '/api/admin/overview']) {
    test(`GET ${url} answers 200 to an admin`, async ({ page }) => {
      await page.goto('/films')
      const response = await page.request.get(`${BASE_URL}${url}`)
      expect(response.status()).toBe(200)
    })
  }

  // Retired routes (ROUTES-MORTES): gone even for an admin
  const RETIRED: Array<{ route: ProtectedRoute; status: number }> = [
    { route: { method: 'POST', url: '/api/subtitles/download' }, status: 404 },
    { route: { method: 'POST', url: '/api/reveal-file' }, status: 404 },
    { route: { method: 'DELETE', url: `/api/hls?path=${SAMPLE_PATH}` }, status: 405 },
  ]
  for (const { route, status } of RETIRED) {
    test(`${route.method} ${route.url.split('?')[0]} no longer exists (${status})`, async ({ page }) => {
      const response = await send(page.request, route)
      expect(response.status()).toBe(status)
    })
  }
})
