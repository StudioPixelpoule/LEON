/**
 * Catalogue titles of finished conversions, found by their path (ADMIN-6D).
 * The database is simulated: it compares paths byte by byte, like PostgreSQL.
 */

import { describe, it, expect } from 'vitest'
import { catalogTitlesByPath, type CatalogTitlesClient } from '@/lib/catalog-titles'

const FILMS = [
  { title: 'Dune : Deuxième partie', pcloud_fileid: '/leon/media/films/Dune.Part.Two.2024.mkv' },
  // Stored with its accents written in two characters
  { title: 'Kiki la petite sorcière', pcloud_fileid: '/leon/media/films/Kiki la petite sorcière.mkv'.normalize('NFD') },
]

const EPISODES = [
  { filepath: '/leon/media/series/Kaamelott/S01/Kaamelott S01E03.mkv', season_number: 1, episode_number: 3, series: { title: 'Kaamelott' } },
  { filepath: '/leon/media/series/Été/S02/Été S02E10.mkv'.normalize('NFC'), season_number: 2, episode_number: 10, series: [{ title: 'Les Étés' }] },
]

function database() {
  const queries: Array<{ table: string; column: string; values: string[] }> = []
  const client: CatalogTitlesClient = {
    from: (table) => ({
      select: () => ({
        in: async (column, values) => {
          queries.push({ table, column, values })
          const rows = table === 'media' ? FILMS : EPISODES
          const key = table === 'media' ? 'pcloud_fileid' : 'filepath'
          return { data: rows.filter((row) => values.includes((row as Record<string, unknown>)[key] as string)), error: null }
        },
      }),
    }),
  }
  return { client, queries }
}

describe('catalogTitlesByPath', () => {
  it('gives a film its title in the catalogue', async () => {
    const { client } = database()
    const titles = await catalogTitlesByPath(client, ['/leon/media/films/Dune.Part.Two.2024.mkv'])
    expect(titles.get('/leon/media/films/Dune.Part.Two.2024.mkv')).toBe('Dune : Deuxième partie')
  })

  it('writes an episode as the Personnes screen does: series and number', async () => {
    const { client } = database()
    const path = '/leon/media/series/Kaamelott/S01/Kaamelott S01E03.mkv'
    expect((await catalogTitlesByPath(client, [path])).get(path)).toBe('Kaamelott (S1E3)')
  })

  it('finds a path whatever the writing of its accents, keyed by the path as given', async () => {
    const { client } = database()
    const film = '/leon/media/films/Kiki la petite sorcière.mkv'.normalize('NFC')
    const episode = '/leon/media/series/Été/S02/Été S02E10.mkv'.normalize('NFD')
    const titles = await catalogTitlesByPath(client, [film, episode])
    expect(titles.get(film)).toBe('Kiki la petite sorcière')
    expect(titles.get(episode)).toBe('Les Étés (S2E10)')
  })

  it('leaves out a path that matches nothing, so the file name is shown', async () => {
    const { client } = database()
    const titles = await catalogTitlesByPath(client, ['/leon/media/films/Inconnu.mkv'])
    expect(titles.size).toBe(0)
  })

  it('reads the whole list in one query per table, never one per line', async () => {
    const { client, queries } = database()
    await catalogTitlesByPath(client, [
      '/leon/media/films/Dune.Part.Two.2024.mkv',
      '/leon/media/films/Inconnu.mkv',
      '/leon/media/series/Kaamelott/S01/Kaamelott S01E03.mkv',
    ])
    expect(queries.map((query) => `${query.table}.${query.column}`)).toEqual(['media.pcloud_fileid', 'episodes.filepath'])
    expect(await catalogTitlesByPath(client, [])).toEqual(new Map())
    expect(queries).toHaveLength(2)
  })

  it('fails loudly when the database answers an error (the route then keeps the file names)', async () => {
    const client: CatalogTitlesClient = {
      from: () => ({ select: () => ({ in: async () => ({ data: null, error: { message: 'down' } }) }) }),
    }
    await expect(catalogTitlesByPath(client, ['/a.mkv'])).rejects.toThrow('down')
  })
})
