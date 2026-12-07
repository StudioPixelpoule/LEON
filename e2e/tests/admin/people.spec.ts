/**
 * E2E: the Personnes screen (ADMIN-5), with the e2e-admin account: one
 * screen without sub-tabs, the former addresses lead to it, test accounts
 * are not shown, and the deletion and the cancellation of an invitation are
 * confirmed inside the page after a preview.
 *
 * No account is ever invited, deleted or changed: every POST, PATCH or
 * DELETE sent to the account and invitation routes is answered here,
 * recorded and never reaches the server. The flows that click an action run
 * on a simulated list (made-up people and ids), so even a broken guard could
 * not touch a real account. The refusal tests of the route send a DELETE for
 * an id no account has, refused before anything is read.
 */

import { test, expect, type Page } from '@playwright/test'
import path from 'path'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'
const ADMIN_STATE = path.resolve(__dirname, '../../.auth/admin.json')
const USER_STATE = path.resolve(__dirname, '../../.auth/user.json')
const ADDRESS = '/admin?vue=personnes'
/** No account has this id */
const NOBODY_ID = '00000000-0000-4000-8000-000000000000'

/** Routes whose writes are answered here */
const ACCOUNT_PATHS = ['/api/admin/users', '/api/users', '/api/admin/invitations']

const LEA_ID = '11111111-1111-4111-8111-111111111111'
const CAMILLE_ID = '22222222-2222-4222-8222-222222222222'
const SELF_ID = '33333333-3333-4333-8333-333333333333'

interface Captured {
  method: string
  pathname: string
  search: string
}

function simulatedPerson(overrides: Record<string, unknown>) {
  return {
    id: LEA_ID,
    email: 'lea@example.test',
    display_name: 'Léa',
    created_at: '2026-10-01T10:00:00Z',
    last_sign_in_at: '2026-12-01T10:00:00Z',
    email_confirmed: true,
    invited_at: '2026-10-01T10:00:00Z',
    invitation_pending: false,
    in_progress_count: 0,
    completed_count: 0,
    total_watch_time_minutes: 0,
    in_progress_items: [],
    is_admin: false,
    is_self: false,
    last_watched: null,
    ...overrides,
  }
}

function simulatedList() {
  return [
    simulatedPerson({ id: SELF_ID, email: 'admin@example.test', display_name: 'Lionel', is_admin: true, is_self: true }),
    simulatedPerson({
      id: LEA_ID,
      last_watched: { title: 'Kaamelott', episode: 'S2E1', at: '2026-12-05T21:30:00Z' },
    }),
    simulatedPerson({
      id: CAMILLE_ID, email: 'camille@example.test', display_name: 'Camille', last_sign_in_at: null,
      email_confirmed: false, invitation_pending: true, invited_at: '2026-12-03T18:00:00Z',
    }),
    simulatedPerson({ id: '44444444-4444-4444-8444-444444444444', email: 'e2e-user@leon.direct', display_name: 'Test' }),
  ]
}

/** Answers and records every write to the account and invitation routes */
async function guardWrites(page: Page): Promise<Captured[]> {
  const writes: Captured[] = []
  await page.route((url) => ACCOUNT_PATHS.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)), async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fallback()
    const url = new URL(request.url())
    writes.push({ method: request.method(), pathname: url.pathname, search: url.search })
    const pathname = url.pathname
    const message = pathname.startsWith('/api/admin/users/')
      ? (url.search.includes('mode=invitation') ? 'L\'invitation de Camille est annulée.' : 'Le compte de Léa est supprimé.')
      : 'Invitation envoyée.'
    return route.fulfill({ json: { success: true, message } })
  })
  return writes
}

/**
 * Simulated list and previews (made-up ids, nothing real is read). An
 * account whose deletion was intercepted leaves the simulated list too, as it
 * would leave the real one.
 */
async function simulate(page: Page, writes: Captured[]) {
  await page.route((url) => url.pathname === '/api/users', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const removed = writes
      .filter((write) => write.method === 'DELETE' && write.pathname.startsWith('/api/admin/users/'))
      .map((write) => write.pathname.split('/').pop())
    const users = simulatedList().filter((user) => !removed.includes(user.id))
    return route.fulfill({ json: { success: true, users, count: users.length } })
  })
  await page.route((url) => url.pathname.startsWith('/api/admin/users/'), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const id = new URL(route.request().url()).pathname.split('/').pop()
    const preview = id === CAMILLE_ID
      ? { name: 'Camille', activated: false, favorites: 0, positions: 0, history: 0, requests: 0 }
      : { name: 'Léa', activated: true, favorites: 3, positions: 1, history: 14, requests: 2 }
    return route.fulfill({ json: { success: true, preview } })
  })
}

