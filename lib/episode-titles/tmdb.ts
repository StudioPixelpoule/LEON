/**
 * What TMDB says about episode titles (TITRES-ÉPISODES).
 *
 * - fetchEpisodeWithTitle: one episode, for the import (watcher and series
 *   scan). French first, English when the French data are incomplete or the
 *   French title is generic, the original language of the series only when
 *   both titles are generic.
 * - fetchSeasonTitles: every title of a season in one language, one call,
 *   for the refresh.
 * - fetchOriginalLanguage: the original language of a series.
 *
 * None of them throws: a failure answers null and is logged without the key.
 */

import { chooseEpisodeTitle, isGenericEpisodeTitle, type EpisodeTitleChoice } from './rule'

const TMDB_BASE_URL = 'https://api.themoviedb.org/3'

/** The fields of a TMDB episode LEON reads. */
export interface TmdbEpisodeFields {
  name?: string | null
  overview?: string | null
  still_path?: string | null
  air_date?: string | null
  vote_average?: number | null
  runtime?: number | null
}

/** Languages whose call is already made before the original language. */
const ASKED_FIRST = new Set(['fr', 'en'])

function apiKey(): string | null {
  return process.env.TMDB_API_KEY || null
}

/** GET on TMDB, one retry after a 429. Null on any failure. */
async function getJson<T>(pathAndQuery: string, key: string): Promise<T | null> {
  const separator = pathAndQuery.includes('?') ? '&' : '?'
  const url = `${TMDB_BASE_URL}${pathAndQuery}${separator}api_key=${key}`
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetch(url)
      if (response.status === 429 && attempt === 1) {
        const wait = parseInt(response.headers.get('Retry-After') || '10', 10)
        await new Promise(resolve => setTimeout(resolve, Math.min(Math.max(wait, 1), 30) * 1000))
        continue
      }
      if (!response.ok) return null
      return await response.json() as T
    } catch (error) {
      console.warn(`[TMDB] ${pathAndQuery} unreadable: ${error instanceof Error ? error.name : 'unknown'}`)
      return null
    }
  }
  return null
}

/** Original languages already read: they do not change (an import reads one per episode). */
const originalLanguages = new Map<number, string>()

/** The original language of a series (ISO 639-1, e.g. « ja »), or null. */
export async function fetchOriginalLanguage(tmdbSeriesId: number): Promise<string | null> {
  const known = originalLanguages.get(tmdbSeriesId)
  if (known) return known
  const key = apiKey()
  if (!key) return null
  const series = await getJson<{ original_language?: string | null }>(`/tv/${tmdbSeriesId}`, key)
  const language = series?.original_language?.trim().toLowerCase()
  if (!language) return null
  originalLanguages.set(tmdbSeriesId, language)
  return language
}

/**
 * The title of every episode of a season in one language, by episode number.
 * Null when TMDB did not answer (the refresh then writes nothing for it).
 */
export async function fetchSeasonTitles(
  tmdbSeriesId: number,
  seasonNumber: number,
  language: string
): Promise<Map<number, string> | null> {
  const key = apiKey()
  if (!key) return null
  const season = await getJson<{ episodes?: Array<{ episode_number?: number; name?: string | null }> }>(
    `/tv/${tmdbSeriesId}/season/${seasonNumber}?language=${encodeURIComponent(language)}`,
    key
  )
  if (!season || !Array.isArray(season.episodes)) return null
  const titles = new Map<number, string>()
  for (const episode of season.episodes) {
    if (typeof episode.episode_number === 'number') titles.set(episode.episode_number, episode.name ?? '')
  }
  return titles
}

function episodePath(tmdbSeriesId: number, seasonNumber: number, episodeNumber: number, language: string): string {
  return `/tv/${tmdbSeriesId}/season/${seasonNumber}/episode/${episodeNumber}?language=${encodeURIComponent(language)}`
}

/**
 * One episode for the import: its metadata and the title to store.
 * The metadata follow the former rule (French when it has a summary or an
 * image, else English); the title follows chooseEpisodeTitle.
 */
export async function fetchEpisodeWithTitle(
  tmdbSeriesId: number,
  seasonNumber: number,
  episodeNumber: number
): Promise<{ data: TmdbEpisodeFields; title: EpisodeTitleChoice } | null> {
  const key = apiKey()
  if (!key) return null

  const fr = await getJson<TmdbEpisodeFields>(episodePath(tmdbSeriesId, seasonNumber, episodeNumber, 'fr-FR'), key)
  const frComplete = Boolean(fr && (fr.overview || fr.still_path))
  const needEnglish = !frComplete || isGenericEpisodeTitle(fr?.name)
  const en = needEnglish
    ? await getJson<TmdbEpisodeFields>(episodePath(tmdbSeriesId, seasonNumber, episodeNumber, 'en-US'), key)
    : null

  if (!fr && !en) return null

  let original: string | null = null
  if (isGenericEpisodeTitle(fr?.name) && isGenericEpisodeTitle(en?.name)) {
    const language = await fetchOriginalLanguage(tmdbSeriesId)
    if (language && !ASKED_FIRST.has(language)) {
      const inOriginal = await getJson<TmdbEpisodeFields>(
        episodePath(tmdbSeriesId, seasonNumber, episodeNumber, language),
        key
      )
      original = inOriginal?.name ?? null
    }
  }

  const data: TmdbEpisodeFields = frComplete && fr ? fr : { ...(fr ?? {}), ...(en ?? {}) }
  const title = chooseEpisodeTitle({ fr: fr?.name, en: en?.name, original }, episodeNumber)
  return { data, title }
}
