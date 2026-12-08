/**
 * Catalogue titles of media files, found by their path (ADMIN-6D): what the
 * Transcodage screen shows under "Terminés récemment" instead of the file name.
 *
 * - a film: its title in the database ("Dune");
 * - an episode: its series and number, written as on the Personnes screen
 *   ("Kaamelott (S1E3)", titleText in lib/admin-people.ts).
 *
 * A path is looked for under each Unicode form of its accents (lib/unicode-forms.ts):
 * a name stored "decomposed" on the NAS still finds its title. Read-only: two
 * queries for the whole list, whatever its length.
 */

import { titleText } from '@/lib/admin-people'
import { unicodeForms } from '@/lib/unicode-forms'

interface QueryAnswer<T> {
  data: T[] | null
  error: { message: string } | null
}

/** The part of the Supabase client used here (kept narrow so tests can stand in for it) */
export interface CatalogTitlesClient {
  from(table: 'media' | 'episodes'): {
    select(columns: string): {
      in(column: string, values: string[]): PromiseLike<QueryAnswer<unknown>>
    }
  }
}

interface FilmRow {
  title: string | null
  pcloud_fileid: string | null
}

interface EpisodeRow {
  filepath: string | null
  season_number: number | null
  episode_number: number | null
  series: { title: string | null } | Array<{ title: string | null }> | null
}

function seriesTitle(row: EpisodeRow): string | null {
  const series = Array.isArray(row.series) ? row.series[0] : row.series
  return series?.title?.trim() || null
}

function episodeTitle(row: EpisodeRow): string | null {
  const series = seriesTitle(row)
  if (!series) return null
  const numbered = typeof row.season_number === 'number' && typeof row.episode_number === 'number'
  return titleText({ title: series, episode: numbered ? `S${row.season_number}E${row.episode_number}` : null })
}

/**
 * Title of each path that matches a film or an episode, keyed by the path as
 * given. A path that matches nothing is absent from the map.
 */
export async function catalogTitlesByPath(client: CatalogTitlesClient, filepaths: string[]): Promise<Map<string, string>> {
  const titles = new Map<string, string>()
  const forms = Array.from(new Set(filepaths.flatMap((filepath) => unicodeForms(filepath))))
  if (forms.length === 0) return titles

  const [films, episodes] = await Promise.all([
    client.from('media').select('title, pcloud_fileid').in('pcloud_fileid', forms),
    client.from('episodes').select('filepath, season_number, episode_number, series:series_id(title)').in('filepath', forms),
  ])
  if (films.error) throw new Error(films.error.message)
  if (episodes.error) throw new Error(episodes.error.message)

  const byForm = new Map<string, string>()
  for (const row of (films.data ?? []) as FilmRow[]) {
    const title = row.title?.trim()
    if (row.pcloud_fileid && title) byForm.set(row.pcloud_fileid, title)
  }
  for (const row of (episodes.data ?? []) as EpisodeRow[]) {
    const title = episodeTitle(row)
    if (row.filepath && title && !byForm.has(row.filepath)) byForm.set(row.filepath, title)
  }

  for (const filepath of filepaths) {
    const title = unicodeForms(filepath).map((form) => byForm.get(form)).find(Boolean)
    if (title) titles.set(filepath, title)
  }
  return titles
}
