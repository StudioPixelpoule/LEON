/**
 * E2E: an upload and the updates (MISE-À-JOUR-1), with the e2e-admin account.
 *
 * The test servers are not LEON of the NAS (LEON_BACKGROUND_JOBS is not
 * « on »): there, uploading is refused before anything is written
 * (ADMIN-NAS-SEUL, lib/nas-only.ts). The requests really reach the server and
 * check that the refusal leaves LEON free for an update: no upload, no
 * « busy ». That an upload makes LEON busy for 3 minutes is checked by the
 * unit tests only (server-activity, uploads-route), with a simulated clock.
 */

import { test, expect } from '@playwright/test'

const UPLOADS = '/api/admin/uploads'
const MB = 1024 * 1024
const NAS_ONLY = {
  success: false,
  error: 'Cette action ne fonctionne que sur le LEON du NAS.',
  code: 'nas-only',
}

test.describe('Mise à jour pendant un envoi', () => {
  test('hors du NAS, un envoi est refusé et /api/health ne dit pas « busy »', async ({ page }) => {
    // A name of its own: on a server where uploads did work, it would never resume another one
    const fileName = `E2E mise à jour ${Date.now()}.mkv`
    const opened = await page.request.post(UPLOADS, {
      data: { type: 'film', fileName, size: 60 * MB, lastModified: 1_700_000_000_000 },
      failOnStatusCode: false,
    })
    expect(opened.status(), await opened.text()).toBe(503)
    expect(await opened.json()).toEqual(NAS_ONLY)

    const health = await page.request.get('/api/health')
    const body = (await health.json()) as Record<string, unknown>
    expect(body.busy).toBe(false)
    // Nothing about the upload, the file or the person through the public probe
    expect(Object.keys(body).sort()).toEqual(['busy', 'status', 'timestamp', 'uptime', 'version'])
  })
})
