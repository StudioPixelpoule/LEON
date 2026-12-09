/**
 * E2E: the upload screen of the Médiathèque (TÉLÉVERSEMENT-2), with the
 * e2e-admin account.
 *
 * No file ever reaches the server: every request to /api/admin/uploads (the
 * listing, the series folders, the opening, the chunks, the end, the
 * abandon) is answered here, checked and recorded. The files are small fake
 * files written by the test into its own output folder.
 *
 * TÉLÉVERSEMENT-3: a season folder dropped on the panel (a real drop of a
 * real folder, through the DevTools protocol of Chromium) or chosen with
 * « Choisir un dossier », and « Pour tous les épisodes ».
 */

import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import { mkdir, utimes, writeFile } from 'fs/promises'
import path from 'path'

const LIST_ADDRESS = '/admin?vue=mediatheque'
const UPLOADS_PREFIX = '/api/admin/uploads'
const MB = 1024 * 1024

const DESTINATIONS = {
  series: [
    { folder: 'Kaamelott', seasons: [{ number: 1, folder: 'Kaamelott S01' }], seasonless: false },
    { folder: 'Severance', seasons: [], seasonless: false },
  ],
}

interface Recorded {
  method: string
  path: string
  offset: number | null
  bodyLength: number
}

interface FakeUploads {
  recorded: Recorded[]
  unexpected: string[]
}

/**
 * Answers every request to /api/admin/uploads: nothing goes past this.
 * `interrupted` is what GET /api/admin/uploads lists.
 */
async function fakeUploads(page: Page, options: { interrupted?: unknown[]; chunkSize?: number } = {}): Promise<FakeUploads> {
  const recorded: Recorded[] = []
  const unexpected: string[] = []
  const received = new Map<string, number>()
  const chunkSize = options.chunkSize ?? 25 * MB

  await page.route((url) => url.pathname === UPLOADS_PREFIX || url.pathname.startsWith(`${UPLOADS_PREFIX}/`), async (route: Route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const offsetParam = url.searchParams.get('offset')
    const body = request.postDataBuffer()
    recorded.push({ method, path: url.pathname, offset: offsetParam === null ? null : Number(offsetParam), bodyLength: body?.length ?? 0 })
    const parts = url.pathname.split('/').filter(Boolean)
    const id = parts[3]

    if (method === 'GET' && url.pathname === UPLOADS_PREFIX) {
      return route.fulfill({ json: { uploads: options.interrupted ?? [], chunkSize } })
    }
    if (method === 'GET' && url.pathname === `${UPLOADS_PREFIX}/destinations`) {
      return route.fulfill({ json: DESTINATIONS })
    }
    if (method === 'PUT' && id) {
      const offset = Number(offsetParam)
      const total = (received.get(id) ?? offset) + (body?.length ?? 0)
      received.set(id, total)
      return route.fulfill({ json: { received: total } })
    }
    if (method === 'POST' && parts[4] === 'complete') {
      return route.fulfill({ json: { path: 'Severance/Severance S01/Severance S01E02.mkv', kind: 'episode' } })
    }
    unexpected.push(`${method} ${url.pathname}`)
    return route.fulfill({ status: 500, json: { error: 'e2e: requête inattendue' } })
  })
  return { recorded, unexpected }
}

/** A browser dialog would mean a confirmation left the page: fail on any */
function forbidDialogs(page: Page): string[] {
  const dialogs: string[] = []
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.message())
    await dialog.dismiss()
  })
  return dialogs
}

/**
 * A season folder as it comes off a NAS or a download, written in the
 * output folder of the test: three episodes (one without « SxxEyy »), a
 * subtitle, a poster, the hidden files of macOS and the thumbnails of the NAS.
 */
