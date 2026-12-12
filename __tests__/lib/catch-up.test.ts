/**
 * The admin catch-up, "Rechercher les fichiers oubliés" (lib/catch-up/catch-up.ts):
 * its four steps in order, one catch-up at a time, a failed step that does not
 * stop the next ones, and the figures of the end. The steps are stood in for.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { getCatchUpState, startCatchUp, type CatchUpSteps } from '@/lib/catch-up/catch-up'

function fakeSteps(overrides: Partial<CatchUpSteps> = {}) {
  const order: string[] = []
  let counts = [{ films: 520, episodes: 2000 }, { films: 522, episodes: 2005 }]
  const steps: CatchUpSteps = {
    countCatalogue: vi.fn(async () => {
      const [first, ...rest] = counts
      counts = rest.length > 0 ? rest : [first]
      return first
    }),
    importForgottenFiles: vi.fn(async () => { order.push('import'); return 3 }),
    searchMissingPosters: vi.fn(async () => { order.push('posters'); return 1 }),
    completeSeries: vi.fn(async () => { order.push('series') }),
    queueUnconverted: vi.fn(async () => { order.push('conversion'); return 4 }),
    refreshCaches: vi.fn(() => { order.push('caches') }),
    ...overrides,
  }
  return { steps, order }
}

beforeEach(() => {
  globalThis.__leonCatchUpState = undefined
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('startCatchUp', () => {
  it('runs the four steps in order, then gives the figures', async () => {
    const { steps, order } = fakeSteps()

    const result = await startCatchUp(steps)

    expect(order).toEqual(['import', 'posters', 'series', 'conversion', 'caches'])
    expect(result).toEqual({ addedFilms: 2, addedEpisodes: 5, postersFound: 1, queued: 7, failedSteps: [] })
    const state = getCatchUpState()
    expect(state.isRunning).toBe(false)
    expect(state.step).toBeNull()
    expect(state.result).toEqual(result)
    expect(state.completedAt).not.toBeNull()
  })

  it('runs one at a time: a second start while one runs starts nothing', async () => {
    let finishImport: (queued: number) => void = () => {}
    const { steps } = fakeSteps({
      importForgottenFiles: vi.fn(() => new Promise<number>((resolve) => { finishImport = resolve })),
    })

    const first = startCatchUp(steps)
    expect(first).not.toBeNull()
    await vi.waitFor(() => expect(getCatchUpState().step).toBe('import'))
    expect(getCatchUpState().isRunning).toBe(true)

    const second = fakeSteps()
    expect(startCatchUp(second.steps)).toBeNull()
    expect(second.steps.importForgottenFiles).not.toHaveBeenCalled()

    finishImport(0)
    await first
    expect(getCatchUpState().isRunning).toBe(false)
    // Finished: a new one can start
    expect(startCatchUp(second.steps)).not.toBeNull()
  })

  it('notes a failed step and still runs the next ones', async () => {
    const { steps, order } = fakeSteps({
      searchMissingPosters: vi.fn(async () => { throw new Error('TMDB down') }),
    })

    const result = await startCatchUp(steps)

    expect(order).toEqual(['import', 'series', 'conversion', 'caches'])
    expect(result).toEqual({ addedFilms: 2, addedEpisodes: 5, postersFound: 0, queued: 7, failedSteps: ['posters'] })
  })

  it('says the additions are unknown when the catalogue cannot be counted', async () => {
    const { steps } = fakeSteps({ countCatalogue: vi.fn(async () => { throw new Error('database down') }) })

    const result = await startCatchUp(steps)

    expect(result?.addedFilms).toBeNull()
    expect(result?.addedEpisodes).toBeNull()
    expect(result?.queued).toBe(7)
  })

  it('never counts a negative addition', async () => {
    let calls = 0
    const { steps } = fakeSteps({
      countCatalogue: vi.fn(async () => (calls++ === 0 ? { films: 10, episodes: 10 } : { films: 9, episodes: 10 })),
    })

    const result = await startCatchUp(steps)

    expect(result?.addedFilms).toBe(0)
  })
})
