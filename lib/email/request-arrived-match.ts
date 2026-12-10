/**
 * Which title of the catalogue answers a film request (COURRIELS-3). Pure:
 * the rows are read elsewhere (lib/email/request-arrived-store.ts), the rule
 * of « watchable » is lib/availability.ts.
 *
 * - A film request ('movie') is answered by a film of `media` with the same
 *   TMDB id that is watchable.
 * - A series request ('tv') is answered by a series of `series` with the
 *   same TMDB id that has at least one watchable episode.
 * - A request without a type tries both. TMDB numbers films and series
 *   separately, so the same number can name a film and a series: when both
 *   answer, the one whose title is the requested title wins, then the one of
 *   the requested year, then the film.
 * - A free message (no TMDB id) is never answered automatically.
 */

export type RequestMediaType = 'movie' | 'tv' | null
export type MatchKind = 'film' | 'series'

export interface TitleMatch {
  kind: MatchKind
  id: string
}

/** What the matching needs to know of a request. */
export interface MatchableRequest {
  tmdbId: number | null
  mediaType: RequestMediaType
  title: string
  year: number | null
}

export interface FilmCandidate {
  id: string
  tmdbId: number | null
  title: string
  originalTitle: string | null
  year: number | null
  /** Watchable according to lib/availability.ts */
  playable: boolean
}

export interface SeriesCandidate {
  id: string
  tmdbId: number | null
  title: string
  originalTitle: string | null
  year: number | null
  /** Number of its watchable episodes */
  playableEpisodes: number
}

export interface Candidates {
  films: readonly FilmCandidate[]
  series: readonly SeriesCandidate[]
}

/** « Le Seigneur des anneaux : la communauté » → « le seigneur des anneaux la communaute ». */
export function normalizeTitle(title: string | null | undefined): string {
  return (title ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('fr-FR')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function sameTitle(request: MatchableRequest, candidate: { title: string; originalTitle: string | null }): boolean {
  const wanted = normalizeTitle(request.title)
  return wanted !== '' && (normalizeTitle(candidate.title) === wanted || normalizeTitle(candidate.originalTitle) === wanted)
}

function filmFor(request: MatchableRequest, films: readonly FilmCandidate[]): FilmCandidate | null {
  return films.find((film) => film.tmdbId === request.tmdbId && film.playable) ?? null
}

function seriesFor(request: MatchableRequest, series: readonly SeriesCandidate[]): SeriesCandidate | null {
  return series.find((item) => item.tmdbId === request.tmdbId && item.playableEpisodes > 0) ?? null
}

/** The watchable title that answers this request, or null. */
export function matchRequest(request: MatchableRequest, candidates: Candidates): TitleMatch | null {
  if (request.tmdbId === null || !Number.isInteger(request.tmdbId)) return null

  const film = request.mediaType === 'tv' ? null : filmFor(request, candidates.films)
  const series = request.mediaType === 'movie' ? null : seriesFor(request, candidates.series)

  if (film && series) {
    // Only possible without a type: the requested title, then its year, then the film
    if (sameTitle(request, series) && !sameTitle(request, film)) return { kind: 'series', id: series.id }
    if (sameTitle(request, film) && !sameTitle(request, series)) return { kind: 'film', id: film.id }
    if (request.year !== null && series.year === request.year && film.year !== request.year) {
      return { kind: 'series', id: series.id }
    }
    return { kind: 'film', id: film.id }
  }
  if (film) return { kind: 'film', id: film.id }
  if (series) return { kind: 'series', id: series.id }
  return null
}
