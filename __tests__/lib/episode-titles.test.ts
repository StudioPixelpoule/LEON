/**
 * Episode titles (TITRES-ÉPISODES): the generic rule, the order of the
 * languages, the import's TMDB reading, and the refresh that only touches
 * provisional titles, never replaces a French one and asks TMDB once per
 * season and per language. TMDB and the database are simulated.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const db = vi.hoisted(() => ({
  /** Every call on the simulated Supabase, in order */
  calls: [] as Array<[string, ...unknown[]]>,
  /** What the next awaited query answers */
  answers: [] as Array<{ data: unknown; error: unknown }>,
}))

vi.mock('@/lib/supabase', () => {
  const query = (table: string) => {
    const chain: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'in', 'order', 'range', 'update', 'insert']) {
      chain[method] = (...args: unknown[]) => {
        db.calls.push([`${table}.${method}`, ...args])
        return chain
      }
    }
    chain.then = (resolve: (value: unknown) => unknown) =>
      resolve(db.answers.shift() ?? { data: [], error: null })
    return chain
  }
  return { createSupabaseAdmin: () => ({ from: (table: string) => query(table) }) }
})

vi.mock('@/lib/cache-invalidation', () => ({ invalidateMediaCaches: vi.fn() }))

import { chooseEpisodeTitle, isGenericEpisodeTitle } from '@/lib/episode-titles/rule'
import { refreshProvisionalTitles, type ProvisionalEpisode, type RefreshDeps } from '@/lib/episode-titles/refresh'
import { fetchEpisodeWithTitle } from '@/lib/episode-titles/tmdb'
import { insertEpisode } from '@/lib/episode-titles/insert'
import {
  realRefreshDeps,
  refreshEpisodeTitlesOnce,
  resetEpisodeTitleRefreshState,
  startEpisodeTitleRefresh,
} from '@/lib/episode-titles/scheduler'
import { createSupabaseAdmin } from '@/lib/supabase'

describe('the generic title rule', () => {
  it.each([
    'Épisode 1', 'Episode 12', 'épisode 3', 'EPISODE 4', 'ÉPISODE 5', 'Episode5', 'Épisode7',
    '  Épisode  8  ', 'Épisode 9', 'Épisode 10', '', '   ',
  ])('« %s » is generic', title => {
    expect(isGenericEpisodeTitle(title)).toBe(true)
  })

  it('null and undefined count as generic', () => {
    expect(isGenericEpisodeTitle(null)).toBe(true)
    expect(isGenericEpisodeTitle(undefined)).toBe(true)
  })

  it.each([
    'Pilote', 'Episode 3: The Return', "L'épisode 3", 'Épisode 3 bis', 'Episode', 'Episodes 1 2', 'Un épisode 4',
  ])('« %s » is a real title', title => {
    expect(isGenericEpisodeTitle(title)).toBe(false)
  })
})

describe('the order of the languages', () => {
  it('takes the French title when it is not generic', () => {
    expect(chooseEpisodeTitle({ fr: 'Le Pilote', en: 'Pilot', original: 'パイロット' }, 1))
      .toEqual({ title: 'Le Pilote', provisional: false, source: 'fr' })
  })

  it('takes the English title when the French one is generic, as provisional', () => {
    expect(chooseEpisodeTitle({ fr: 'Épisode 1', en: 'Pilot', original: 'パイロット' }, 1))
      .toEqual({ title: 'Pilot', provisional: true, source: 'en' })
  })

  it('takes the original language when French and English are generic', () => {
    expect(chooseEpisodeTitle({ fr: 'Épisode 2', en: 'Episode 2', original: '出発' }, 2))
      .toEqual({ title: '出発', provisional: true, source: 'original' })
  })

  it('keeps « Épisode N » when no title exists', () => {
    expect(chooseEpisodeTitle({ fr: 'Épisode 3', en: 'Episode 3', original: null }, 3))
      .toEqual({ title: 'Épisode 3', provisional: true, source: 'placeholder' })
    expect(chooseEpisodeTitle({}, 4)).toEqual({ title: 'Épisode 4', provisional: true, source: 'placeholder' })
  })

  it('trims the title it keeps', () => {
    expect(chooseEpisodeTitle({ fr: '  Le Pilote ' }, 1).title).toBe('Le Pilote')
  })
})