async function openAdmin(page: Page, address = ADDRESS) {
  await page.goto(address)
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirige — TEST_ADMIN_EMAIL doit etre dans ADMIN_EMAILS du serveur')
  }
}

function list(page: Page) {
  return page.getByRole('main').getByRole('region', { name: 'Liste des personnes', exact: true })
}

function rowOf(page: Page, name: string) {
  return list(page).getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(`^${name}`) }) })
}

test.describe('Personnes - acces a la route des comptes', () => {
  test('sans connexion, la route refuse sans rediriger', async ({ playwright }) => {
    const anonymous = await playwright.request.newContext({ storageState: { cookies: [], origins: [] } })
    try {
      for (const method of ['get', 'delete'] as const) {
        const response = await anonymous[method](`${BASE_URL}/api/admin/users/${NOBODY_ID}`, { maxRedirects: 0, failOnStatusCode: false })
        expect(response.status()).toBe(401)
        expect(response.headers().location).toBeUndefined()
      }
    } finally {
      await anonymous.dispose()
    }
  })

  test.describe('simple utilisateur', () => {
    test.use({ storageState: USER_STATE })

    test('la route refuse un simple utilisateur', async ({ page }) => {
      await page.goto('/films')
      for (const method of ['get', 'delete'] as const) {
        const response = await page.request[method](`${BASE_URL}/api/admin/users/${NOBODY_ID}`, { maxRedirects: 0, failOnStatusCode: false })
        expect(response.status()).toBe(403)
      }
    })
  })
})

