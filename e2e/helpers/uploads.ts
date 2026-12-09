/**
 * Shared by the upload specs (e2e/tests/admin/uploads*.spec.ts).
 */

import type { Locator, Page } from '@playwright/test'

/**
 * Drops files or folders of the disk on `target` as the system would, through
 * the DevTools protocol: the page sees a real drop, with the entries Chromium
 * makes for a folder (what a synthetic DataTransfer cannot give).
 */
export async function dropFromDisk(page: Page, target: Locator, paths: string[]) {
  const box = await target.boundingBox()
  if (!box) throw new Error('Drop target not visible')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const cdp = await page.context().newCDPSession(page)
  const data = { items: [], files: paths, dragOperationsMask: 1 }
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
    await cdp.send('Input.dispatchDragEvent', { type, x, y, data })
  }
  await cdp.detach()
}