async function writeSeasonFolder(root: string): Promise<string> {
  const series = path.join(root, 'Kaamelott')
  const season = path.join(series, 'Saison 2')
  await mkdir(path.join(season, '@eaDir', 'Kaamelott S02E01.mkv'), { recursive: true })
  const files: Array<[string, number]> = [
    [path.join(season, 'Kaamelott S02E10.mkv'), 3 * MB],
    [path.join(season, 'Kaamelott S02E01.mkv'), 3 * MB],
    [path.join(season, 'Episode 2.mkv'), 3 * MB],
    [path.join(season, 'Kaamelott S02E01.fr.srt'), 1024],
    [path.join(season, '.DS_Store'), 1024],
    [path.join(season, '._Kaamelott S02E01.mkv'), 1024],
    [path.join(season, '@eaDir', 'Kaamelott S02E01.mkv', 'SYNOPHOTO_THUMB_M.jpg'), 1024],
    [path.join(series, 'poster.jpg'), 1024],
  ]
  for (const [file, size] of files) await writeFile(file, Buffer.alloc(size, 5))
  return series
}

/**
 * Drops files or folders of the disk on `target` as the system would, through
 * the DevTools protocol: the page sees a real drop, with the entries Chromium
 * makes for a folder (what a synthetic DataTransfer cannot give).
 */
async function dropFromDisk(page: Page, target: Locator, paths: string[]) {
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

/** File names of the lines prepared, in the order shown */
async function preparedNames(panel: Locator): Promise<string[]> {
  return panel
    .getByRole('region', { name: 'À envoyer' })
    .locator(':scope > ul > li')
    .evaluateAll((lines) => lines.map((line) => line.querySelector('p')?.textContent ?? ''))
}

async function openPanel(page: Page) {
  await page.goto(LIST_ADDRESS)
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur (.env)')
  }
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Ajouter', exact: true }).click()
  return main.getByRole('region', { name: 'Ajouter' })
}

