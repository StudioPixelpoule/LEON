/**
 * E2E: the "Demandes" section at the top of the Médiathèque list (ADMIN-4B),
 * with the e2e-admin account.
 *
 * No real request is ever changed: every PATCH or DELETE sent to
 * /api/media-requests/[id] is answered here, recorded and never reaches the
 * server. The first test reads the real requests (whatever they are); the
 * others answer the list with fixed requests, so the actions can be tried.
 */

import { test, expect, type Page, type Request } from '@playwright/test'
import path from 'path'

const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')
const LIST_ADDRESS = '/admin?vue=mediatheque&onglet=bibliotheque'
const REQUESTS_ROUTE = '/api/media-requests'

const SUMMARY = /^(Aucune demande en attente|1 demande en attente|[\d\s]+ demandes en attente)$/

interface Fixture {
  id: string
  user_id: string
  user_name: string
  user_is_test: boolean
  tmdb_id: number | null
  media_type: 'movie' | null
  title: string
  year: number | null
  status: 'pending' | 'added' | 'rejected'
  created_at: string
  updated_at: string
}

function fixture(id: string, title: string, extra: Partial<Fixture> = {}): Fixture {
  const day = new Date(Date.now() - 2 * 86_400_000).toISOString()
  return {
    id, user_id: `u-${id}`, user_name: 'Marie', user_is_test: false, tmdb_id: 1, media_type: 'movie',
    title, year: null, status: 'pending', created_at: day, updated_at: day, ...extra,
  }
}

const FIXTURES = [
  fixture('e2e-r1', 'Dune', { year: 2021 }),
  fixture('e2e-r2', 'Heat', { user_name: 'Lionel' }),
  fixture('e2e-r3', 'Film du compte de test', { user_name: 'e2e-user', user_is_test: true }),
  fixture('e2e-r4', 'Le Parrain', { status: 'rejected' }),
]

/**
 * Answers every write sent to a request (PATCH, DELETE) and records it; the
 * list itself is read from the server, or answered with `list` when given.
 */
async function guardRequests(page: Page, list?: Fixture[]): Promise<Request[]> {
  const writes: Request[] = []
  await page.route((url) => url.pathname === REQUESTS_ROUTE || url.pathname.startsWith(`${REQUESTS_ROUTE}/`), async (route) => {
    const request = route.request()
    if (request.method() === 'GET') {
      if (list && new URL(request.url()).pathname === REQUESTS_ROUTE) {
        return route.fulfill({ json: { success: true, requests: list } })
      }
      return route.fallback()
    }
    writes.push(request)
    return route.fulfill({ json: { success: true, data: { updated_at: new Date().toISOString() } } })
  })
  return writes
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

async function openList(page: Page, address = LIST_ADDRESS) {
  await page.goto(address)
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur (.env)')
  }
}

function section(page: Page) {
  return page.getByRole('main').getByRole('region', { name: 'Demandes', exact: true })
}

function pending(page: Page) {
  return section(page).getByRole('list', { name: 'Demandes en attente' })
}

function bodyOf(request: Request): unknown {
  return request.postDataJSON()
}

