/**
 * Helpers of the linked-sheet tests (/films?fiche=<id>, /series?fiche=<id>,
 * COURRIELS-2a): a film and a series of the real catalogue, read with a
 * request context (no browser cache, so never an empty 304 answer).
 * Read only.
 */

import { expect, type APIRequestContext } from '@playwright/test'

export interface LinkedTitle {
  id: string
  title: string
}

/** An id that matches nothing in LEON (well-formed UUID) */
export const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000'

/** A film the Films page shows (identified on TMDB, converted) */
export async function aFilm(request: APIRequestContext): Promise<LinkedTitle> {
  const response = await request.get('/api/media/grouped?type=movie')
  expect(response.ok()).toBe(true)
  const body = (await response.json()) as { media?: Array<{ id: string; title: string; tmdb_id: number | null }> }
  const film = (body.media ?? []).find((movie) => movie.tmdb_id && movie.title)
  if (!film) throw new Error('No film in the catalogue')
  return { id: String(film.id), title: film.title }
}

/** A series the Séries page shows */
export async function aSeries(request: APIRequestContext): Promise<LinkedTitle> {
  const response = await request.get('/api/series/list')
  expect(response.ok()).toBe(true)
  const body = (await response.json()) as { series?: Array<{ id: string; title: string }> }
  const series = (body.series ?? []).find((serie) => serie.title)
  if (!series) throw new Error('No series in the catalogue')
  return { id: String(series.id), title: series.title }
}