// ─── The refresh ──────────────────────────────────────────────────────────────

type Seasons = Record<string, Record<number, string> | null>

function episode(id: string, tmdbSeriesId: number, season: number, number: number, title: string): ProvisionalEpisode {
  return { id, tmdbSeriesId, seasonNumber: season, episodeNumber: number, title }
}

/** TMDB answers keyed « series:season:language »; null is a failure. */
function deps(episodes: ProvisionalEpisode[], seasons: Seasons, languages: Record<number, string | null> = {}) {
  const seasonCalls: string[] = []
  const languageCalls: number[] = []
  const writes: Array<{ id: string; title: string; provisional: boolean }> = []
  /** Episodes that became French meanwhile: their conditional write changes nothing */
  const frenchMeanwhile = new Set<string>()
  let pauses = 0
  let invalidations = 0
  const d: RefreshDeps = {
    loadProvisional: async () => episodes,
    fetchSeasonTitles: async (series, season, language) => {
      const key = `${series}:${season}:${language}`
      seasonCalls.push(key)
      const answer = seasons[key]
      return answer ? new Map(Object.entries(answer).map(([n, t]) => [Number(n), t])) : null
    },
    fetchOriginalLanguage: async series => {
      languageCalls.push(series)
      return languages[series] ?? null
    },
    writeTitle: async (id, title, provisional) => {
      if (frenchMeanwhile.has(id)) return false
      writes.push({ id, title, provisional })
      return true
    },
    invalidateCaches: () => { invalidations++ },
    pause: async () => { pauses++ },
  }
  return {
    d, seasonCalls, languageCalls, writes, frenchMeanwhile,
    pauses: () => pauses,
    invalidations: () => invalidations,
  }
}