test.describe('Personnes - ecran', () => {
  test.use({ storageState: ADMIN_STATE })

  test('l\'entree ouvre un seul ecran, sans sous-onglets, sans comptes de test', async ({ page }) => {
    const writes = await guardWrites(page)
    await openAdmin(page, '/admin')
    await page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Personnes', exact: true }).click()

    await expect(page).toHaveURL(/\/admin\?vue=personnes$/)
    await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Personnes', exact: true })).toBeAttached()
    await expect(page.getByRole('navigation', { name: 'Sections de Personnes' })).toHaveCount(0)
    await expect(list(page)).toBeVisible({ timeout: 15_000 })

    // The real list: a title-sentence, and no test account anywhere
    await expect(page.getByText(/^(Personne n'a de compte|Une personne|.+ personnes)\.$/).first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/(Personne ne regarde en ce moment|regarde .+)\./).first()).toBeVisible()
    await expect(list(page).getByText(/e2e-/i)).toHaveCount(0)
    await expect(list(page).getByText('Les comptes de test ne sont pas affichés.', { exact: false })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Inviter une personne' })).toBeVisible()

    expect(writes).toEqual([])
  })

  for (const former of ['utilisateurs', 'activite']) {
    test(`l'ancienne adresse onglet=${former} mene a l'ecran`, async ({ page }) => {
      await guardWrites(page)
      await openAdmin(page, `/admin?vue=personnes&onglet=${former}`)
      await expect(page).toHaveURL(/\/admin\?vue=personnes$/)
      await expect(list(page)).toBeVisible({ timeout: 15_000 })
      await expect(page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Personnes', exact: true }))
        .toHaveAttribute('aria-current', 'page')
    })
  }

  test('aucune action sur soi-meme ni sur un administrateur', async ({ page }) => {
    const writes = await guardWrites(page)
    await simulate(page, writes)
    await openAdmin(page)
    await expect(page.getByText('Trois personnes.', { exact: true })).toBeVisible({ timeout: 15_000 })

    await expect(rowOf(page, 'Lionel').getByRole('button')).toHaveCount(0)
    await expect(rowOf(page, 'Lionel').getByText('Administrateur', { exact: true })).toBeVisible()
    await expect(rowOf(page, 'Léa').getByRole('button', { name: 'Supprimer le compte' })).toBeVisible()
    await expect(rowOf(page, 'Camille').getByRole('button', { name: 'Renvoyer', exact: true })).toBeVisible()
    await expect(rowOf(page, 'Camille').getByRole('button', { name: 'Annuler l\'invitation' })).toBeVisible()
    await expect(list(page).getByText('e2e-user@leon.direct')).toHaveCount(0)
    expect(writes).toEqual([])
  })

  test('supprimer un compte : apercu, confirmation dans la page, requete interceptee', async ({ page }) => {
    const writes = await guardWrites(page)
    await simulate(page, writes)
    await openAdmin(page)
    await expect(page.getByText('Trois personnes.', { exact: true })).toBeVisible({ timeout: 15_000 })

    const dialogs: string[] = []
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message())
      void dialog.dismiss()
    })
    await rowOf(page, 'Léa').getByRole('button', { name: 'Supprimer le compte' }).click()
    const group = page.getByRole('group', { name: 'Supprimer le compte de Léa ?' })
    await expect(group.getByText(/3 favoris, 1 position de lecture, 14 lignes d'historique et 2 demandes de films\. C'est irréversible\./)).toBeVisible()
    await expect(group.getByRole('button', { name: 'Annuler', exact: true })).toBeFocused()

    // « Annuler » changes nothing
    await group.getByRole('button', { name: 'Annuler', exact: true }).click()
    await expect(group).toHaveCount(0)
    expect(writes).toEqual([])

    await rowOf(page, 'Léa').getByRole('button', { name: 'Supprimer le compte' }).click()
    await page.getByRole('group', { name: 'Supprimer le compte de Léa ?' }).getByRole('button', { name: 'Supprimer le compte de Léa' }).click()

    await expect(list(page).getByRole('rowheader', { name: /^Léa/ })).toHaveCount(0)
    await expect(page.getByText('Deux personnes.', { exact: true })).toBeVisible()
    expect(writes).toEqual([{ method: 'DELETE', pathname: `/api/admin/users/${LEA_ID}`, search: '' }])
    // Confirmed inside the page, never by a browser dialog
    expect(dialogs).toEqual([])
  })

  test('annuler une invitation : requete interceptee', async ({ page }) => {
    const writes = await guardWrites(page)
    await simulate(page, writes)
    await openAdmin(page)
    await expect(page.getByText('Trois personnes.', { exact: true })).toBeVisible({ timeout: 15_000 })

    await rowOf(page, 'Camille').getByRole('button', { name: 'Annuler l\'invitation' }).click()
    const group = page.getByRole('group', { name: 'Annuler l\'invitation de Camille ?' })
    await expect(group.getByText(/le lien de l'invitation ne fonctionnera plus/)).toBeVisible()
    await group.getByRole('button', { name: 'Annuler l\'invitation de Camille' }).click()

    await expect(list(page).getByRole('rowheader', { name: /^Camille/ })).toHaveCount(0)
    expect(writes).toEqual([{ method: 'DELETE', pathname: `/api/admin/users/${CAMILLE_ID}`, search: '?mode=invitation' }])
  })

  test.describe('a 390 px de large', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('lisible, sans debordement, cibles de 44 px et focus de 2 px', async ({ page }) => {
      const writes = await guardWrites(page)
      await simulate(page, writes)
      await openAdmin(page)
      await expect(page.getByText('Trois personnes.', { exact: true })).toBeVisible({ timeout: 15_000 })

      const main = page.getByRole('main')
      const overflow = await main.evaluate((element) => element.scrollWidth - element.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)

      const buttons = [
        page.getByRole('button', { name: 'Inviter une personne' }),
        rowOf(page, 'Léa').getByRole('button', { name: 'Supprimer le compte' }),
        rowOf(page, 'Camille').getByRole('button', { name: 'Renvoyer', exact: true }),
        rowOf(page, 'Camille').getByRole('button', { name: 'Annuler l\'invitation' }),
      ]
      for (const button of buttons) {
        const box = await button.boundingBox()
        expect(box).not.toBeNull()
        expect(box!.height).toBeGreaterThanOrEqual(44)
        expect(box!.x).toBeGreaterThanOrEqual(0)
        expect(box!.x + box!.width).toBeLessThanOrEqual(390)
      }

      await buttons[1].focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      const outline = await buttons[1].evaluate((element) => {
        const style = getComputedStyle(element)
        return { style: style.outlineStyle, width: style.outlineWidth }
      })
      expect(outline).toEqual({ style: 'solid', width: '2px' })
      expect(writes).toEqual([])
    })
  })
})
