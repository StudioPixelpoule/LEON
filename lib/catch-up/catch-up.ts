/**
 * The admin catch-up: "Rechercher les fichiers oubliés" in the Médiathèque.
 *
 * In this order, it
 * 1. adds to the catalogue the files on disk that it lacks, by the path of the
 *    automatic import (TMDB record, conversion queue);
 * 2. searches TMDB again for the films without a poster;
 * 3. completes the series, as the series scan does;
 * 4. queues the files of the catalogue not converted yet, except the failures.
 *
 * It never removes anything: no record, series, episode nor file. It runs in
 * the background, one at a time: the state is a process-wide singleton, and
 * the "already running" check and the start happen in one synchronous step.
 * A step that fails is noted and the next ones still run.
 */

export type CatchUpStep = 'import' | 'posters' | 'series' | 'conversion'

/** How many films and episodes the catalogue holds */
export interface CatalogueCount {
  films: number
  episodes: number
}

/** The work of each step, real in lib/catch-up/steps.ts, stood in for by the tests */
export interface CatchUpSteps {
  countCatalogue(): Promise<CatalogueCount>
  /** Step 1. Returns how many files went to the conversion queue */
  importForgottenFiles(): Promise<number>
  /** Step 2. Returns how many films got a poster */
  searchMissingPosters(): Promise<number>
  /** Step 3 */
  completeSeries(): Promise<void>
  /** Step 4. Returns how many files were queued */
  queueUnconverted(): Promise<number>
  /** The catalogue changed: the cached answers are dropped */
  refreshCaches(): void
}

/** The figures shown at the end */
export interface CatchUpResult {
  /** null when the catalogue could not be counted */
  addedFilms: number | null
  addedEpisodes: number | null
  postersFound: number
  queued: number
  /** The steps that failed, in order */
  failedSteps: CatchUpStep[]
}

export interface CatchUpState {
  isRunning: boolean
  /** The step running, null when idle */
  step: CatchUpStep | null
  startedAt: string | null
  completedAt: string | null
  /** The figures of the last catch-up finished, null before the first one */
  result: CatchUpResult | null
}

declare global {
  // eslint-disable-next-line no-var
  var __leonCatchUpState: CatchUpState | undefined
}

function stateRef(): CatchUpState {
  if (!globalThis.__leonCatchUpState) {
    globalThis.__leonCatchUpState = { isRunning: false, step: null, startedAt: null, completedAt: null, result: null }
  }
  return globalThis.__leonCatchUpState
}

/** A copy of the state, for the route's answers */
export function getCatchUpState(): CatchUpState {
  const state = stateRef()
  return { ...state, result: state.result ? { ...state.result, failedSteps: [...state.result.failedSteps] } : null }
}

async function countOrNull(steps: CatchUpSteps): Promise<CatalogueCount | null> {
  try {
    return await steps.countCatalogue()
  } catch (error) {
    console.warn('[CATCH-UP] Catalogue not counted:', error instanceof Error ? error.message : error)
    return null
  }
}

function added(before: CatalogueCount | null, after: CatalogueCount | null, kind: keyof CatalogueCount): number | null {
  if (!before || !after) return null
  return Math.max(0, after[kind] - before[kind])
}

async function run(steps: CatchUpSteps): Promise<CatchUpResult> {
  const state = stateRef()
  const failedSteps: CatchUpStep[] = []

  async function step<T>(name: CatchUpStep, work: () => Promise<T>, fallback: T): Promise<T> {
    state.step = name
    try {
      return await work()
    } catch (error) {
      failedSteps.push(name)
      console.error(`[CATCH-UP] Step "${name}" failed:`, error instanceof Error ? error.message : error)
      return fallback
    }
  }

  const before = await countOrNull(steps)
  const queuedOnImport = await step('import', () => steps.importForgottenFiles(), 0)
  const postersFound = await step('posters', () => steps.searchMissingPosters(), 0)
  await step('series', () => steps.completeSeries(), undefined)
  const queued = await step('conversion', () => steps.queueUnconverted(), 0)
  const after = await countOrNull(steps)
  steps.refreshCaches()

  return {
    addedFilms: added(before, after, 'films'),
    addedEpisodes: added(before, after, 'episodes'),
    postersFound,
    queued: queuedOnImport + queued,
    failedSteps,
  }
}

/**
 * Start a catch-up unless one is running. Returns its promise (it never
 * rejects), or null when one was already running.
 */
export function startCatchUp(steps: CatchUpSteps): Promise<CatchUpResult> | null {
  const state = stateRef()
  if (state.isRunning) return null

  state.isRunning = true
  state.step = null
  state.startedAt = new Date().toISOString()
  state.completedAt = null
  console.log('[CATCH-UP] Started')

  return run(steps)
    .catch((error): CatchUpResult => {
      console.error('[CATCH-UP] Failed:', error instanceof Error ? error.message : error)
      return { addedFilms: null, addedEpisodes: null, postersFound: 0, queued: 0, failedSteps: ['import', 'posters', 'series', 'conversion'] }
    })
    .then((result) => {
      state.result = result
      state.isRunning = false
      state.step = null
      state.completedAt = new Date().toISOString()
      console.log(
        `[CATCH-UP] Done: ${result.addedFilms ?? '?'} film(s) and ${result.addedEpisodes ?? '?'} episode(s) added, ` +
        `${result.postersFound} poster(s) found, ${result.queued} file(s) queued` +
        (result.failedSteps.length > 0 ? `, failed: ${result.failedSteps.join(', ')}` : '')
      )
      return result
    })
}
