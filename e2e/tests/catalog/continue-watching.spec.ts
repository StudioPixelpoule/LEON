/**
 * E2E: "Continuer le visionnage" row.
 *
 * A click (or Enter) on a poster resumes playback directly in the player, the
 * "i" button opens the details sheet, and closing the player returns to the
 * page. The positions seeded here belong to the test user and are deleted at
 * the end. The movie is never TEST_MEDIA_ID, which the API tests use in parallel.
 */

import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import path from 'path'

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000'
const USER_STATE = path.resolve(__dirname, '../../.auth/user.json')
const RESERVED_MEDIA_ID = process.env.TEST_MEDIA_ID || ''

interface InProgressItem {
  id: string
  title: string
  content_type?: 'movie' | 'episode'
  series_id?: string
}

interface SeriesListAnswer {
  series?: Array<{ id: string }>
}

interface SeriesAnswer {
  serie?: { seasons: Array<{ episodes: Array<{ id: string; filepath?: string }> }> }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function inProgress(context: APIRequestContext): Promise<InProgressItem[]> {
  const response = await context.get(`${BASE_URL}/api/media/in-progress`)
  expect(response.status()).toBe(200)
  const body: { media: InProgressItem[] } = await response.json()
  return body.media
}

/** Saves a position on the first candidate that then shows up in the in-progress list */
async function seed(
  context: APIRequestContext,
  candidateIds: string[],
  mediaType: 'movie' | 'episode',
  seeded: string[]
): Promise<InProgressItem | null> {
  for (const mediaId of candidateIds.slice(0, 5)) {
    const response = await context.post(`${BASE_URL}/api/playback-position`, {
      data: { mediaId, currentTime: 120, duration: 3600, media_type: mediaType },
      failOnStatusCode: false,
    })
    if (response.status() !== 200) continue
    seeded.push(mediaId)
    const item = (await inProgress(context)).find((entry) => entry.id === mediaId)
    if (item) return item
  }
  return null
}

const sheetTitle = (page: Page) => page.locator('[class*="modal" i] h1').first()
const playerVideo = (page: Page) => page.locator('video').first()

async function closePlayer(page: Page) {
  // The controls hide themselves: wake them up before clicking the close button
  await page.mouse.move(200, 200)
  await page.locator('[class*="closeButton"]').first().click({ force: true })
  await expect(playerVideo(page)).toHaveCount(0)
}

test.describe('Rangée Continuer le visionnage', () => {
  test.describe.configure({ mode: 'serial' })

  let user: APIRequestContext
  const seeded: string[] = []

  test.beforeAll(async ({ playwright }) => {
    user = await playwright.request.newContext({ storageState: USER_STATE })
  })

  test.afterAll(async () => {
    for (const mediaId of seeded) {
      await user.delete(`${BASE_URL}/api/playback-position?mediaId=${mediaId}`, { failOnStatusCode: false })
    }
    await user.dispose()
  })

  test('film : la jaquette reprend la lecture, le bouton i ouvre la fiche', async ({ page }) => {
    const catalogue = await user.get(`${BASE_URL}/api/media/grouped?type=movie`)
    expect(catalogue.status()).toBe(200)
    const body: { media?: Array<{ id: string }> } = await catalogue.json()
    const candidates = (body.media ?? []).map((movie) => movie.id).filter((id) => id !== RESERVED_MEDIA_ID)
    const movie = await seed(user, candidates, 'movie', seeded)
    test.skip(!movie, 'No transcoded movie available to seed a position')
    if (!movie) return

    await page.goto('/films')
    const title = escapeRegExp(movie.title)
    const poster = page.getByRole('button', { name: new RegExp(`^Reprendre la lecture de ${title}`) }).first()
    const info = page.getByRole('button', { name: `Ouvrir la fiche de ${movie.title}`, exact: true }).first()
    const remove = page.getByRole('button', { name: new RegExp(`^Retirer ${title}.* de la liste$`) }).first()
    await expect(poster).toBeVisible({ timeout: 20_000 })
    await expect(info).toBeAttached()
    await expect(remove).toBeAttached()

    // "i": details sheet, no player
    await info.focus()
    await page.keyboard.press('Enter')
    await expect(sheetTitle(page)).toBeVisible({ timeout: 10_000 })
    await expect(playerVideo(page)).toHaveCount(0)
    // The sheet's round « Fermer » button (FRONT-4)
    await page.getByRole('dialog').getByRole('button', { name: 'Fermer', exact: true }).click()
    await expect(sheetTitle(page)).toHaveCount(0)

    // Poster, with the keyboard: player directly, no sheet
    await poster.focus()
    await page.keyboard.press('Enter')
    await expect(playerVideo(page)).toBeAttached({ timeout: 15_000 })
    await expect(sheetTitle(page)).toHaveCount(0)

    // Closing the player returns to the page, not to a sheet
    await closePlayer(page)
    await expect(sheetTitle(page)).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Continuer le visionnage' })).toBeVisible()
  })

  test('épisode : la jaquette reprend l\'épisode, le bouton i ouvre la fiche de la série', async ({ page }) => {
    const list = await user.get(`${BASE_URL}/api/series/list`)
    expect(list.status()).toBe(200)
    const listBody: SeriesListAnswer = await list.json()

    let episode: InProgressItem | null = null
    for (const serie of (listBody.series ?? []).slice(0, 5)) {
      const details = await user.get(`${BASE_URL}/api/series/${serie.id}`)
      if (details.status() !== 200) continue
      const detailsBody: SeriesAnswer = await details.json()
      const episodeIds = (detailsBody.serie?.seasons ?? [])
        .flatMap((season) => season.episodes)
        .filter((entry) => entry.filepath)
        .map((entry) => entry.id)
      episode = await seed(user, episodeIds.slice(0, 2), 'episode', seeded)
      if (episode) break
    }
    test.skip(!episode, 'No transcoded episode available to seed a position')
    if (!episode) return

    await page.goto('/series')
    const title = escapeRegExp(episode.title)
    const poster = page.getByRole('button', { name: new RegExp(`^Reprendre la lecture de ${title}`) }).first()
    const info = page.getByRole('button', { name: `Ouvrir la fiche de ${episode.title}`, exact: true }).first()
    await expect(poster).toBeVisible({ timeout: 20_000 })

    // Poster: player directly, the series sheet is never shown
    await poster.click()
    await expect(playerVideo(page)).toBeAttached({ timeout: 15_000 })
    await expect(sheetTitle(page)).toHaveCount(0)

    await closePlayer(page)
    await expect(sheetTitle(page)).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Continuer le visionnage' })).toBeVisible()

    // "i": series sheet, no player
    await info.focus()
    await page.keyboard.press('Enter')
    await expect(sheetTitle(page)).toBeVisible({ timeout: 10_000 })
    await expect(playerVideo(page)).toHaveCount(0)
  })
})