describe('the refresh of provisional titles', () => {
  it('asks TMDB once per season and per language, never per episode', async () => {
    const s = deps(
      [
        episode('a1', 10, 1, 1, 'Episode 1'), episode('a2', 10, 1, 2, 'Episode 2'), episode('a3', 10, 1, 3, 'Episode 3'),
        episode('b1', 10, 2, 1, 'Episode 1'), episode('b2', 10, 2, 2, 'Episode 2'),
      ],
      {
        '10:1:fr-FR': { 1: 'Épisode 1', 2: 'Épisode 2', 3: 'Épisode 3' },
        '10:1:en-US': { 1: 'One', 2: 'Two', 3: 'Three' },
        '10:2:fr-FR': { 1: 'Épisode 1', 2: 'Épisode 2' },
        '10:2:en-US': { 1: 'Four', 2: 'Five' },
      }
    )
    const outcome = await refreshProvisionalTitles(s.d)
    expect(s.seasonCalls).toEqual(['10:1:fr-FR', '10:1:en-US', '10:2:fr-FR', '10:2:en-US'])
    expect(s.languageCalls).toEqual([])
    expect(outcome).toMatchObject({ episodes: 5, seasons: 2, tmdbCalls: 4, updated: 5, french: 0 })
  })

  it('pauses between two TMDB calls', async () => {
    const s = deps(
      [episode('a1', 10, 1, 1, 'Épisode 1'), episode('b1', 11, 1, 1, 'Épisode 1')],
      { '10:1:fr-FR': { 1: 'Un' }, '11:1:fr-FR': { 1: 'Deux' } }
    )
    await refreshProvisionalTitles(s.d)
    expect(s.seasonCalls).toHaveLength(2)
    expect(s.pauses()).toBe(1)
  })

  it('does not ask English when every episode of the season has its French title', async () => {
    const s = deps(
      [episode('a1', 10, 1, 1, 'Pilot'), episode('a2', 10, 1, 2, 'Épisode 2')],
      { '10:1:fr-FR': { 1: 'Le Pilote', 2: 'Le Retour' } }
    )
    const outcome = await refreshProvisionalTitles(s.d)
    expect(s.seasonCalls).toEqual(['10:1:fr-FR'])
    expect(s.writes).toEqual([
      { id: 'a1', title: 'Le Pilote', provisional: false },
      { id: 'a2', title: 'Le Retour', provisional: false },
    ])
    expect(outcome.french).toBe(2)
  })

  it('marks a French title final even when it equals the borrowed one', async () => {
    const s = deps([episode('a1', 10, 1, 1, 'Pilot')], { '10:1:fr-FR': { 1: 'Pilot' } })
    await refreshProvisionalTitles(s.d)
    expect(s.writes).toEqual([{ id: 'a1', title: 'Pilot', provisional: false }])
  })

  it('writes nothing when the title does not change', async () => {
    const s = deps(
      [episode('a1', 10, 1, 1, 'Pilot'), episode('a2', 10, 1, 2, 'Épisode 2')],
      { '10:1:fr-FR': { 1: 'Épisode 1', 2: 'Épisode 2' }, '10:1:en-US': { 1: 'Pilot', 2: 'Episode 2' } },
      { 10: 'en' }
    )
    const outcome = await refreshProvisionalTitles(s.d)
    expect(s.writes).toEqual([])
    expect(outcome.updated).toBe(0)
    expect(s.invalidations()).toBe(0)
  })

  it('never replaces a French title written meanwhile (the write is conditional)', async () => {
    const s = deps([episode('a1', 10, 1, 1, 'Épisode 1')], {
      '10:1:fr-FR': { 1: 'Épisode 1' }, '10:1:en-US': { 1: 'Pilot' },
    })
    s.frenchMeanwhile.add('a1')
    const outcome = await refreshProvisionalTitles(s.d)
    expect(outcome.updated).toBe(0)
    expect(s.invalidations()).toBe(0)
  })

  it('only touches the episodes the loader gives (the provisional ones)', async () => {
    const s = deps([episode('a2', 10, 1, 2, 'Épisode 2')], {
      '10:1:fr-FR': { 1: 'Le Pilote', 2: 'Le Retour' },
    })
    await refreshProvisionalTitles(s.d)
    expect(s.writes.map(write => write.id)).toEqual(['a2'])
  })

  it('asks the original language once per series, then the season in that language', async () => {
    const s = deps(
      [episode('a1', 20, 1, 1, 'Épisode 1'), episode('b1', 20, 2, 1, 'Épisode 1')],
      {
        '20:1:fr-FR': { 1: 'Épisode 1' }, '20:1:en-US': { 1: 'Episode 1' }, '20:1:ja': { 1: '出発' },
        '20:2:fr-FR': { 1: 'Épisode 1' }, '20:2:en-US': { 1: 'Episode 1' }, '20:2:ja': { 1: '帰還' },
      },
      { 20: 'ja' }
    )
    await refreshProvisionalTitles(s.d)
    expect(s.languageCalls).toEqual([20])
    expect(s.seasonCalls).toEqual(['20:1:fr-FR', '20:1:en-US', '20:1:ja', '20:2:fr-FR', '20:2:en-US', '20:2:ja'])
    expect(s.writes).toEqual([
      { id: 'a1', title: '出発', provisional: true },
      { id: 'b1', title: '帰還', provisional: true },
    ])
  })

  it('makes no third call when the original language is French or English', async () => {
    const s = deps(
      [episode('a1', 30, 1, 1, 'Episode 1')],
      { '30:1:fr-FR': { 1: 'Épisode 1' }, '30:1:en-US': { 1: 'Episode 1' } },
      { 30: 'en' }
    )
    await refreshProvisionalTitles(s.d)
    expect(s.seasonCalls).toEqual(['30:1:fr-FR', '30:1:en-US'])
  })

  it('never swaps one generic title for another (« Épisode 1 » stays, « Episode 1 » too)', async () => {
    const s = deps(
      [episode('a1', 30, 1, 1, 'Épisode 1'), episode('a2', 30, 1, 2, 'Episode 2')],
      { '30:1:fr-FR': { 1: 'Episode 1', 2: 'Épisode 2' }, '30:1:en-US': { 1: 'Episode 1', 2: 'Episode 2' } },
      { 30: 'fr' }
    )
    const outcome = await refreshProvisionalTitles(s.d)
    expect(s.writes).toEqual([])
    expect(outcome.updated).toBe(0)
  })

  it('writes nothing for a season TMDB did not answer in French', async () => {
    const s = deps([episode('a1', 10, 1, 1, 'Pilot')], { '10:1:fr-FR': null })
    const outcome = await refreshProvisionalTitles(s.d)
    expect(s.writes).toEqual([])
    expect(outcome.failedSeasons).toBe(1)
  })

  it('when English fails, writes the French titles only', async () => {
    const s = deps(
      [episode('a1', 10, 1, 1, 'Pilot'), episode('a2', 10, 1, 2, 'Return')],
      { '10:1:fr-FR': { 1: 'Le Pilote', 2: 'Épisode 2' }, '10:1:en-US': null }
    )
    await refreshProvisionalTitles(s.d)
    expect(s.writes).toEqual([{ id: 'a1', title: 'Le Pilote', provisional: false }])
  })

  it('when the original language is unknown, still takes an English title', async () => {
    const s = deps(
      [episode('a1', 10, 1, 1, 'Épisode 1'), episode('a2', 10, 1, 2, 'Reborn')],
      { '10:1:fr-FR': { 1: 'Épisode 1', 2: 'Épisode 2' }, '10:1:en-US': { 1: 'Pilot', 2: 'Episode 2' } },
      { 10: null }
    )
    await refreshProvisionalTitles(s.d)
    expect(s.writes).toEqual([{ id: 'a1', title: 'Pilot', provisional: true }])
  })

  it('never replaces a real title by « Épisode N »', async () => {
    const s = deps(
      [episode('a1', 10, 1, 1, 'Pilot')],
      { '10:1:fr-FR': { 1: 'Épisode 1' }, '10:1:en-US': { 1: 'Episode 1' } },
      { 10: 'en' }
    )
    await refreshProvisionalTitles(s.d)
    expect(s.writes).toEqual([])
  })

  it('leaves an episode TMDB does not list', async () => {
    const s = deps([episode('a9', 10, 1, 9, 'Épisode 9')], { '10:1:fr-FR': { 1: 'Le Pilote' } })
    await refreshProvisionalTitles(s.d)
    expect(s.writes).toEqual([])
  })

  it('invalidates the catalogue caches once when titles changed', async () => {
    const s = deps(
      [episode('a1', 10, 1, 1, 'Épisode 1'), episode('a2', 10, 1, 2, 'Épisode 2')],
      { '10:1:fr-FR': { 1: 'Un', 2: 'Deux' } }
    )
    await refreshProvisionalTitles(s.d)
    expect(s.invalidations()).toBe(1)
  })

  it('does nothing without provisional episodes', async () => {
    const s = deps([], {})
    const outcome = await refreshProvisionalTitles(s.d)
    expect(s.seasonCalls).toEqual([])
    expect(outcome.updated).toBe(0)
  })
})

