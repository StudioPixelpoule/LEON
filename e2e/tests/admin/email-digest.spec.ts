/**
 * E2E: the Courriel screen of the admin, the Friday digest (COURRIELS-2b),
 * the choice of « Le film de la semaine » and « Reporter » (COURRIELS-2c).
 *
 * No email leaves and nothing is written from here: every call of the screen
 * to /api/admin/email-digest (the edition, save, suspend, reset, preview,
 * « M'envoyer cet aperçu », search) is answered in the browser by a
 * simulated server and never reaches LEON. Only the access tests reach the
 * real routes, with requests that are refused or only read.
 */

import { test, expect, type Page, type Route } from '@playwright/test'
import path from 'path'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'
const USER_STATE = path.resolve(__dirname, '../../.auth/user.json')
const DIGEST_URL = `${BASE_URL}/api/admin/email-digest`
const SEND_AT = '2026-12-11T22:00:00.000Z'

interface Entry {
  key: string
  kind: 'film' | 'series' | 'episodes'
  id: string
  title: string
  year: number | null
  posterUrl: null
  detail: string | null
  pick: boolean
  rating: number | null
  wide: boolean
}

// Le Film B is the best rated but has no wide picture: LEON puts Le Film A forward
const ENTRIES: Entry[] = [
  { key: 'film:a', kind: 'film', id: 'a', title: 'Le Film A', year: 2024, posterUrl: null, detail: null, pick: false, rating: 8, wide: true },
  { key: 'episodes:s', kind: 'episodes', id: 's', title: 'La Série S', year: 2021, posterUrl: null, detail: 'Saison 2 : 3 nouveaux épisodes', pick: false, rating: 7.1, wide: true },
  { key: 'film:b', kind: 'film', id: 'b', title: 'Le Film B', year: 2023, posterUrl: null, detail: null, pick: false, rating: 9, wide: false },
]

const POOL = ['p', 'q', 'r', 't', 'u'].map((id) => ({ kind: 'film' as const, id, title: `Classique ${id.toUpperCase()}`, year: 1990, posterUrl: null }))

interface Simulated {
  status: 'draft' | 'suspended'
  adjusted: boolean
  note: string
  entries: Entry[]
  discoveries: typeof POOL
  featured: string | null
  postponed: Entry[]
}

function proposal(): Simulated {
  return { status: 'draft', adjusted: false, note: '', entries: ENTRIES, discoveries: POOL.slice(0, 3), featured: null, postponed: [] }
}

function screenAnswer(state: Simulated) {
  return {
    success: true,
    setup: 'ready',
    now: '2026-12-09T15:00:00.000Z',
    edition: {
      sendAt: SEND_AT,
      status: state.status,
      adjusted: state.adjusted,
      note: state.note,
      entries: state.entries,
      discoveries: state.discoveries,
      removedCount: 0,
      recipients: 5,
      featured: state.featured,
      postponed: state.postponed,
    },
    recent: null,
    pool: POOL,
    history: [{
      sendAt: '2026-12-04T22:00:00.000Z',
      status: 'nothing_new',
      completedAt: '2026-12-04T22:00:10.000Z',
      titles: 0,
      recipients: 0,
      sent: 0,
      refused: 0,
    }],
  }
}

interface Captured {
  saves: Record<string, unknown>[]
  actions: Record<string, unknown>[]
  previews: Record<string, unknown>[]
  sent: Record<string, unknown>[]
}

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
}

