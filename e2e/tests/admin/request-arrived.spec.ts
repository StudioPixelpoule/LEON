/**
 * E2E: « Ta demande est arrivée » (COURRIELS-3) in the admin, with the
 * e2e-admin account.
 *
 * No email leaves and no request changes from here: the list of requests is
 * answered in the browser with fixed requests, every write to a request is
 * answered here and never reaches LEON, and the sample email call is
 * intercepted before it reaches the server. The access tests post to the real
 * sample route without being an administrator: it refuses before reading or
 * sending anything. The check that sends the real emails never runs on this
 * server (LEON_BACKGROUND_JOBS is not « on »).
 */

import { test, expect, type Page, type Request } from '@playwright/test'
import path from 'path'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'
const USER_STATE = path.resolve(__dirname, '../../.auth/user.json')
const REQUESTS_ROUTE = '/api/media-requests'
const SAMPLE_ROUTE = '/api/admin/email-request-arrived/sample'
const SAMPLE_URL = `${BASE_URL}${SAMPLE_ROUTE}`

const DAY = new Date(Date.now() - 3 * 86_400_000).toISOString()
const SENT_AT = new Date(Date.now() - 2 * 86_400_000).toISOString()

function request(id: string, title: string, extra: Record<string, unknown>) {
  return {
    id, user_id: `u-${id}`, user_name: 'Marie', user_is_test: false, tmdb_id: 42, media_type: 'movie',
    title, year: 2021, status: 'added', created_at: DAY, updated_at: DAY,
    notify_status: null, notify_reason: null, notified_at: null, ...extra,
  }
}

const REQUESTS = [
  request('e2e-n1', 'Dune', { notify_status: 'sent', notified_at: SENT_AT }),
  request('e2e-n2', 'Heat', { notify_status: 'skipped', notify_reason: 'no_account' }),
  request('e2e-n3', 'Alien', { notify_status: 'refused', notify_reason: 'unauthorized' }),
  request('e2e-n4', 'Le Parrain', { notify_status: 'skipped', notify_reason: 'before_launch' }),
  request('e2e-n5', 'Sirāt', { status: 'pending' }),
]

/** Answers the list with REQUESTS and every write here: nothing reaches the server. */
async function guardRequests(page: Page): Promise<Request[]> {
  const writes: Request[] = []
  await page.route((url) => url.pathname === REQUESTS_ROUTE || url.pathname.startsWith(`${REQUESTS_ROUTE}/`), async (route) => {
    const sent = route.request()
    if (sent.method() === 'GET') return route.fulfill({ json: { success: true, requests: REQUESTS } })
    writes.push(sent)
    return route.fulfill({ json: { success: true, data: { updated_at: new Date().toISOString() } } })
  })
  return writes
}

function section(page: Page) {
  return page.getByRole('main').getByRole('region', { name: 'Demandes', exact: true })
}

async function openAdmin(page: Page, address: string) {
  await page.goto(address)
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirected: TEST_ADMIN_EMAIL must be listed in ADMIN_EMAILS of the server')
  }
}