// ─── The database side of the refresh ────────────────────────────────────────

describe('the refresh in the database', () => {
  beforeEach(() => {
    db.calls = []
    db.answers = []
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    resetEpisodeTitleRefreshState()
  })

  it('reads only provisional episodes, with the TMDB id of their series', async () => {
    db.answers.push(
      { data: [{ id: 'e1', series_id: 's1', tmdb_series_id: null, season_number: 1, episode_number: 2, title: 'Épisode 2' }], error: null },
      { data: [{ id: 's1', tmdb_id: 99 }], error: null }
    )
    const episodes = await realRefreshDeps().loadProvisional()
    expect(db.calls).toContainEqual(['episodes.eq', 'title_provisional', true])
    expect(episodes).toEqual([{ id: 'e1', tmdbSeriesId: 99, seasonNumber: 1, episodeNumber: 2, title: 'Épisode 2' }])
  })

  it('writes only while the episode is still provisional', async () => {
    db.answers.push({ data: [{ id: 'e1' }], error: null })
    const written = await realRefreshDeps().writeTitle('e1', 'Le Pilote', false)
    expect(written).toBe(true)
    expect(db.calls).toContainEqual(['episodes.update', { title: 'Le Pilote', title_provisional: false }])
    expect(db.calls).toContainEqual(['episodes.eq', 'id', 'e1'])
    expect(db.calls).toContainEqual(['episodes.eq', 'title_provisional', true])
  })

  it('a row no longer provisional is not counted as written', async () => {
    db.answers.push({ data: [], error: null })
    expect(await realRefreshDeps().writeTitle('e1', 'Pilot', true)).toBe(false)
  })

  it('without the column of the migration, a pass does nothing and says so once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    process.env.TMDB_API_KEY = process.env.TMDB_API_KEY || 'test-key'
    db.answers.push({ data: null, error: { code: '42703', message: 'column episodes.title_provisional does not exist' } })
    expect(await refreshEpisodeTitlesOnce()).toBeNull()
    db.answers.push({ data: null, error: { code: '42703', message: 'column episodes.title_provisional does not exist' } })
    expect(await refreshEpisodeTitlesOnce()).toBeNull()
    expect(warn.mock.calls.filter(([line]) => String(line).includes('title_provisional'))).toHaveLength(1)
  })

  it('the timer starts only where background work is on', () => {
    const before = process.env.LEON_BACKGROUND_JOBS
    delete process.env.LEON_BACKGROUND_JOBS
    expect(startEpisodeTitleRefresh()).toBe(false)
    if (before !== undefined) process.env.LEON_BACKGROUND_JOBS = before
  })

  it('an import without the column still inserts the episode', async () => {
    db.answers.push(
      { data: null, error: { code: 'PGRST204', message: "Could not find the 'title_provisional' column" } },
      { data: null, error: null }
    )
    const { error } = await insertEpisode(createSupabaseAdmin(), { title: 'Pilot', title_provisional: true })
    expect(error).toBeNull()
    const inserts = db.calls.filter(([name]) => name === 'episodes.insert')
    expect(inserts).toEqual([
      ['episodes.insert', { title: 'Pilot', title_provisional: true }],
      ['episodes.insert', { title: 'Pilot' }],
    ])
  })
})

