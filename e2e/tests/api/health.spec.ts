/**
 * E2E: API health check. Public probe (Docker health check, Watchtower
 * pre-update hook): must answer without a session.
 */

import { test, expect } from '@playwright/test'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'

test.describe('API Health', () => {
  test('GET /api/health returns 200', async ({ request }) => {
    const response = await request.get(`${BASE_URL}/api/health`)
    expect(response.ok()).toBe(true)

    const body = await response.json()
    expect(body).toHaveProperty('uptime')
    expect(body).toHaveProperty('timestamp')
    expect(body.uptime).toBeGreaterThan(0)
  })

  test('GET /api/health answers anonymous callers with version and busy only', async ({ playwright }) => {
    // Fresh context: no cookie, no session.
    const anonymous = await playwright.request.newContext({ storageState: { cookies: [], origins: [] } })
    try {
      const response = await anonymous.get(`${BASE_URL}/api/health`, { maxRedirects: 0 })
      expect(response.status()).toBe(200)

      const body: Record<string, unknown> = await response.json()
      expect(typeof body.version).toBe('string')
      expect(body.version).not.toBe('')
      expect(typeof body.busy).toBe('boolean')
      // Nothing about users or media may leak through the public probe.
      expect(Object.keys(body).sort()).toEqual(['busy', 'status', 'timestamp', 'uptime', 'version'])
    } finally {
      await anonymous.dispose()
    }
  })
})
