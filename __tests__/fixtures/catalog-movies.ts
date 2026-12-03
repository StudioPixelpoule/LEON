/**
 * Realistic movie rows as stored in the `media` table, for catalog payload tests.
 *
 * Reproduces the production figures measured on 2026-12-03: 523 movies,
 * 43 cast members per movie on average (up to 395), each cast member with the
 * 12 TMDB fields and names and characters of the real average length, and a
 * director object of 11 fields (a plain name for one movie in ten, as for
 * movies imported by the file watcher). Generated deterministically (no
 * randomness) so measured sizes are stable.
 */

export const FIXTURE_MOVIE_COUNT = 523
const MAX_CAST = 395
const AVERAGE_CAST = 43

export interface StoredCastMember {
  id: number
  name: string
  adult: boolean
  order: number
  gender: number
  cast_id: number
  character: string
  credit_id: string
  popularity: number
  profile_path: string | null
  original_name: string
  known_for_department: string
}

export interface StoredDirector {
  id: number
  job: string
  name: string
  adult: boolean
  gender: number
  credit_id: string
  department: string
  popularity: number
  profile_path: string | null
  original_name: string
  known_for_department: string
}

export interface StoredMovieRow {
  id: string
  title: string
  original_title: string | null
  year: number | null
  poster_url: string | null
  backdrop_url: string | null
  overview: string | null
  rating: number | null
  tmdb_id: number | null
  release_date: string | null
  genres: string[] | null
  pcloud_fileid: string
  duration: number | null
  formatted_runtime: string | null
  movie_cast: StoredCastMember[] | null
  director: StoredDirector | string | null
  subtitles: Record<string, string> | null
  quality: string | null
  created_at: string | null
  trailer_url: string | null
}

const FIRST_NAMES = ['Jean', 'Marie', 'Sigourney', 'Tom', 'Isabelle', 'Michael', 'Catherine', 'Denzel', 'Juliette', 'Harrison']
const LAST_NAMES = ['Dupont', 'Weaver', 'Hanks', 'Huppert', 'Caine', 'Deneuve', 'Washington', 'Binoche', 'Ford', 'Gabin']

/** Deterministic hex string, shaped like a TMDB credit id (24 characters). */
function creditId(seed: number): string {
  let value = ''
  let x = seed * 2654435761
  for (let i = 0; i < 24; i++) {
    x = (x * 1103515245 + 12345) % 2147483648
    value += (x % 16).toString(16)
  }
  return value
}

/** About 13 characters on average, like the real names (13.3). */
function personName(seed: number): string {
  return `${FIRST_NAMES[seed % FIRST_NAMES.length]} ${LAST_NAMES[Math.floor(seed / 10) % LAST_NAMES.length]}`
}

/**
 * Cast size per movie: one movie with 395 people, the others spread around the
 * average so that the total matches 43 per movie.
 */
export function castSizeFor(index: number): number {
  if (index === 0) return MAX_CAST
  const remaining = AVERAGE_CAST * FIXTURE_MOVIE_COUNT - MAX_CAST
  const base = Math.floor(remaining / (FIXTURE_MOVIE_COUNT - 1))
  const extra = remaining - base * (FIXTURE_MOVIE_COUNT - 1)
  // Alternate ±20 around the base value: indices 1 to 522 hold as many odd as
  // even numbers, so the swings cancel out and the total stays exact
  const swing = index % 2 === 0 ? 20 : -20
  return base + swing + (index <= extra ? 1 : 0)
}

function castMember(movieIndex: number, order: number): StoredCastMember {
  const seed = movieIndex * 1000 + order
  const name = personName(seed)
  return {
    id: 100000 + seed,
    name,
    adult: false,
    order,
    gender: order % 3,
    cast_id: 10 + order,
    character: `Personnage ${order}`, // about 12 characters, like the real ones (11.9)
    credit_id: creditId(seed),
    popularity: Math.round((50 - (order % 50)) * 1.137 * 1000) / 1000,
    profile_path: order % 4 === 3 ? null : `/${creditId(seed + 7).slice(0, 27)}.jpg`,
    original_name: name,
    known_for_department: 'Acting',
  }
}

function director(movieIndex: number): StoredDirector {
  const seed = 900000 + movieIndex
  const name = personName(seed)
  return {
    id: seed,
    job: 'Director',
    name,
    adult: false,
    gender: 2,
    credit_id: creditId(seed),
    department: 'Directing',
    popularity: 12.345,
    profile_path: `/${creditId(seed + 3).slice(0, 27)}.jpg`,
    original_name: name,
    known_for_department: 'Directing',
  }
}

export function buildStoredMovie(index: number): StoredMovieRow {
  const castSize = castSizeFor(index)
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    title: `Film ${index}`,
    original_title: `Original Film ${index}`,
    year: 1960 + (index % 65),
    poster_url: `https://image.tmdb.org/t/p/w500/${creditId(index).slice(0, 27)}.jpg`,
    backdrop_url: `https://image.tmdb.org/t/p/original/${creditId(index + 1).slice(0, 27)}.jpg`,
    // About 470 bytes, the real average of the French TMDB synopses in the catalog
    overview:
      `Film ${index} : un résumé réaliste, de la longueur habituelle des synopsis TMDB en français. ` +
      'Quelques phrases présentent les personnages principaux, le lieu et l’époque, puis le point de ' +
      'départ de l’intrigue et ce qui met les personnages en mouvement, sans dévoiler la fin. Une ' +
      'dernière phrase évoque le ton du film, son genre et ce qui le rend singulier pour le public, ' +
      'comme le font souvent les résumés publiés par TMDB pour les films de ce catalogue.',
    rating: Math.round((5 + (index % 40) / 10) * 10) / 10,
    tmdb_id: 10000 + index,
    release_date: `${1960 + (index % 65)}-0${1 + (index % 9)}-1${index % 10}`,
    genres: ['Drame', 'Thriller', 'Comédie'].slice(0, 1 + (index % 3)),
    pcloud_fileid: `/leon/media/films/Film ${index} (${1960 + (index % 65)}).mkv`,
    duration: 5400 + index,
    formatted_runtime: '1h 30min',
    movie_cast: Array.from({ length: castSize }, (_, order) => castMember(index, order)),
    director: index % 10 === 9 ? personName(900000 + index) : director(index),
    subtitles: index % 2 === 0 ? { fr: `/leon/media/films/Film ${index}.fr.srt` } : null,
    quality: index % 5 === 0 ? '4K' : '1080p',
    created_at: new Date(Date.UTC(2026, 0, 1) + index * 3600_000).toISOString(),
    trailer_url: `https://www.youtube.com/watch?v=${creditId(index + 2).slice(0, 11)}`,
  }
}

export function buildStoredCatalog(count: number = FIXTURE_MOVIE_COUNT): StoredMovieRow[] {
  return Array.from({ length: count }, (_, index) => buildStoredMovie(index))
}