/** Open the Courriel screen with a simulated server for every call of the screen. */
async function openEmail(page: Page): Promise<Captured> {
  const captured: Captured = { saves: [], actions: [], previews: [], sent: [] }
  let state = proposal()

  await page.route('**/api/admin/email-digest', async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return json(route, screenAnswer(state))
    const body = request.postDataJSON() as Record<string, unknown>
    if (request.method() === 'PUT') {
      captured.saves.push(body)
      const order = body.order as string[]
      const known = new Map(ENTRIES.map((entry) => [entry.key, entry]))
      state = {
        ...state,
        adjusted: true,
        note: String(body.note ?? ''),
        featured: typeof body.featured === 'string' ? body.featured : null,
        postponed: ((body.postponed ?? []) as string[]).flatMap((key) => known.get(key) ?? []),
        entries: order.map((key) => known.get(key) ?? {
          key, kind: 'film', id: key.split(':')[1], title: 'Le Classique Ajouté', year: 1985, posterUrl: null, detail: null, pick: true, rating: null, wide: false,
        }),
      }
      return json(route, screenAnswer(state))
    }
    captured.actions.push(body)
    if (body.action === 'suspend') state = { ...state, status: 'suspended' }
    if (body.action === 'resume') state = { ...state, status: 'draft' }
    if (body.action === 'reset') state = proposal()
    return json(route, screenAnswer(state))
  })
  await page.route('**/api/admin/email-digest/preview', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    captured.previews.push(body)
    const order = (body.order as string[]).join(', ')
    // The simulated server puts forward the chosen title, else LEON's (Le Film A)
    const featured = ENTRIES.find((entry) => entry.key === (body.featured ?? 'film:a'))?.title ?? ''
    return json(route, {
      success: true,
      empty: false,
      subject: `Cette semaine sur LEON : 3 nouveautés, dont ${featured}`,
      html: `<!DOCTYPE html><html><body><h1>Aperçu simulé</h1><p id="featured">LE FILM DE LA SEMAINE : ${featured}</p><p id="order">${order}</p><p id="note">${String(body.note)}</p></body></html>`,
    })
  })
  await page.route('**/api/admin/email-digest/send-preview', async (route) => {
    captured.sent.push(route.request().postDataJSON() as Record<string, unknown>)
    return json(route, { success: true, status: 'sent', message: 'Aperçu envoyé à votre adresse.' })
  })
  await page.route('**/api/admin/email-digest/search**', (route) => json(route, {
    success: true,
    titles: [{ kind: 'film', id: 'classic', title: 'Le Classique Ajouté', year: 1985, posterUrl: null }],
  }))
  // Nothing else of the email features reaches LEON
  await page.route('**/api/admin/email-test', (route) => route.abort())

  await page.goto('/admin?vue=courriel')
  if (!page.url().includes('/admin')) {
    throw new Error('Admin redirected: TEST_ADMIN_EMAIL must be listed in ADMIN_EMAILS of the server')
  }
  await expect(page.getByText('Envoi prévu vendredi 11 décembre à 17 h, à 5 personnes.')).toBeVisible({ timeout: 15_000 })
  return captured
}

function entries(page: Page) {
  return page.getByRole('list', { name: 'Nouveautés du résumé, dans l\'ordre' }).getByRole('listitem')
}

function preview(page: Page) {
  return page.frameLocator('iframe[title="Aperçu du courriel"]')
}

