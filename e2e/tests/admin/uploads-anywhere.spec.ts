/**
 * E2E: uploads that go on everywhere in LEON, and the resume by dropping the
 * folder again (TÉLÉVERSEMENT-4), with the e2e-admin account.
 *
 * No file ever reaches the server, and no large file is ever written: the
 * videos are sparse files (60 MB announced, nothing on the disk) and every
 * request to /api/admin/uploads is answered here.
 *
 * Every request body crosses Playwright's interception (the DevTools
 * protocol, in base64): a 20 MB chunk takes seconds on a GitHub runner. The
 * fake server therefore asks for chunks of 1 MB (CHUNK) and answers that it
 * holds STEP more bytes after each one, as a server that already had them
 * would: the queue goes on from the `received` it is given, so a file of
 * 60 MB still takes three chunks (at 0, 20 and 40 MB), each of 1 MB only.
 */

import { test, expect, type Page, type Route } from '@playwright/test'
import { mkdir, truncate, utimes, writeFile } from 'fs/promises'
import path from 'path'
import { dropFromDisk } from '../../helpers/uploads'

const LIBRARY = '/admin?vue=mediatheque'
const UPLOADS_PREFIX = '/api/admin/uploads'
const MB = 1024 * 1024
const SIZE = 60 * MB
/** Chunk size the fake server asks for: what each PUT carries */
const CHUNK = MB
/** Bytes the fake server says it holds more after each chunk */
const STEP = 20 * MB
const DATE = 1_765_000_000_000
const OVNIS = { folder: 'OVNIs', seasons: [{ number: 1, folder: 'OVNIs S01' }], seasonless: false }

interface Recorded {
  method: string
  path: string
  offset: number | null
  fileName: string | null
}

interface FakeOptions {
  /** What GET /api/admin/uploads lists */
  interrupted: () => unknown[]
  /** Whether a file of that name is already on the NAS */
  present: (fileName: string) => boolean
  /** How a chunk is answered: `received`, or 'hold' to keep it waiting until released */
  chunk: (fileName: string, offset: number) => number | 'hold'
}

/** Answers every request to /api/admin/uploads: nothing goes past this */
async function fakeUploads(page: Page, options: FakeOptions) {
  const recorded: Recorded[] = []
  const unexpected: string[] = []
  const names = new Map<string, string>()
  const held: Array<{ route: Route; answer: () => Promise<void> }> = []
  let ids = 0

  await page.route((url) => url.pathname === UPLOADS_PREFIX || url.pathname.startsWith(`${UPLOADS_PREFIX}/`), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const parts = url.pathname.split('/').filter(Boolean)
    const id = parts[3]
    const offsetParam = url.searchParams.get('offset')
    const body = method === 'POST' && request.postData() ? request.postDataJSON() as Record<string, unknown> : null
    recorded.push({
      method,
      path: url.pathname,
      offset: offsetParam === null ? null : Number(offsetParam),
      fileName: typeof body?.fileName === 'string' ? body.fileName : (id ? names.get(id) ?? null : null),
    })

    if (method === 'GET' && url.pathname === UPLOADS_PREFIX) return route.fulfill({ json: { uploads: options.interrupted(), chunkSize: CHUNK } })
    if (method === 'GET' && url.pathname === `${UPLOADS_PREFIX}/destinations`) return route.fulfill({ json: { series: [OVNIS] } })
    if (method === 'POST' && url.pathname === `${UPLOADS_PREFIX}/present`) {
      const files = (body?.files ?? []) as Array<{ fileName: string }>
      return route.fulfill({ json: { present: files.map((file) => options.present(file.fileName)) } })
    }
    if (method === 'POST' && url.pathname === UPLOADS_PREFIX) {
      ids += 1
      const newId = `0000000${ids}-1111-4222-8333-944455556666`
      names.set(newId, String(body?.fileName))
      return route.fulfill({ status: 201, json: { upload: { id: newId, received: 0 }, chunkSize: CHUNK, resumed: false } })
    }
    if (method === 'PUT' && id) {
      const offset = Number(offsetParam)
      const outcome = options.chunk(names.get(id) ?? id, offset)
      if (outcome === 'hold') {
        // Answered later, as the next chunk of a slow connection would be
        held.push({ route, answer: () => route.fulfill({ json: { received: Math.min(SIZE, offset + STEP) } }) })
        return
      }
      return route.fulfill({ json: { received: outcome } })
    }
    if (method === 'POST' && parts[4] === 'complete') return route.fulfill({ json: { path: names.get(id) ?? 'fichier.mkv', kind: 'episode' } })
    unexpected.push(`${method} ${url.pathname}`)
    return route.fulfill({ status: 500, json: { error: 'e2e: requête inattendue' } })
  })

  return {
    recorded,
    unexpected,
    names,
    held,
    /** Answers the oldest chunk waiting */
    async releaseOne() {
      await expect.poll(() => held.length).toBeGreaterThan(0)
      await held.shift()?.answer()
    },
    /** Drops the chunks still waiting (the page that sent them is gone) */
    async dropHeld() {
      for (const entry of held.splice(0)) await entry.route.abort().catch(() => undefined)
    },
  }
}