test.describe('Médiathèque — envoi de fichiers', () => {
  test('« Ajouter » ouvre un panneau à deux voies', async ({ page }) => {
    const dialogs = forbidDialogs(page)
    const uploads = await fakeUploads(page)
    // The NAS way lists the unattached files: answered here too
    await page.route((url) => url.pathname === '/api/import', (route) => (
      route.request().method() === 'GET' ? route.fallback() : route.fulfill({ json: { files: [] } })
    ))

    const panel = await openPanel(page)
    const ways = panel.getByRole('group', { name: 'Comment ajouter' })
    await expect(ways.getByRole('button', { name: 'Envoyer depuis cet appareil' })).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.getByRole('button', { name: 'Choisir des fichiers' })).toBeVisible()

    await ways.getByRole('button', { name: 'Rattacher un fichier déjà sur le NAS' }).click()
    await expect(panel.getByPlaceholder('/leon/media/films/MonFilm.mkv')).toBeVisible()

    await panel.getByRole('button', { name: 'Fermer' }).click()
    await expect(page.getByRole('main').getByRole('region', { name: 'Ajouter' })).toHaveCount(0)
    expect(uploads.recorded.every((entry) => entry.method === 'GET')).toBe(true)
    expect(uploads.unexpected).toEqual([])
    expect(dialogs).toEqual([])
  })

  test('un fichier préparé montre sa destination, et rien n\'est envoyé', async ({ page }, testInfo) => {
    const dialogs = forbidDialogs(page)
    const uploads = await fakeUploads(page)
    const fake = testInfo.outputPath('Kaamelott S01E03.mkv')
    await writeFile(fake, Buffer.alloc(3 * MB, 7))

    const panel = await openPanel(page)
    await panel.getByLabel('Fichiers vidéo à envoyer').setInputFiles(fake)

    const draft = panel.getByRole('group', { name: 'Kaamelott S01E03.mkv' })
    await expect(draft.getByRole('group', { name: 'Film ou épisode' }).getByRole('button', { name: 'Épisode' })).toHaveAttribute('aria-pressed', 'true')
    await expect(draft.getByLabel('Série')).toHaveValue('Kaamelott')
    await expect(draft.getByLabel('Saison')).toHaveValue('1')
    await expect(draft.getByText('Arrivera dans : Kaamelott / Kaamelott S01')).toBeVisible()
    // A few MB: the server would refuse it, the screen says so before sending
    await expect(draft.getByText('Le fichier est trop petit pour être un film ou un épisode (50 Mo au moins).')).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Envoyer', exact: true })).toBeDisabled()

    // A new season, typed by hand
    await draft.getByLabel('Nom d\'arrivée').fill('Kaamelott S02E03.mkv')
    await draft.getByLabel('Saison').fill('2')
    await expect(draft.getByText('Arrivera dans : Kaamelott / Kaamelott S02')).toBeVisible()

    // Reads only (twice under `next dev`, whose Strict Mode mounts the screen twice)
    expect([...new Set(uploads.recorded.map((entry) => `${entry.method} ${entry.path}`))].sort()).toEqual([
      'GET /api/admin/uploads',
      'GET /api/admin/uploads/destinations',
    ])
    expect(uploads.unexpected).toEqual([])
    expect(dialogs).toEqual([])
  })

  test('un envoi interrompu reprend au bon octet, avec l\'indicateur dans le menu', async ({ page }, testInfo) => {
    const dialogs = forbidDialogs(page)
    const size = 3 * MB
    const lastModified = 1_765_000_000_000
    const fake = testInfo.outputPath('Severance S01E02.mkv')
    await writeFile(fake, Buffer.alloc(size, 3))
    await utimes(fake, lastModified / 1000, lastModified / 1000)

    const uploads = await fakeUploads(page, {
      chunkSize: MB,
      interrupted: [{
        id: '6f1c2b4e-1111-4222-8333-944455556666',
        kind: 'episode',
        fileName: 'Severance S01E02.mkv',
        size,
        lastModified,
        received: MB,
        destination: 'Severance/Severance S01/Severance S01E02.mkv',
        createdAt: '2026-12-08T10:00:00.000Z',
        updatedAt: '2026-12-08T10:05:00.000Z',
      }],
    })

    const panel = await openPanel(page)
    const interrupted = panel.getByRole('region', { name: 'Envois interrompus' })
    const row = interrupted.getByRole('group', { name: 'Severance S01E02.mkv' })
    await expect(row.getByText('Severance / Severance S01 · reçu 1,0 Mo sur 3,0 Mo')).toBeVisible()

    await row.getByRole('button', { name: 'Reprendre' }).click()
    await panel.getByLabel('Fichier à reprendre').setInputFiles(fake)

    const queue = panel.getByRole('region', { name: 'File d\'envoi' })
    await expect(queue.getByText('Arrivé. LEON va le reconnaître puis le convertir.')).toBeVisible()
    await expect(queue.getByRole('link', { name: 'Voir Transcodage' })).toHaveAttribute('href', '/admin?vue=transcodage')
    await expect(page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: /^1 envoi terminé/ })).toBeVisible()

    // Never opened again: the chunks start from the byte the server holds, then the end
    const writes = uploads.recorded.filter((entry) => entry.method !== 'GET')
    expect(writes.map((entry) => `${entry.method} ${entry.path}${entry.offset === null ? '' : `?offset=${entry.offset}`}`)).toEqual([
      'PUT /api/admin/uploads/6f1c2b4e-1111-4222-8333-944455556666?offset=1048576',
      'PUT /api/admin/uploads/6f1c2b4e-1111-4222-8333-944455556666?offset=2097152',
      'POST /api/admin/uploads/6f1c2b4e-1111-4222-8333-944455556666/complete',
    ])
    expect(writes.slice(0, 2).map((entry) => entry.bodyLength)).toEqual([MB, MB])
    expect(uploads.unexpected).toEqual([])
    expect(dialogs).toEqual([])
  })

  test('un autre fichier choisi pour la reprise est refusé, rien n\'est envoyé', async ({ page }, testInfo) => {
    const uploads = await fakeUploads(page, {
      interrupted: [{
        id: '6f1c2b4e-1111-4222-8333-944455556666', kind: 'film', fileName: 'Dune.mkv', size: 3 * MB,
        lastModified: 1_765_000_000_000, received: MB, destination: 'Dune.mkv', createdAt: '', updatedAt: '',
      }],
    })
    const other = testInfo.outputPath('Heat.mkv')
    await writeFile(other, Buffer.alloc(MB, 1))

    const panel = await openPanel(page)
    const row = panel.getByRole('region', { name: 'Envois interrompus' }).getByRole('group', { name: 'Dune.mkv' })
    await row.getByRole('button', { name: 'Reprendre' }).click()
    await panel.getByLabel('Fichier à reprendre').setInputFiles(other)
    await expect(row.getByText('Ce n\'est pas le même fichier : choisissez « Dune.mkv ».')).toBeVisible()
    expect(uploads.recorded.every((entry) => entry.method === 'GET')).toBe(true)
  })
  test('un dossier de saison déposé est préparé et trié, « Appliquer » règle série et saison partout, et rien n\'est envoyé', async ({ page }, testInfo) => {
    const dialogs = forbidDialogs(page)
    const uploads = await fakeUploads(page)
    const folder = await writeSeasonFolder(testInfo.outputPath('depot'))

    const panel = await openPanel(page)
    // The list of series folders is in before the drop
    await expect.poll(() => uploads.recorded.some((entry) => entry.path === `${UPLOADS_PREFIX}/destinations`)).toBe(true)
    await dropFromDisk(page, panel.getByText(/Glissez-les ici/), [folder])

    await expect(panel.getByText('3 vidéos ajoutées. 4 fichiers ignorés : 1 sous-titre, 1 image, 2 fichiers cachés.')).toBeVisible()
    // In order of episode; the one without a mark comes after the numbered ones
    expect(await preparedNames(panel)).toEqual(['Kaamelott S02E01.mkv', 'Kaamelott S02E10.mkv', 'Episode 2.mkv'])

    // Series and season from the path for the one without a mark
    const unmarked = panel.getByRole('group', { name: 'Episode 2.mkv' })
    await expect(unmarked.getByRole('group', { name: 'Film ou épisode' }).getByRole('button', { name: 'Épisode' })).toHaveAttribute('aria-pressed', 'true')
    await expect(unmarked.getByLabel('Série')).toHaveValue('Kaamelott')
    await expect(unmarked.getByLabel('Saison')).toHaveValue('2')
    await expect(unmarked.getByText('Kaamelott / Saison 2', { exact: false })).toBeVisible()
    await expect(unmarked.getByText('Arrivera dans : Kaamelott / Kaamelott S02')).toBeVisible()

    // One series and one season for all
    const setting = panel.getByRole('group', { name: 'Pour tous les épisodes' })
    await setting.getByLabel('Série').selectOption('Severance')
    await setting.getByLabel('Saison').fill('2')
    await setting.getByRole('button', { name: 'Appliquer' }).click()
    await expect(setting.getByText('Réglé sur les 3 épisodes.')).toBeVisible()
    for (const name of ['Kaamelott S02E01.mkv', 'Kaamelott S02E10.mkv', 'Episode 2.mkv']) {
      const line = panel.getByRole('group', { name })
      await expect(line.getByLabel('Série')).toHaveValue('Severance')
      await expect(line.getByLabel('Saison')).toHaveValue('2')
      await expect(line.getByText('Arrivera dans : Severance / Severance S02')).toBeVisible()
    }
    // Small fake files: the server would refuse them, nothing can be sent
    await expect(panel.getByRole('button', { name: 'Envoyer', exact: true })).toBeDisabled()

    expect(uploads.recorded.every((entry) => entry.method === 'GET')).toBe(true)
    expect(uploads.unexpected).toEqual([])
    expect(dialogs).toEqual([])
  })

  test('« Choisir un dossier » prépare les vidéos du dossier choisi, et rien n\'est envoyé', async ({ page }, testInfo) => {
    const uploads = await fakeUploads(page)
    const folder = await writeSeasonFolder(testInfo.outputPath('choix'))

    const panel = await openPanel(page)
    await expect(panel.getByRole('button', { name: 'Choisir un dossier' })).toBeVisible()
    await panel.getByLabel('Dossier à envoyer').setInputFiles(folder)

    await expect(panel.getByText('3 vidéos ajoutées. 4 fichiers ignorés : 1 sous-titre, 1 image, 2 fichiers cachés.')).toBeVisible()
    expect(await preparedNames(panel)).toEqual(['Kaamelott S02E01.mkv', 'Kaamelott S02E10.mkv', 'Episode 2.mkv'])
    await expect(panel.getByRole('group', { name: 'Pour tous les épisodes' })).toBeVisible()
    expect(uploads.recorded.every((entry) => entry.method === 'GET')).toBe(true)
  })
})