test.describe('Demandes de films (Mediatheque)', () => {
  test.use({ storageState: ADMIN_STATE })

  test('la section s\'affiche entre l\'en-tete et la liste, avec les vraies demandes en attente', async ({ page }) => {
    const writes = await guardRequests(page)
    await openList(page)

    await expect(section(page).getByRole('heading', { name: 'Demandes', exact: true })).toBeVisible({ timeout: 15_000 })
    const summary = section(page).getByText(SUMMARY)
    await expect(summary).toBeVisible({ timeout: 15_000 })

    // Same count as the route, test accounts left out
    const answer = await page.request.get(REQUESTS_ROUTE)
    expect(answer.ok()).toBe(true)
    const body = (await answer.json()) as { requests: Array<{ status: string; user_is_test?: boolean }> }
    const expected = body.requests.filter((r) => r.status === 'pending' && r.user_is_test !== true).length
    const text = await summary.innerText()
    expect(text === 'Aucune demande en attente' ? 0 : Number(text.replace(/\D/g, ''))).toBe(expected)
    await expect(pending(page).getByRole('listitem')).toHaveCount(expected)

    // Placed before the Films / Séries selector
    const sectionBox = await section(page).boundingBox()
    const selectorBox = await page.getByRole('main').getByRole('group', { name: 'Films ou séries' }).boundingBox()
    expect(sectionBox!.y + sectionBox!.height).toBeLessThanOrEqual(selectorBox!.y + 1)

    expect(writes).toHaveLength(0)
  })

  test('Marquer comme ajoute, Annuler, Refuser avec confirmation et Remettre en attente', async ({ page }) => {
    const dialogs = forbidDialogs(page)
    const writes = await guardRequests(page, FIXTURES)
    await openList(page)

    await expect(section(page).getByText('2 demandes en attente')).toBeVisible({ timeout: 15_000 })
    await expect(pending(page).getByRole('listitem')).toHaveCount(2)
    await expect(section(page).getByText('Film du compte de test')).toHaveCount(0)

    // Marquer comme ajouté: no confirmation, a short note with "Annuler"
    await pending(page).getByRole('listitem').filter({ hasText: 'Dune' }).getByRole('button', { name: 'Marquer comme ajouté' }).click()
    await expect(section(page).getByText('« Dune » (2021) est marqué comme ajouté.')).toBeVisible()
    await expect(section(page).getByText('1 demande en attente')).toBeVisible()
    await section(page).getByRole('button', { name: 'Annuler', exact: true }).click()
    await expect(section(page).getByText('« Dune » (2021) est remis en attente.')).toBeVisible()
    await expect(section(page).getByText('2 demandes en attente')).toBeVisible()

    // Refuser: asked inside the page
    await pending(page).getByRole('listitem').filter({ hasText: 'Heat' }).getByRole('button', { name: 'Refuser' }).click()
    const confirm = section(page).getByRole('group', { name: 'Confirmer le refus de « Heat »' })
    await expect(confirm.getByText('Refuser la demande « Heat » de Lionel ?')).toBeVisible()
    await expect(confirm.getByRole('button', { name: 'Annuler' })).toBeFocused()
    await confirm.getByRole('button', { name: 'Refuser la demande' }).click()
    await expect(section(page).getByText('La demande « Heat » est refusée.')).toBeVisible()
    await expect(section(page).getByText('1 demande en attente')).toBeVisible()

    // Demandes traitées: grey, status and date, "Remettre en attente" only
    await section(page).getByRole('button', { name: 'Voir les demandes traitées' }).click()
    const processed = section(page).getByRole('list', { name: 'Demandes traitées' })
    await expect(processed.getByRole('listitem')).toHaveCount(2)
    const parrain = processed.getByRole('listitem').filter({ hasText: 'Le Parrain' })
    await expect(parrain).toContainText(/Refusé le \d{1,2} \S+/)
    await expect(parrain.getByRole('button')).toHaveText(['Remettre en attente'])
    await parrain.getByRole('button', { name: 'Remettre en attente' }).click()
    await expect(section(page).getByText('« Le Parrain » est remis en attente.')).toBeVisible()
    await expect(section(page).getByText('2 demandes en attente')).toBeVisible()

    // Every write was answered here, none reached the server
    expect(writes.map((request) => [request.method(), new URL(request.url()).pathname, bodyOf(request)])).toEqual([
      ['PATCH', '/api/media-requests/e2e-r1', { status: 'added' }],
      ['PATCH', '/api/media-requests/e2e-r1', { status: 'pending' }],
      ['PATCH', '/api/media-requests/e2e-r2', { status: 'rejected' }],
      ['PATCH', '/api/media-requests/e2e-r4', { status: 'pending' }],
    ])
    expect(dialogs).toEqual([])
  })

  test('sans demande en attente, la section tient sur une ligne grise', async ({ page }) => {
    const writes = await guardRequests(page, [FIXTURES[2], FIXTURES[3]])
    await openList(page)

    await expect(section(page).getByText('Aucune demande en attente')).toBeVisible({ timeout: 15_000 })
    await expect(pending(page)).toHaveCount(0)
    await expect(section(page).getByRole('button', { name: 'Voir les demandes traitées' })).toBeVisible()
    expect(writes).toHaveLength(0)
  })

  test('la ligne du tableau de bord ouvre la Mediatheque sur la section Demandes', async ({ page }) => {
    const writes = await guardRequests(page)
    await page.route('**/api/admin/overview', (route) => route.fulfill({
      json: {
        generatedAt: new Date().toISOString(),
        catalog: { films: 522, series: 42, episodes: 2181, pendingConversion: 0 },
        volume: null,
        watching: { activeViewers: 0, accounts: 5 },
        transcode: { active: 0, pending: 0, failed: 0, queueSize: 0, current: null },
        followUps: [{ kind: 'pending-requests', tone: 'signal', count: 2 }],
        attentionCount: 1,
        build: { version: 'a1b2c3d4e5f6', startedAt: new Date().toISOString() },
      },
    }))
    await openList(page, '/admin')

    const line = page.getByRole('main').getByRole('region', { name: 'À suivre', exact: true })
      .getByRole('listitem').filter({ hasText: '2 demandes de films en attente' })
    await line.getByRole('link', { name: 'Ouvrir la médiathèque' }).click()

    await expect(page).toHaveURL(/\/admin\?vue=mediatheque&onglet=bibliotheque#demandes$/)
    const heading = section(page).getByRole('heading', { name: 'Demandes', exact: true })
    await expect(heading).toBeFocused({ timeout: 15_000 })
    await expect(heading).toBeInViewport()
    expect(writes).toHaveLength(0)
  })

  test.describe('a 390 px de large', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('la section reste lisible, sans debordement, cibles d\'au moins 44 px', async ({ page }) => {
      const writes = await guardRequests(page, FIXTURES)
      await openList(page)
      await expect(pending(page).getByRole('listitem')).toHaveCount(2, { timeout: 15_000 })

      const box = await section(page).boundingBox()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(390)
      const overflow = await page.getByRole('main').evaluate((element) => element.scrollWidth - element.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)

      const buttons = section(page).getByRole('button')
      const count = await buttons.count()
      expect(count).toBeGreaterThanOrEqual(5)
      for (let i = 0; i < count; i++) {
        const target = await buttons.nth(i).boundingBox()
        expect(target!.height).toBeGreaterThanOrEqual(44)
        expect(target!.x + target!.width).toBeLessThanOrEqual(390)
      }
      expect(writes).toHaveLength(0)
    })
  })
})
