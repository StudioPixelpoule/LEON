/**
 * The refresh of provisional episode titles (TITRES-ÉPISODES).
 *
 * An episode whose title is not French yet (title_provisional) is looked at
 * again: TMDB is asked season by season, one call per season and per
 * language, with a pause between calls. The French title replaces the
 * provisional one as soon as it exists; until then the choice of
 * lib/episode-titles/rule.ts applies (English, then original language, then
 * « Épisode N »).
 *
 * - Only provisional episodes are read and written. The write is
 *   conditional on title_provisional still being true, so a French title
 *   (or a title an administrator wrote meanwhile) is never replaced.
 * - Nothing is written unless the title changes or becomes French.
 * - A season TMDB did not answer is left as it is; so is an episode TMDB
 *   does not list. While no title exists in any language, nothing is
 *   written: a title is never replaced by « Épisode N ».
 * - One invalidation of the catalogue caches when at least one title changed.
 *
 * The database and TMDB come in through RefreshDeps, so the tests need neither.
 */

import { chooseEpisodeTitle, isGenericEpisodeTitle, type EpisodeTitleCandidates } from './rule'

export interface ProvisionalEpisode {
  id: string
  tmdbSeriesId: number
  seasonNumber: number
  episodeNumber: number
  title: string
}

export interface RefreshDeps {
  /** Every episode whose title is provisional and whose series has a TMDB id */
  loadProvisional(): Promise<ProvisionalEpisode[]>
  /** One TMDB call: the titles of a season in one language, null on failure */
  fetchSeasonTitles(tmdbSeriesId: number, seasonNumber: number, language: string): Promise<Map<number, string> | null>
  /** One TMDB call: the original language of a series, null on failure */
  fetchOriginalLanguage(tmdbSeriesId: number): Promise<string | null>
  /** Writes only if the episode is still provisional. True when a row changed. */
  writeTitle(episodeId: string, title: string, provisional: boolean): Promise<boolean>
  invalidateCaches(): void
  /** The pause between two TMDB calls */
  pause(): Promise<void>
}

export interface RefreshOutcome {
  episodes: number
  seasons: number
  tmdbCalls: number
  /** Titles written (French or not) */
  updated: number
  /** Of which now French */
  french: number
  /** Seasons left as they were because TMDB did not answer */
  failedSeasons: number
}

export const FRENCH = 'fr-FR'
export const ENGLISH = 'en-US'

/** Languages asked before the original language: no third call for them. */
const ASKED_FIRST = new Set(['fr', 'en'])

export async function refreshProvisionalTitles(deps: RefreshDeps): Promise<RefreshOutcome> {
  const outcome: RefreshOutcome = { episodes: 0, seasons: 0, tmdbCalls: 0, updated: 0, french: 0, failedSeasons: 0 }
  const episodes = await deps.loadProvisional()
  outcome.episodes = episodes.length
  if (episodes.length === 0) return outcome

  // Season by season
  const seasons = new Map<string, ProvisionalEpisode[]>()
  for (const episode of episodes) {
    const key = `${episode.tmdbSeriesId}:${episode.seasonNumber}`
    const group = seasons.get(key)
    if (group) group.push(episode)
    else seasons.set(key, [episode])
  }
  outcome.seasons = seasons.size

  let calls = 0
  async function call<T>(request: () => Promise<T>): Promise<T> {
    if (calls > 0) await deps.pause()
    calls++
    return request()
  }

  const originalLanguages = new Map<number, string | null>()
  async function originalLanguageOf(tmdbSeriesId: number): Promise<string | null> {
    if (!originalLanguages.has(tmdbSeriesId)) {
      originalLanguages.set(tmdbSeriesId, await call(() => deps.fetchOriginalLanguage(tmdbSeriesId)))
    }
    return originalLanguages.get(tmdbSeriesId) ?? null
  }

  for (const group of Array.from(seasons.values())) {
    const { tmdbSeriesId, seasonNumber } = group[0]

    const fr = await call(() => deps.fetchSeasonTitles(tmdbSeriesId, seasonNumber, FRENCH))
    if (!fr) {
      outcome.failedSeasons++
      continue
    }
    // An episode TMDB does not list is left alone
    const listed = group.filter(episode => fr.has(episode.episodeNumber))
    const stillWithoutFrench = listed.filter(episode => isGenericEpisodeTitle(fr.get(episode.episodeNumber)))

    let en: Map<number, string> | null = null
    let original: Map<number, string> | null = null
    let englishMissing = false
    let originalMissing = false
    if (stillWithoutFrench.length > 0) {
      en = await call(() => deps.fetchSeasonTitles(tmdbSeriesId, seasonNumber, ENGLISH))
      if (!en) englishMissing = true
      const stillWithoutTitle = en
        ? stillWithoutFrench.filter(episode => isGenericEpisodeTitle(en?.get(episode.episodeNumber)))
        : []
      if (stillWithoutTitle.length > 0) {
        const language = await originalLanguageOf(tmdbSeriesId)
        if (!language) originalMissing = true
        else if (!ASKED_FIRST.has(language)) {
          original = await call(() => deps.fetchSeasonTitles(tmdbSeriesId, seasonNumber, language))
          if (!original) originalMissing = true
        }
      }
    }
    if (englishMissing || originalMissing) outcome.failedSeasons++

    for (const episode of listed) {
      const candidates: EpisodeTitleCandidates = {
        fr: fr.get(episode.episodeNumber),
        en: en?.get(episode.episodeNumber),
        original: original?.get(episode.episodeNumber),
      }
      const choice = chooseEpisodeTitle(candidates, episode.episodeNumber)
      // A missing answer must not push the episode down to a lesser title
      if (choice.source !== 'fr' && englishMissing) continue
      if ((choice.source === 'original' || choice.source === 'placeholder') && originalMissing) continue
      // Still no title in any language: the generic one stays as it is
      // (neither a real title nor « Épisode 1 » ↔ « Episode 1 » swaps)
      if (choice.source === 'placeholder') continue
      const changes = choice.title !== episode.title || !choice.provisional
      if (!changes) continue
      if (await deps.writeTitle(episode.id, choice.title, choice.provisional)) {
        outcome.updated++
        if (!choice.provisional) outcome.french++
      }
    }
  }

  outcome.tmdbCalls = calls
  if (outcome.updated > 0) deps.invalidateCaches()
  return outcome
}
