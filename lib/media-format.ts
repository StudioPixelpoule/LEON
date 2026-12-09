/**
 * Small text formats shared by the featured film, the poster cards and the
 * film and series sheets.
 */

/** TMDB gives a raw average (6.967): one decimal with a French comma, "7,0". */
export function formatRating(rating: number): string {
  return rating.toFixed(1).replace('.', ',')
}

/**
 * A synopsis opens with its first sentence brighter than the rest (mock-up).
 * Splits after the first sentence end followed by a space; one part if none.
 */
export function splitLeadSentence(text: string): [string, string] {
  const match = text.match(/^([\s\S]+?[.!?…])\s+([\s\S]+)$/)
  return match ? [match[1], match[2]] : [text, '']
}

/**
 * Time left to watch, from the saved position and duration (seconds):
 * "reste 42 min", "reste 1 h 05". Null when the duration is unknown or the
 * title is already over, so that nothing misleading is shown.
 */
export function formatRemaining(position: number, duration: number | null | undefined): string | null {
  if (!duration || duration <= 0 || position >= duration) return null
  const minutes = Math.max(1, Math.round((duration - position) / 60))
  if (minutes < 60) return `reste ${minutes} min`
  const hours = Math.floor(minutes / 60)
  return `reste ${hours} h ${String(minutes % 60).padStart(2, '0')}`
}

/** Episode under its poster: "Série, S1 É3" (mock-up). */
export function formatEpisodeLabel(seriesTitle: string, season: number, episode: number): string {
  return `${seriesTitle}, S${season} É${episode}`
}
