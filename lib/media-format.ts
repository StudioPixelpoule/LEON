/**
 * Small text formats shared by the featured film, the poster cards and the
 * film and series sheets.
 */

/** TMDB gives a raw average (6.967): one decimal with a French comma, "7,0". */
export function formatRating(rating: number): string {
  return rating.toFixed(1).replace('.', ',')
}

/** A lead shorter than this is not a sentence worth setting apart (« 1978. », « M. ») */
const LEAD_MIN_LENGTH = 20
/** A lead made of numbers only: a date or a figure, not a sentence */
const ONLY_NUMBERS = /^[\d\s.,:/–-]+[.!?…]*$/
/** End of a sentence: its punctuation, followed by a space */
const SENTENCE_END = /[.!?…]+(?=\s)/g

/**
 * A synopsis opens with its first sentence brighter than the rest (mock-up):
 * returns [lead, rest]. A first « sentence » too short or made of numbers
 * only (« 1978. », « M. ») takes the next one with it. When no lead is left
 * with something after it (one sentence, no full stop), nothing is set
 * apart: ['', whole text].
 */
export function splitLeadSentence(text: string): [string, string] {
  const trimmed = text.trim()
  for (const match of Array.from(trimmed.matchAll(SENTENCE_END))) {
    const end = (match.index ?? 0) + match[0].length
    const lead = trimmed.slice(0, end)
    if (lead.length >= LEAD_MIN_LENGTH && !ONLY_NUMBERS.test(lead)) {
      const rest = trimmed.slice(end).trim()
      return rest ? [lead, rest] : ['', trimmed]
    }
  }
  return ['', trimmed]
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
