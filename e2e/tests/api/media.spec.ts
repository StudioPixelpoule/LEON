/**
 * Tests E2E : API Medias
 * /api/media/grouped retourne { success, count, media: [...] }
 * /api/stats retourne { total, withPosters, ... } (admin)
 * Ces routes exigent une session : page.request transmet les cookies du compte de test
 * /api/media/list est reservee aux admins (voir auth-protection.spec.ts)
 */

import { test, expect } from '@playwright/test'
import path from 'path'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'
const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')

test.describe('API Media', () => {
  test('GET /api/media/grouped retourne des categories', async ({ page }) => {
    await page.goto('/films')

    const response = await page.request.get(`${BASE_URL}/api/media/grouped`)
    expect(response.ok()).toBe(true)

    const body = await response.json()
    expect(body.success).toBe(true)
    expect(typeof body.count).toBe('number')
    expect(Array.isArray(body.media)).toBe(true)
    if (body.media.length > 0) {
      expect(body.media[0]).toHaveProperty('id')
      expect(body.media[0]).toHaveProperty('title')
    }
  })

  test('GET /api/series/list retourne des series', async ({ page }) => {
    await page.goto('/films')

    const response = await page.request.get(`${BASE_URL}/api/series/list`)
    expect(response.ok()).toBe(true)

    const body = await response.json()
    expect(Array.isArray(body) || (body && typeof body === 'object')).toBe(true)
  })
})

test.describe('API Media - admin', () => {
  test.use({ storageState: ADMIN_STATE })

  test('GET /api/media/list retourne des medias', async ({ page }) => {
    await page.goto('/films')

    const response = await page.request.get(`${BASE_URL}/api/media/list`)
    expect(response.ok()).toBe(true)

    const body = await response.json()
    expect(Array.isArray(body) || (body && typeof body === 'object')).toBe(true)
  })

  // /api/stats is admin-only: it used to pass because the test user was also an admin
  test('GET /api/stats retourne des statistiques', async ({ page }) => {
    await page.goto('/films')

    const response = await page.request.get(`${BASE_URL}/api/stats`)
    expect(response.ok()).toBe(true)

    const body = await response.json()
    expect(body).toHaveProperty('total')
    expect(typeof body.total).toBe('number')
  })
})
