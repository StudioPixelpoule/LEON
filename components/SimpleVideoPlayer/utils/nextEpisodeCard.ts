/**
 * Words and ring of the next-episode card (NextEpisodeOverlay.tsx).
 *
 * - the ring around the round button fills up while the countdown runs:
 *   empty when it starts, full when the next episode starts by itself
 * - the card reads « S2 · É2 Titre »; its accessible name spells the action:
 *   « Lire l'épisode suivant : S2 É2, Titre »
 * - the next episode's length reads « 22 min », like the series sheet
 */

/** Length of the countdown before the next episode starts by itself, in seconds */
export const NEXT_EPISODE_COUNTDOWN_SECONDS = 5

/** What the card needs to name the next episode */
export interface NextEpisodeNaming {
  seasonNumber: number
  episodeNumber: number
  title?: string
}

/**
 * Share of the ring that is filled when `remaining` seconds are left out of
 * `total`: 0 when the countdown starts, 1 when it reaches zero. Always
 * between 0 and 1; an unusable value leaves the ring empty.
 */
export function countdownRingProgress(remaining: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(remaining)) return 0
  return Math.min(1, Math.max(0, (total - remaining) / total))
}

/** The episode's title, trimmed; empty when it has none */
function episodeTitle(episode: NextEpisodeNaming): string {
  return episode.title?.trim() ?? ''
}

/**
 * Line shown on the card: « S2 · É2 Titre ». A generic title (« Épisode 2 »)
 * is shown as it is; no title at all leaves the code alone.
 */
export function nextEpisodeHeading(episode: NextEpisodeNaming): string {
  const code = `S${episode.seasonNumber} · É${episode.episodeNumber}`
  const title = episodeTitle(episode)
  return title ? `${code} ${title}` : code
}

/** Accessible name of the card: « Lire l'épisode suivant : S2 É2, Titre » */
export function nextEpisodeAccessibleName(episode: NextEpisodeNaming): string {
  const code = `S${episode.seasonNumber} É${episode.episodeNumber}`
  const title = episodeTitle(episode)
  return `Lire l'épisode suivant : ${title ? `${code}, ${title}` : code}`
}

/** « 22 min » for a length in minutes; empty when the length is unknown */
export function formatEpisodeRuntime(minutes?: number | null): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) return ''
  return `${Math.round(minutes)} min`
}
