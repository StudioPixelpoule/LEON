/**
 * Episode titles (TITRES-ÉPISODES, decision of 2026-12-13 in DECISIONS.md).
 *
 * When nobody has written the French title of an episode on TMDB, TMDB
 * answers « Épisode N » (or « Episode N »). LEON then shows the English title,
 * or failing that the title in the series' original language, and keeps
 * « Épisode N » only when no title exists at all. Such a title is
 * provisional: the daily refresh (lib/episode-titles/refresh.ts) takes the
 * French title as soon as TMDB has one.
 *
 * One rule decides what « generic » means, used by the import, the refresh
 * and the backfill of the migration 20261213_episode_title_provisional.sql.
 */

/** « Épisode N », « Episode N », with or without spaces, whatever the case. */
const GENERIC_TITLE = /^\s*[ée]pisode\s*\d+\s*$/iu

/** True when the title says nothing but the episode number. Empty counts as generic. */
export function isGenericEpisodeTitle(title: string | null | undefined): boolean {
  if (typeof title !== 'string') return true
  const text = title.normalize('NFC')
  if (text.trim() === '') return true
  return GENERIC_TITLE.test(text)
}

/** The titles TMDB gives an episode, one per language asked. */
export interface EpisodeTitleCandidates {
  /** fr-FR */
  fr?: string | null
  /** en-US */
  en?: string | null
  /** The series' original language, when it is neither French nor English */
  original?: string | null
}

export type EpisodeTitleSource = 'fr' | 'en' | 'original' | 'placeholder'

export interface EpisodeTitleChoice {
  title: string
  /** Not French yet: the refresh will look again */
  provisional: boolean
  source: EpisodeTitleSource
}

/** A title worth showing, trimmed, or null when it is missing or generic. */
function usable(title: string | null | undefined): string | null {
  return typeof title === 'string' && !isGenericEpisodeTitle(title) ? title.trim() : null
}

/**
 * French if it is not generic; else English; else the original language;
 * else « Épisode N » (the generic French one from TMDB when there is one).
 */
export function chooseEpisodeTitle(
  candidates: EpisodeTitleCandidates,
  episodeNumber: number
): EpisodeTitleChoice {
  const fr = usable(candidates.fr)
  if (fr) return { title: fr, provisional: false, source: 'fr' }
  const en = usable(candidates.en)
  if (en) return { title: en, provisional: true, source: 'en' }
  const original = usable(candidates.original)
  if (original) return { title: original, provisional: true, source: 'original' }
  const tmdbPlaceholder = typeof candidates.fr === 'string' ? candidates.fr.trim() : ''
  return {
    title: tmdbPlaceholder || `Épisode ${episodeNumber}`,
    provisional: true,
    source: 'placeholder',
  }
}