// ─── The import's reading of TMDB ────────────────────────────────────────────

describe('the import reads the title in the right language', () => {
  const answers = new Map<string, unknown>()
  const urls: string[] = []

  beforeEach(() => {
    answers.clear()
    urls.length = 0
    process.env.TMDB_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url)
      const path = url.replace('https://api.themoviedb.org/3', '').replace(/[?&]api_key=[^&]*/, '')
      const body = answers.get(path)
      return body === undefined
        ? new Response('{}', { status: 404 })
        : new Response(JSON.stringify(body), { status: 200 })
    }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('one call when the French episode is complete and titled', async () => {
    answers.set('/tv/1/season/1/episode/1?language=fr-FR', { name: 'Le Pilote', overview: 'Résumé', still_path: '/a.jpg' })
    const fetched = await fetchEpisodeWithTitle(1, 1, 1)
    expect(fetched?.title).toEqual({ title: 'Le Pilote', provisional: false, source: 'fr' })
    expect(urls).toHaveLength(1)
  })

  it('the English title when the French one is generic, French summary kept', async () => {
    answers.set('/tv/2/season/1/episode/1?language=fr-FR', { name: 'Épisode 1', overview: 'Résumé', still_path: '/a.jpg' })
    answers.set('/tv/2/season/1/episode/1?language=en-US', { name: 'Pilot', overview: 'Summary', still_path: '/a.jpg' })
    const fetched = await fetchEpisodeWithTitle(2, 1, 1)
    expect(fetched?.title).toEqual({ title: 'Pilot', provisional: true, source: 'en' })
    expect(fetched?.data.overview).toBe('Résumé')
  })

  it('the original language when French and English are generic', async () => {
    answers.set('/tv/3/season/1/episode/2?language=fr-FR', { name: 'Épisode 2' })
    answers.set('/tv/3/season/1/episode/2?language=en-US', { name: 'Episode 2' })
    answers.set('/tv/3', { original_language: 'ko' })
    answers.set('/tv/3/season/1/episode/2?language=ko', { name: '귀환' })
    const fetched = await fetchEpisodeWithTitle(3, 1, 2)
    expect(fetched?.title).toEqual({ title: '귀환', provisional: true, source: 'original' })
  })

  it('« Épisode N » kept, provisional, when no title exists', async () => {
    answers.set('/tv/4/season/2/episode/5?language=fr-FR', { name: 'Épisode 5' })
    answers.set('/tv/4/season/2/episode/5?language=en-US', { name: 'Episode 5' })
    answers.set('/tv/4', { original_language: 'fr' })
    const fetched = await fetchEpisodeWithTitle(4, 2, 5)
    expect(fetched?.title).toEqual({ title: 'Épisode 5', provisional: true, source: 'placeholder' })
    expect(urls.some(url => url.includes('language=fr&') || url.endsWith('language=fr'))).toBe(false)
  })

  it('no call without a TMDB key', async () => {
    delete process.env.TMDB_API_KEY
    expect(await fetchEpisodeWithTitle(5, 1, 1)).toBeNull()
    expect(urls).toHaveLength(0)
  })
})
