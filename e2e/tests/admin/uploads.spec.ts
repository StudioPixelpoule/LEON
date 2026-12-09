/**
 * E2E: the upload screen of the Médiathèque (TÉLÉVERSEMENT-2), with the
 * e2e-admin account.
 *
 * No file ever reaches the server: every request to /api/admin/uploads (the
 * listing, the series folders, the opening, the chunks, the end, the
 * abandon) is answered here, checked and recorded. The files are small fake
 * files written by the test into its own output folder.
 */

import { test, expect, type Page, type Route } from '@playwright/test'
import { utimes, writeFile } from 'fs/promises'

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
})
