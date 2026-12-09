/**
 * E2E: the indicator of the uploads in the header of the site
 * (TÉLÉVERSEMENT-4) does not exist for a user who is not an administrator,
 * and the upload code is never loaded for them: not even when this browser
 * holds a list of files left behind by an upload (as after an
 * administrator's reload on a shared computer).
 */

import { test, expect } from '@playwright/test'

/** Strings found only in the upload code (queue, kept list, header indicator) */
const UPLOAD_CODE_MARKS = ['leon:upload-kept', 'Voir les envois', 'Connexion trop lente pour Cloudflare']

test('l\'indicateur des envois n\'existe pas pour un utilisateur non administrateur', async ({ page }) => {
  // What an administrator's reload would leave in this browser
  await page.addInitScript(() => {
    window.localStorage.setItem('leon:upload-kept', JSON.stringify({
      version: 1,
      pages: {
        gone: {
          seenAt: 0,
          closed: true,
          files: [{
            deviceName: 'OVNIs S01E02.mkv', size: 62914560, lastModified: 1765000000000, kind: 'episode',
            fileName: 'OVNIs S01E02.mkv', series: 'OVNIs', destination: 'OVNIs / OVNIs S01', uploadId: null,
          }],
          leftovers: [],
        },
      },
    }))
  })
  const uploadRequests: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/admin/uploads')) uploadRequests.push(request.url())
  })
  const scripts: Array<Promise<string>> = []
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') scripts.push(response.text().catch(() => ''))
  })

  await page.goto('/films')
  const header = page.getByRole('banner')
  await expect(header.getByRole('link', { name: 'Séries' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Voir les envois/ })).toHaveCount(0)

  await header.getByRole('link', { name: 'Séries' }).click()
  await page.waitForURL('**/series')
  await header.getByRole('link', { name: 'Ma liste' }).click()
  await page.waitForURL('**/ma-liste')
  await page.waitForLoadState('networkidle')
  await expect(page.getByRole('link', { name: /Voir les envois/ })).toHaveCount(0)

  expect(uploadRequests).toEqual([])
  const loaded = await Promise.all(scripts)
  // The scripts were read: the header's own words are in them (plain ASCII, the minified code escapes accents)
  expect(loaded.some((code) => code.includes('Menu utilisateur'))).toBe(true)
  for (const mark of UPLOAD_CODE_MARKS) {
    expect(loaded.some((code) => code.includes(mark)), `upload code loaded (${mark})`).toBe(false)
  }
  // The list stays as it was, for the administrator
  expect(await page.evaluate(() => window.localStorage.getItem('leon:upload-kept'))).toContain('OVNIs S01E02.mkv')
})
