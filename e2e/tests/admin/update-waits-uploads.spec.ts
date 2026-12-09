/**
 * E2E: an upload makes LEON busy for the updates (MISE-À-JOUR-1), with the
 * e2e-admin account.
 *
 * Unlike the other upload specs, the requests really reach the server: an
 * upload of a fake film is opened, gets one tiny chunk, then is abandoned.
 * The server only writes an empty file, its record and that chunk in the
 * hidden .leon-uploads folder of the films folder, and the abandon erases
 * them; the watcher never looks there. The 3 minute window itself is checked
 * by the unit tests, with a simulated clock.
 */

import { test, expect } from '@playwright/test'

const UPLOADS = '/api/admin/uploads'
const MB = 1024 * 1024

test.describe('Mise à jour pendant un envoi', () => {
  test('/api/health dit « busy » pendant un envoi, et rien de plus', async ({ page }) => {
    // A name of its own: a retry or a run left behind never resumes another upload
    const fileName = `E2E mise à jour ${Date.now()}.mkv`
    const opened = await page.request.post(UPLOADS, {
      data: { type: 'film', fileName, size: 60 * MB, lastModified: 1_700_000_000_000 },
      failOnStatusCode: false,
    })
    // The server keeps 20 GiB free on its volume: a runner with less cannot open an upload
    test.skip(opened.status() === 507, 'Pas assez de place sur le volume du serveur de test pour ouvrir un envoi')
    expect(opened.status(), await opened.text()).toBe(201)
    const id = ((await opened.json()) as { upload: { id: string } }).upload.id

    try {
      let health = await page.request.get('/api/health')
      expect(((await health.json()) as { busy: boolean }).busy).toBe(true)

      const chunk = await page.request.put(`${UPLOADS}/${id}?offset=0`, {
        data: Buffer.alloc(1024),
        headers: { 'content-type': 'application/octet-stream' },
      })
      expect(await chunk.json()).toEqual({ received: 1024 })

      health = await page.request.get('/api/health')
      const body = (await health.json()) as Record<string, unknown>
      expect(body.busy).toBe(true)
      // Nothing about the upload, the file or the person through the public probe
      expect(Object.keys(body).sort()).toEqual(['busy', 'status', 'timestamp', 'uptime', 'version'])
    } finally {
      const abandoned = await page.request.delete(`${UPLOADS}/${id}`)
      expect(abandoned.status()).toBe(200)
    }
  })
})