test.describe('Ecran Courriel', () => {
  test('montre l\'etat de la semaine, les nouveautes, A decouvrir et l\'historique', async ({ page }) => {
    await openEmail(page)
    await expect(entries(page)).toHaveCount(3)
    await expect(entries(page).nth(1)).toContainText('Saison 2 : 3 nouveaux épisodes')
    await expect(page.getByRole('list', { name: 'Titres à découvrir' }).getByRole('listitem')).toHaveCount(3)
    await expect(page.getByRole('table').getByRole('row', { name: /4 décembre 2026/ })).toContainText('Sans nouveauté')
    // Nothing to save before a change
    await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  })

  test('ajuster au clavier puis enregistrer', async ({ page }) => {
    const captured = await openEmail(page)

    // Move the series to the top with the keyboard: the focus follows it
    await page.getByRole('button', { name: 'Monter La Série S' }).focus()
    await page.keyboard.press('Enter')
    await expect(entries(page).first()).toContainText('La Série S')
    await expect(page.getByRole('button', { name: 'Descendre La Série S' })).toBeFocused()

    // Remove a title (it can be put back until saved)
    await page.getByRole('button', { name: 'Retirer Le Film B' }).click()
    await expect(page.getByRole('group', { name: 'Titres retirés, pas encore enregistrés' })).toContainText('Le Film B')

    // Add a title of the catalogue
    await page.getByRole('button', { name: 'Ajouter un titre' }).click()
    await page.getByLabel('Ajouter un titre du catalogue').fill('classique')
    await page.getByRole('button', { name: /Le Classique Ajouté/ }).click()
    await expect(entries(page).last()).toContainText('Ajouté par vous')

    // A word, counted
    await page.getByLabel(/Affiché sous le film de la semaine/).fill('Bonne semaine à toutes et à tous !')
    await expect(page.getByText('34 / 500')).toBeVisible()

    // The preview follows the draft before it is saved
    await expect(preview(page).locator('#note')).toHaveText('Bonne semaine à toutes et à tous !')
    await expect(preview(page).locator('#order')).toHaveText('episodes:s, film:a, film:classic')

    await page.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(page.getByText('Le résumé partira avec vos choix.')).toBeVisible()
    expect(captured.saves).toEqual([{
      sendAt: SEND_AT,
      order: ['episodes:s', 'film:a', 'film:classic'],
      removed: ['film:b'],
      added: ['film:classic'],
      discoveries: POOL.slice(0, 3).map(({ kind, id }) => ({ kind, id })),
      note: 'Bonne semaine à toutes et à tous !',
      featured: null,
      postponed: [],
    }])
    await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  })

  test('choisir le film de la semaine, enregistrer, l\'apercu le montre', async ({ page }) => {
    const captured = await openEmail(page)

    // LEON's choice: the best rated title with a wide picture
    await expect(entries(page).first()).toContainText('Film de la semaine, choisi par LEON')
    await expect(page.getByRole('button', { name: 'Mettre Le Film A en film de la semaine' })).toHaveAttribute('aria-pressed', 'true')
    // A title without a wide picture cannot be put forward
    await expect(page.getByRole('button', { name: 'Mettre Le Film B en film de la semaine' })).toHaveCount(0)
    await expect(preview(page).locator('#featured')).toHaveText('LE FILM DE LA SEMAINE : Le Film A')

    // Lionel chooses the series: the line says so, the preview follows before saving
    await page.getByRole('button', { name: 'Mettre La Série S en film de la semaine' }).click()
    await expect(entries(page).nth(1)).toContainText('Film de la semaine, choisi par vous')
    await expect(entries(page).first()).not.toContainText('choisi par')
    await expect(page.getByRole('button', { name: 'Mettre Le Film A en film de la semaine' })).toHaveAttribute('aria-pressed', 'false')
    await expect(preview(page).locator('#featured')).toHaveText('LE FILM DE LA SEMAINE : La Série S')
    await expect(page.getByText('Cette semaine sur LEON : 3 nouveautés, dont La Série S')).toBeVisible()

    await page.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(page.getByText('Le résumé partira avec vos choix.')).toBeVisible()
    expect(captured.saves).toHaveLength(1)
    expect(captured.saves[0].featured).toBe('episodes:s')

    // Saved: the screen and the preview still show Lionel's choice
    await expect(entries(page).nth(1)).toContainText('Film de la semaine, choisi par vous')
    await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
    await expect(preview(page).locator('#featured')).toHaveText('LE FILM DE LA SEMAINE : La Série S')
    expect(captured.previews.at(-1)?.featured).toBe('episodes:s')

    // The choice goes back to LEON in one click
    await page.getByRole('button', { name: /Rendre à LEON le choix du film de la semaine/ }).click()
    await expect(entries(page).first()).toContainText('Film de la semaine, choisi par LEON')
    await expect(preview(page).locator('#featured')).toHaveText('LE FILM DE LA SEMAINE : Le Film A')
  })

  test('reporter un titre a la semaine suivante, puis annuler le report', async ({ page }) => {
    const captured = await openEmail(page)

    // The difference with « Retirer » is said on the screen and on each button
    await expect(page.getByText('« Reporter » garde le titre pour vendredi prochain, en tête des nouveautés.', { exact: false })).toBeVisible()
    const postpone = page.getByRole('button', { name: 'Reporter Le Film B à vendredi prochain' })
    await expect(postpone).toHaveAttribute('title', 'Annoncer ce titre vendredi prochain, en tête des nouveautés')
    await expect(page.getByRole('button', { name: 'Retirer Le Film B' })).toHaveAttribute('title', 'Ne jamais annoncer ce titre')

    await postpone.click()
    const postponed = page.getByRole('group', { name: 'Titres reportés à vendredi prochain' })
    await expect(postponed).toContainText('Le Film B')
    await expect(entries(page)).toHaveCount(2)
    // Not removed: the group of removed titles does not appear
    await expect(page.getByRole('group', { name: 'Titres retirés, pas encore enregistrés' })).toHaveCount(0)
    await expect(preview(page).locator('#order')).toHaveText('film:a, episodes:s')

    await page.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(page.getByText('Le résumé partira avec vos choix.')).toBeVisible()
    expect(captured.saves).toHaveLength(1)
    expect(captured.saves[0]).toMatchObject({ order: ['film:a', 'episodes:s'], removed: [], postponed: ['film:b'] })

    // Saved: still postponed, and the preview still leaves it out
    await expect(postponed).toContainText('Le Film B')
    await expect(preview(page).locator('#order')).toHaveText('film:a, episodes:s')

    // « Annuler le report »: back in its place, in the preview too
    await page.getByRole('button', { name: 'Annuler le report de Le Film B' }).click()
    await expect(postponed).toHaveCount(0)
    await expect(entries(page)).toHaveCount(3)
    await expect(entries(page).last()).toContainText('Le Film B')
    await expect(preview(page).locator('#order')).toHaveText('film:a, episodes:s, film:b')
    await page.getByRole('button', { name: 'Enregistrer' }).click()
    await expect.poll(() => captured.saves.length).toBe(2)
    expect(captured.saves[1]).toMatchObject({ order: ['film:a', 'episodes:s', 'film:b'], postponed: [] })
  })

  test('A decouvrir : un autre tirage remplace un titre', async ({ page }) => {
    const captured = await openEmail(page)
    await page.getByRole('button', { name: 'Autre tirage à la place de Classique P' }).click()
    const discoveries = page.getByRole('list', { name: 'Titres à découvrir' }).getByRole('listitem')
    await expect(discoveries.first()).toContainText('Classique T')

    await page.getByRole('button', { name: 'Enregistrer' }).click()
    await expect.poll(() => captured.saves.length).toBe(1)
    expect(captured.saves[0].discoveries).toEqual([
      { kind: 'film', id: 't' }, { kind: 'film', id: 'q' }, { kind: 'film', id: 'r' },
    ])
  })

  test('l\'apercu est isole et part seulement vers l\'administrateur', async ({ page }) => {
    const captured = await openEmail(page)
    const frame = page.locator('iframe[title="Aperçu du courriel"]')
    await expect(frame).toHaveAttribute('sandbox', '')
    await expect(preview(page).getByRole('heading', { name: 'Aperçu simulé' })).toBeVisible()
    await expect(page.getByText('Cette semaine sur LEON : 3 nouveautés, dont Le Film A')).toBeVisible()

    await page.getByRole('button', { name: 'M\'envoyer cet aperçu' }).click()
    await expect(page.getByText('Aperçu envoyé à votre adresse.')).toBeVisible()
    // The page never names an address: the server reads it from the session
    expect(captured.sent).toHaveLength(1)
    expect(JSON.stringify(captured.sent[0])).not.toContain('@')
  })

  test('suspendre puis reprendre la semaine', async ({ page }) => {
    const captured = await openEmail(page)
    await page.getByRole('button', { name: 'Suspendre cette semaine' }).click()
    await expect(page.getByText('Suspendu cette semaine.')).toBeVisible()
    await page.getByRole('button', { name: 'Reprendre' }).click()
    await expect(page.getByText('Envoi prévu vendredi 11 décembre à 17 h, à 5 personnes.')).toBeVisible()
    expect(captured.actions).toEqual([{ action: 'suspend', sendAt: SEND_AT }, { action: 'resume', sendAt: SEND_AT }])
  })

  test('revenir a la proposition de LEON, apres confirmation', async ({ page }) => {
    const captured = await openEmail(page)
    await page.getByLabel(/Affiché sous le film de la semaine/).fill('Un mot')
    await page.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(page.getByText('Le résumé partira avec vos choix.')).toBeVisible()

    await page.getByRole('button', { name: 'Revenir à la proposition de LEON' }).click()
    const confirm = page.getByRole('group', { name: 'Revenir à la proposition de LEON' })
    await expect(confirm.getByRole('button', { name: 'Annuler' })).toBeFocused()
    await confirm.getByRole('button', { name: 'Revenir à la proposition', exact: true }).click()

    await expect(page.getByLabel(/Affiché sous le film de la semaine/)).toHaveValue('')
    expect(captured.actions).toEqual([{ action: 'reset', sendAt: SEND_AT }])
  })
})

