/**
 * E2E: an address that opens a sheet (COURRIELS-2a), the links of LEON's
 * emails. /films?fiche=<id> opens the film's sheet over the catalogue,
 * /series?fiche=<id> the series'. Closing the sheet takes the parameter out
 * of the address without a new history step. An unknown id opens the page
 * normally, with a discreet message.
 *
 * Read only: nothing is written to the database.
 */

import { test, expect, type Page } from '@playwright/test'
import { aFilm, aSeries, UNKNOWN_ID, type LinkedTitle } from '../../helpers/linked-sheet'

const MESSAGE = 'Ce titre n’est plus disponible.'

/** The sheet opened by the address shows this title */
async function expectSheetOf(page: Page, title: LinkedTitle) {
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { level: 1 })).toHaveText(title.title, { timeout: 30_000 })
  return dialog
}

test.describe('Fiche ouverte par l\'adresse', () => {
  test('/films?fiche= ouvre la fiche du film, la fermeture retire le paramètre sans étape d\'historique', async ({ page }) => {
    const film = await aFilm(page.request)

    await page.goto(`/films?fiche=${film.id}`)
    const dialog = await expectSheetOf(page, film)
    // Over the catalogue, not instead of it
    await expect(page.getByRole('heading', { level: 2, name: 'Derniers ajouts', exact: true })).toBeAttached()
    expect(new URL(page.url()).searchParams.get('fiche')).toBe(film.id)

    const historyLength = await page.evaluate(() => window.history.length)
    await dialog.getByRole('button', { name: 'Fermer', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await expect.poll(() => new URL(page.url()).search).toBe('')
    expect(new URL(page.url()).pathname).toBe('/films')
    expect(await page.evaluate(() => window.history.length)).toBe(historyLength)
    await expect(page.getByText(MESSAGE)).toHaveCount(0)
  })

  test('/series?fiche= ouvre la fiche de la série, Échap la ferme et retire le paramètre', async ({ page }) => {
    const series = await aSeries(page.request)

    await page.goto(`/series?fiche=${series.id}`)
    await expectSheetOf(page, series)

    const historyLength = await page.evaluate(() => window.history.length)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await expect.poll(() => new URL(page.url()).search).toBe('')
    expect(new URL(page.url()).pathname).toBe('/series')
    expect(await page.evaluate(() => window.history.length)).toBe(historyLength)
  })

  test('les autres paramètres de l\'adresse restent après la fermeture', async ({ page }) => {
    const film = await aFilm(page.request)

    await page.goto(`/films?source=courriel&fiche=${film.id}`)
    const dialog = await expectSheetOf(page, film)
    await dialog.getByRole('button', { name: 'Fermer', exact: true }).click()

    await expect.poll(() => new URL(page.url()).search).toBe('?source=courriel')
  })

  test('un identifiant inconnu ouvre la page sans fiche, avec un message discret', async ({ page }) => {
    await page.goto(`/films?fiche=${UNKNOWN_ID}`)

    await expect(page.getByRole('status').filter({ hasText: MESSAGE })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 2, name: 'Derniers ajouts', exact: true })).toBeVisible()
    // The parameter leaves the address: a reload does not show the message again
    await expect.poll(() => new URL(page.url()).search).toBe('')

    await page.getByRole('button', { name: 'Fermer le message' }).click()
    await expect(page.getByText(MESSAGE)).toHaveCount(0)
  })

  test('un identifiant mal formé ou une série inconnue : même message', async ({ page }) => {
    await page.goto('/series?fiche=%3Cscript%3E')
    await expect(page.getByRole('status').filter({ hasText: MESSAGE })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await page.goto(`/series?fiche=${UNKNOWN_ID}`)
    await expect(page.getByRole('status').filter({ hasText: MESSAGE })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('un film demandé sur la page Séries n\'ouvre rien', async ({ page }) => {
    const film = await aFilm(page.request)
    await page.goto(`/series?fiche=${film.id}`)
    await expect(page.getByRole('status').filter({ hasText: MESSAGE })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
})
