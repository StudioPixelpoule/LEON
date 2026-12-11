/**
 * The episode import finds the folder of the series in one step
 * (PROTECTION-SÉRIES): a file named SxxEyy that is not inside the folder of a
 * series is ignored with a warning, instead of the former endless climb to
 * "/" that froze LEON. Simulated database: no real base is reached.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import path from 'path'

const db = vi.hoisted(() => ({
  /** Every table the importer asked for */
  tables: [] as string[],
  /** Every .eq(column, value) filter, in order */
  filters: [] as Array<[string, unknown]>,
}))

vi.mock('@/lib/supabase', () => {
  const query = () => {
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        db.filters.push([column, value])
        return chain
      },
      limit: () => chain,
      // The series exists and already has the episode: the import stops there
      maybeSingle: async () => ({ data: { id: 'series-1', title: 'Show', tmdb_id: null }, error: null }),
    }
    return chain
  }
  const client = {
    from: (table: string) => {
      db.tables.push(table)
      return query()
    },
  }
  return { createSupabaseAdmin: () => client }
})

vi.mock('@/lib/cache-invalidation', () => ({ invalidateMediaCaches: vi.fn() }))

import { importSeriesEpisode } from '@/lib/watcher/episode-importer'
import { SERIES_DIR } from '@/lib/watcher/types'

const FILMS_DIR = '/leon/media/films'

/** Run the import. The former loop was synchronous: a regression hangs the run rather than failing a timeout */
async function importFile(filepath: string): Promise<void> {
  await importSeriesEpisode(filepath, () => {})
}

describe('importSeriesEpisode: where the series folder is', () => {
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    db.tables = []
    db.filters = []
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function expectIgnored(filepath: string): void {
    expect(db.tables).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
    const message = String(warn.mock.calls[0][0])
    expect(message).toContain('[WATCHER] Episode ignored')
    // The file name, never its full path
    expect(message).toContain(path.basename(filepath))
    expect(message).not.toContain(filepath)
  }

  it('ignores a SxxEyy file copied into the films folder', async () => {
    const filepath = `${FILMS_DIR}/Show S01E01.mkv`
    await importFile(filepath)
    expectIgnored(filepath)
  }, 2000)

  it('ignores a SxxEyy file loose at the root of the series folder', async () => {
    const filepath = `${SERIES_DIR}/Show S01E01.mkv`
    await importFile(filepath)
    expectIgnored(filepath)
  }, 2000)

  it('ignores a SxxEyy file out of every known folder, "/" included', async () => {
    for (const filepath of ['/tmp/Show S01E01.mkv', '/Show S01E01.mkv']) {
      db.tables = []
      warn.mockClear()
      await importFile(filepath)
      expectIgnored(filepath)
    }
  }, 2000)

  it('ignores a folder whose name only starts like the series folder', async () => {
    const filepath = `${SERIES_DIR}-old/Show/Show S01E01.mkv`
    await importFile(filepath)
    expectIgnored(filepath)
  }, 2000)

  it('imports a file two levels down into the series of the first folder', async () => {
    await importFile(`${SERIES_DIR}/Show/Saison 1/Show S01E02.mkv`)
    expect(warn).not.toHaveBeenCalled()
    expect(db.filters[0]).toEqual(['local_folder_path', `${SERIES_DIR}/Show`])
    expect(db.filters).toContainEqual(['season_number', 1])
    expect(db.filters).toContainEqual(['episode_number', 2])
  }, 2000)

  it('imports a file deeper still, and one right in the series folder, the same way', async () => {
    await importFile(`${SERIES_DIR}/Show/Saison 1/Disque 2/Show S01E03.mkv`)
    expect(db.filters[0]).toEqual(['local_folder_path', `${SERIES_DIR}/Show`])

    db.filters = []
    await importFile(`${SERIES_DIR}/Show/Show S02E01.mkv`)
    expect(db.filters[0]).toEqual(['local_folder_path', `${SERIES_DIR}/Show`])
    expect(warn).not.toHaveBeenCalled()
  }, 2000)
})