test.describe('Ecran Courriel - acces', () => {
  test('sans connexion, les routes refusent sans rediriger', async ({ playwright }) => {
    const anonymous = await playwright.request.newContext({ storageState: { cookies: [], origins: [] } })
    try {
      const response = await anonymous.get(DIGEST_URL, { maxRedirects: 0, failOnStatusCode: false })
      expect(response.status()).toBe(401)
      expect(response.headers().location).toBeUndefined()
    } finally {
      await anonymous.dispose()
    }
  })

  test('l\'administrateur lit l\'ecran (lecture seule)', async ({ page }) => {
    await page.goto('/admin')
    const response = await page.request.get(DIGEST_URL, { failOnStatusCode: false })
    expect(response.status()).toBe(200)
    // « missing » until the migration is applied, « ready » afterwards
    expect(['missing', 'ready']).toContain((await response.json()).setup)
  })

  test.describe('simple utilisateur', () => {
    test.use({ storageState: USER_STATE })

    test('l\'ecran le renvoie vers les films', async ({ page }) => {
      await page.goto('/admin?vue=courriel')
      await expect(page).toHaveURL(/\/films/, { timeout: 15_000 })
    })

    test('chaque route lui est refusee', async ({ page }) => {
      await page.goto('/films')
      const draft = { sendAt: SEND_AT, order: [], removed: [], added: [], discoveries: [], note: '', featured: null, postponed: [] }
      const answers = await Promise.all([
        page.request.get(DIGEST_URL, { maxRedirects: 0, failOnStatusCode: false }),
        page.request.put(DIGEST_URL, { data: draft, maxRedirects: 0, failOnStatusCode: false }),
        page.request.post(DIGEST_URL, { data: { action: 'suspend', sendAt: SEND_AT }, maxRedirects: 0, failOnStatusCode: false }),
        page.request.post(`${DIGEST_URL}/preview`, { data: draft, maxRedirects: 0, failOnStatusCode: false }),
        page.request.post(`${DIGEST_URL}/send-preview`, { data: draft, maxRedirects: 0, failOnStatusCode: false }),
        page.request.get(`${DIGEST_URL}/search?q=film`, { maxRedirects: 0, failOnStatusCode: false }),
      ])
      expect(answers.map((response) => response.status())).toEqual([403, 403, 403, 403, 403, 403])
    })
  })
})