test.describe('Demandes : la personne a-t-elle ete prevenue ?', () => {
  test('chaque demande ajoutee dit si la personne a ete prevenue, et quand, ou pourquoi pas', async ({ page }) => {
    const writes = await guardRequests(page)
    await openAdmin(page, '/admin?vue=mediatheque')

    await expect(section(page).getByText('1 demande en attente')).toBeVisible({ timeout: 15_000 })
    await section(page).getByRole('button', { name: 'Voir les demandes traitées' }).click()
    const processed = section(page).getByRole('list', { name: 'Demandes traitées' })
    await expect(processed.getByRole('listitem')).toHaveCount(4)

    await expect(processed.getByRole('listitem').filter({ hasText: 'Dune' })).toContainText(/Ajouté le \d{1,2} \S+ · Prévenue le \d{1,2} \S+/)
    await expect(processed.getByRole('listitem').filter({ hasText: 'Heat' })).toContainText('Pas prévenue : compte supprimé')
    await expect(processed.getByRole('listitem').filter({ hasText: 'Alien' })).toContainText('Pas prévenue : refus de Resend')
    await expect(processed.getByRole('listitem').filter({ hasText: 'Le Parrain' })).toContainText('Ajoutée avant les courriels, pas prévenue')

    // Marking by hand says the email will follow, and « Annuler » stays possible
    await section(page).getByRole('list', { name: 'Demandes en attente' }).getByRole('listitem')
      .filter({ hasText: 'Sirāt' }).getByRole('button', { name: 'Marquer comme ajouté' }).click()
    await expect(section(page).getByText('« Sirāt » (2021) est marqué comme ajouté. La personne sera prévenue par courriel dans quelques minutes.')).toBeVisible()
    await expect(processed.getByRole('listitem').filter({ hasText: 'Sirāt' })).toContainText('Courriel prévu dans les prochaines minutes')
    await section(page).getByRole('button', { name: 'Annuler', exact: true }).click()
    await expect(section(page).getByText('« Sirāt » (2021) est remis en attente.')).toBeVisible()

    expect(writes.map((sent) => [sent.method(), new URL(sent.url()).pathname, sent.postDataJSON()])).toEqual([
      ['PATCH', '/api/media-requests/e2e-n5', { status: 'added' }],
      ['PATCH', '/api/media-requests/e2e-n5', { status: 'pending' }],
    ])
  })
})

test.describe('Courriel : exemple de demande arrivee', () => {
  async function openEmail(page: Page, answer: { status: number; body: Record<string, unknown> }): Promise<string[]> {
    const calls: string[] = []
    await page.route(`**${SAMPLE_ROUTE}`, async (route) => {
      calls.push(`${route.request().method()} ${route.request().postData() ?? ''}`)
      await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) })
    })
    // The digest of the screen is not what this file tests: nothing of it reaches LEON
    await page.route('**/api/admin/email-digest**', async (route) => {
      if (route.request().method() !== 'GET') return route.abort()
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, setup: 'missing' }) })
    })
    await openAdmin(page, '/admin')
    await page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Courriel', exact: true }).click()
    await expect(page.getByText(/La mise en place du résumé n’est pas terminée/)).toBeVisible({ timeout: 15_000 })
    return calls
  }

  test('le bouton envoie l\'exemple a l\'administrateur (intercepte) et confirme', async ({ page }) => {
    const calls = await openEmail(page, { status: 200, body: { success: true, status: 'sent', message: 'Exemple envoyé à votre adresse, avec « Sirāt ».' } })
    await page.getByRole('button', { name: 'M\'envoyer un exemple de demande arrivée' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Exemple envoyé à votre adresse, avec « Sirāt ».' })).toBeVisible()
    // No address, no body: the server reads the destination from the session
    expect(calls).toEqual(['POST '])
  })

  test('un refus est explique', async ({ page }) => {
    const message = 'L’envoi n’est pas configuré : la clé RESEND_API_KEY manque sur le serveur.'
    await openEmail(page, { status: 503, body: { success: false, status: 'not_configured', message } })
    await page.getByRole('button', { name: 'M\'envoyer un exemple de demande arrivée' }).click()
    await expect(page.getByRole('status').filter({ hasText: message })).toBeVisible()
  })

  test('sans connexion, la route refuse sans rediriger', async ({ playwright }) => {
    const anonymous = await playwright.request.newContext({ storageState: { cookies: [], origins: [] } })
    try {
      const response = await anonymous.post(SAMPLE_URL, { data: {}, maxRedirects: 0, failOnStatusCode: false })
      expect(response.status()).toBe(401)
      expect(response.headers().location).toBeUndefined()
    } finally {
      await anonymous.dispose()
    }
  })

  test.describe('simple utilisateur', () => {
    test.use({ storageState: USER_STATE })

    test('la route refuse un simple utilisateur', async ({ page }) => {
      await page.goto('/films')
      const response = await page.request.post(SAMPLE_URL, { data: {}, maxRedirects: 0, failOnStatusCode: false })
      expect(response.status()).toBe(403)
    })
  })
})