/** A video of 60 MB as far as the browser knows, nothing on the disk */
async function sparseVideo(file: string) {
  await writeFile(file, '')
  await truncate(file, SIZE)
  await utimes(file, DATE / 1000, DATE / 1000)
  return file
}

async function openPanel(page: Page) {
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Ajouter', exact: true }).click()
  return main.getByRole('region', { name: 'Ajouter' })
}

async function gotoLibrary(page: Page) {
  await page.goto(LIBRARY)
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur (.env)')
  }
}

/** A mark on the window: still there after a move, the page was not loaded again */
async function markWindow(page: Page) {
  await page.evaluate(() => { (window as unknown as { __leonSamePage?: boolean }).__leonSamePage = true })
}

async function sameWindow(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { __leonSamePage?: boolean }).__leonSamePage === true)
}

test.describe('Envoi qui continue partout dans LEON', () => {
  test('un envoi continue en passant de l\'admin à Films puis en revenant, sans rechargement', async ({ page }, testInfo) => {
    const uploads = await fakeUploads(page, {
      interrupted: () => [],
      present: () => false,
      chunk: () => 'hold',
    })
    const video = await sparseVideo(testInfo.outputPath('Heat (1995).mkv'))
    const dialogs: string[] = []
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.type())
      await dialog.dismiss()
    })

    // Nothing under way: no indicator in the header of the site
    await page.goto('/films')
    await expect(page.getByRole('banner').getByRole('link', { name: 'LEON' }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: /Voir les envois/ })).toHaveCount(0)

    await gotoLibrary(page)
    const panel = await openPanel(page)
    await panel.getByLabel('Fichiers vidéo à envoyer').setInputFiles(video)
    await expect(panel.getByRole('group', { name: 'Heat (1995).mkv' }).getByText('Arrivera dans : Films')).toBeVisible()
    const send = panel.getByRole('button', { name: 'Envoyer', exact: true })
    await expect(send).toBeEnabled()
    await send.click()
    const shell = page.getByRole('navigation', { name: 'Administration' })
    await expect(shell.getByRole('link', { name: /^Envoi en cours, 0 %/ })).toBeVisible()
    await markWindow(page)

    // To Films, by the link of the shell: the upload goes on, its progress in the header
    await page.getByRole('link', { name: 'Retour à LEON' }).click()
    await page.waitForURL('**/films')
    const indicator = page.getByRole('banner').getByRole('link', { name: 'Envoi en cours, 0 %. Voir les envois' })
    await expect(indicator).toBeVisible()
    await expect(indicator).toHaveText('0 %')
    await uploads.releaseOne()
    await expect(page.getByRole('banner').getByRole('link', { name: 'Envoi en cours, 33 %. Voir les envois' })).toHaveText('33 %')

    // To Séries and back: still the same page, the indicator follows
    await page.getByRole('banner').getByRole('link', { name: 'Séries' }).click()
    await page.waitForURL('**/series')
    await expect(page.getByRole('banner').getByRole('link', { name: /Envoi en cours, 33 %/ })).toBeVisible()
    await uploads.releaseOne()
    await expect(page.getByRole('banner').getByRole('link', { name: /Envoi en cours, 66 %/ })).toBeVisible()

    // The indicator leads back to the panel of the Médiathèque, where the file arrives
    await page.getByRole('banner').getByRole('link', { name: /Voir les envois/ }).click()
    await page.waitForURL(/\/admin\?vue=mediatheque/)
    const reopened = page.getByRole('main').getByRole('region', { name: 'Ajouter' })
    const queue = reopened.getByRole('region', { name: 'File d\'envoi' })
    await expect(queue.getByRole('group', { name: 'Heat (1995).mkv' })).toBeVisible()
    await uploads.releaseOne()
    await expect(queue.getByText('Arrivé. LEON va le reconnaître puis le convertir.')).toBeVisible()
    expect(await sameWindow(page)).toBe(true)

    // Everything arrived: nothing in the header any more
    await page.getByRole('link', { name: 'Retour à LEON' }).click()
    await page.waitForURL('**/films')
    await expect(page.getByRole('banner').getByRole('link', { name: 'Séries' })).toBeVisible()
    await expect(page.getByRole('link', { name: /Voir les envois/ })).toHaveCount(0)
    expect(await sameWindow(page)).toBe(true)

    // Opened once, three chunks in order, the end: one upload from start to finish
    const writes = uploads.recorded.filter((entry) => entry.method !== 'GET' && !entry.path.endsWith('/present'))
    expect(writes.map((entry) => `${entry.method} ${entry.offset ?? ''}`)).toEqual(['POST ', `PUT 0`, `PUT ${STEP}`, `PUT ${2 * STEP}`, 'POST '])
    expect(uploads.unexpected).toEqual([])
    expect(dialogs).toEqual([])
  })

  test('après un rechargement, le message, puis le dossier redéposé : déjà envoyé écarté, interrompu repris, nouveau envoyé', async ({ page }, testInfo) => {
    let reloaded = false
    const e02Started = {
      id: '', kind: 'episode', fileName: 'OVNIs S01E02.mkv', size: SIZE, lastModified: DATE, received: STEP,
      destination: 'OVNIs/OVNIs S01/OVNIs S01E02.mkv', createdAt: '2026-12-09T10:00:00.000Z', updatedAt: '2026-12-09T10:05:00.000Z',
    }
    const uploads = await fakeUploads(page, {
      interrupted: () => (reloaded ? [e02Started] : []),
      // E01 arrived before the reload
      present: (fileName) => reloaded && fileName === 'OVNIs S01E01.mkv',
      chunk: (fileName, offset) => {
        if (reloaded) return Math.min(SIZE, offset + STEP)
        // Before the reload: E01 goes through at once, E02 gets one chunk in, then the connection hangs
        if (fileName === 'OVNIs S01E01.mkv') return SIZE
        return offset === 0 ? STEP : 'hold'
      },
    })
    const folder = testInfo.outputPath('OVNIs')
    await mkdir(folder, { recursive: true })
    for (const n of [1, 2, 3]) await sparseVideo(path.join(folder, `OVNIs S01E0${n}.mkv`))

    await gotoLibrary(page)
    let panel = await openPanel(page)
    await expect.poll(() => uploads.recorded.some((entry) => entry.path === `${UPLOADS_PREFIX}/destinations`)).toBe(true)
    await dropFromDisk(page, panel.getByText(/Glissez-les ici/), [folder])
    await expect(panel.getByText('3 vidéos ajoutées.')).toBeVisible()
    const send = panel.getByRole('button', { name: 'Envoyer', exact: true })
    await expect(send).toBeEnabled()
    await send.click()

    const queue = panel.getByRole('region', { name: 'File d\'envoi' })
    await expect(queue.getByRole('group', { name: 'OVNIs S01E01.mkv' }).getByText('Terminé')).toBeVisible()
    await expect.poll(() => uploads.held.length).toBe(1)
    e02Started.id = [...uploads.names].find(([, name]) => name === 'OVNIs S01E02.mkv')?.[0] ?? ''

    // Reloading while sending: the warning of the browser, accepted
    const dialogs: string[] = []
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.type())
      await dialog.accept()
    })
    reloaded = true
    await page.reload()
    await uploads.dropHeld()
    expect(dialogs).toEqual(['beforeunload'])

    // The panel says what was not sent, and what to do
    panel = await openPanel(page)
    const leftovers = panel.getByRole('region', { name: 'Pas encore envoyés' })
    await expect(leftovers.getByText(
      '2 fichiers d\'OVNIs n\'ont pas été envoyés (dont 1 commencé). Redéposez le dossier ou les fichiers pour continuer.',
    )).toBeVisible()
    await expect(panel.getByRole('region', { name: 'Envois interrompus' }).getByRole('group', { name: 'OVNIs S01E02.mkv' })).toBeVisible()

    // The same folder dropped again
    const before = uploads.recorded.length
    await dropFromDisk(page, panel.getByText(/Glissez-les ici/), [folder])
    await expect(panel.getByText('Envoi interrompu repris tout seul : « OVNIs S01E02.mkv », à partir des 20 Mo déjà reçus par le NAS.')).toBeVisible()
    await expect(panel.getByText('Déjà envoyé, écarté : « OVNIs S01E01.mkv » est déjà sur le NAS à sa destination.')).toBeVisible()
    const prepared = panel.getByRole('region', { name: 'À envoyer' })
    await expect(prepared.getByRole('group', { name: 'OVNIs S01E03.mkv' })).toBeVisible()
    await expect(prepared.getByRole('group', { name: 'OVNIs S01E01.mkv' })).toHaveCount(0)
    await expect(leftovers.getByText('L\'épisode d\'OVNIs « OVNIs S01E03.mkv » n\'a pas été envoyé. Redéposez le fichier ou son dossier pour continuer.')).toBeVisible()

    await expect(send).toBeEnabled()
    await send.click()
    await expect(queue.getByRole('group', { name: 'OVNIs S01E02.mkv' }).getByText('Terminé')).toBeVisible()
    await expect(queue.getByRole('group', { name: 'OVNIs S01E03.mkv' }).getByText('Terminé')).toBeVisible()
    await expect(leftovers).toHaveCount(0)

    // E02 went on from the 20 MB the NAS holds, never opened again; only E03 was opened; E01 never sent again
    const after = uploads.recorded.slice(before).filter((entry) => entry.method !== 'GET' && !entry.path.endsWith('/present'))
    expect(after.filter((entry) => entry.fileName === 'OVNIs S01E02.mkv').map((entry) => `${entry.method} ${entry.offset ?? ''}`))
      .toEqual([`PUT ${STEP}`, `PUT ${2 * STEP}`, 'POST '])
    expect(after.filter((entry) => entry.method === 'POST' && entry.path === UPLOADS_PREFIX).map((entry) => entry.fileName)).toEqual(['OVNIs S01E03.mkv'])
    expect(after.some((entry) => entry.fileName === 'OVNIs S01E01.mkv')).toBe(false)
    expect(uploads.unexpected).toEqual([])
  })
})
