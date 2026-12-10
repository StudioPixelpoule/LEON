/**
 * E2E: a signed-out person who follows an email link to a sheet
 * (/films?fiche=<id>, /series?fiche=<id>, COURRIELS-2a) signs in, comes back
 * to the same address, parameter included, and the sheet opens.
 *
 * Each test signs in from a fresh browser context with the real form. The
 * ids are read beforehand with the saved session of the test user. Read only.
 */

import { test, expect, type Page } from '@playwright/test'
import path from 'path'
import { aFilm, aSeries, type LinkedTitle } from '../../helpers/linked-sheet'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'
const USER_STATE = path.resolve(__dirname, '../../.auth/user.json')

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel('Adresse courriel').fill(email)
  await page.getByLabel('Mot de passe').fill(password)
  await page.getByRole('button', { name: /se connecter/i }).click()
}

for (const [page, pick] of [['/films', aFilm], ['/series', aSeries]] as const) {
  test(`${page}?fiche= sans connexion : connexion, retour sur l'adresse, fiche ouverte`, async ({ page: browser, playwright }) => {
    const email = process.env.TEST_USER_EMAIL
    const password = process.env.TEST_USER_PASSWORD
    if (!email || !password) {
      test.skip(true, 'Credentials de test non configurees')
      return
    }

    // The id is read with the saved session of the test user, then this browser starts signed out
    const request = await playwright.request.newContext({ baseURL: BASE_URL, storageState: USER_STATE })
    let title: LinkedTitle
    try {
      title = await pick(request)
    } finally {
      await request.dispose()
    }
    const address = `${page}?fiche=${title.id}`

    await browser.goto(address)
    await browser.waitForURL('**/login?**', { timeout: 10_000 })
    expect(new URL(browser.url()).searchParams.get('redirect')).toBe(address)

    await signIn(browser, email, password)

    await browser.waitForURL((url) => url.pathname === page && url.searchParams.get('fiche') === title.id, { timeout: 15_000 })
    await expect(browser.getByRole('dialog').getByRole('heading', { level: 1 })).toHaveText(title.title, { timeout: 30_000 })
  })
}
