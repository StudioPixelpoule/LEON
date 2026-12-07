'use client'

/**
 * Reads the Médiathèque list (ADMIN-4A) from GET /api/admin/library-search
 * in list mode: films or series, the titles added most recently without a
 * search, the matches of the text typed otherwise, by slices of 50.
 *
 * The text typed is sent 300 ms after the last key. An answer that arrives
 * after a newer request is dropped. The rows already shown stay on screen
 * while the next ones load, and when a request fails.
 *
 * "Sans affiche" (ADMIN-4C) keeps only the rows without a poster
 * (`poster=missing`); the route also counts them for the selected kind. A
 * row that gets its poster through a window leaves that filtered list, and
 * the count follows.
 */

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import {
  LIBRARY_PAGE_SIZE,
  MISSING_POSTER_PARAM,
  appendRows,
  effectiveQuery,
  lacksPoster,
  toLibraryRows,
  yearOf,
  type LibraryKind,
  type LibraryListAnswer,
  type LibraryRow,
} from '@/lib/admin-library'
import type { MediaItem } from '@/types/admin'
import { sessionFetch } from '@/lib/session-client'

export const LIBRARY_LIST_URL = '/api/admin/library-search'
export const SEARCH_DELAY_MS = 300

export function libraryListUrl(kind: LibraryKind, query: string, offset: number, missingOnly = false): string {
  const params = new URLSearchParams({ view: 'list', type: kind, offset: String(offset), limit: String(LIBRARY_PAGE_SIZE) })
  if (query) params.set('q', query)
  if (missingOnly) params.set('poster', MISSING_POSTER_PARAM)
  return `${LIBRARY_LIST_URL}?${params.toString()}`
}

export type LibraryListStatus = 'loading' | 'ready' | 'failed'

export interface ListState {
  rows: LibraryRow[]
  total: number
  status: LibraryListStatus
  /** Kind, search and filter the rows answer */
  kind: LibraryKind
  query: string
  missingOnly: boolean
  peopleSearched: boolean
  /** Rows of that kind without a poster in the catalogue, null when unknown */
  missingPosters: number | null
}

export interface LibraryList extends ListState {
  /** Kind chosen in the selector (the rows may still answer the previous one) */
  selectedKind: LibraryKind
  /** "Sans affiche" chosen (the rows may still answer the previous choice) */
  selectedMissingOnly: boolean
  setMissingOnly: (missingOnly: boolean) => void
  /** Text in the search field */
  typed: string
  setTyped: (typed: string) => void
  setKind: (kind: LibraryKind) => void
  loadingMore: boolean
  loadMore: () => Promise<void>
  /** Reads the first slice again (after a scan or an import) */
  reload: () => Promise<void>
  /** Takes a deleted row out of the list and of the total */
  removeRow: (id: string) => void
  /** Rows as the existing detail and poster windows update them */
  setResults: Dispatch<SetStateAction<MediaItem[]>>
}

/** Fields a window may have changed, laid over the row (its state is kept) */
function mergeRow(row: LibraryRow, item: MediaItem): LibraryRow {
  const firstAirDate = (item as { first_air_date?: string | null }).first_air_date
  return {
    ...row,
    title: item.title ?? row.title,
    poster_url: item.poster_url ?? undefined,
    tmdb_id: item.tmdb_id ?? undefined,
    year: row.type === 'series' && firstAirDate !== undefined ? yearOf(firstAirDate) : item.year ?? undefined,
    first_air_date: firstAirDate === undefined ? row.first_air_date : firstAirDate ?? undefined,
  }
}

/**
 * Rows after a window changed some of them: in the "Sans affiche" list, a
 * row that now has its poster leaves; the count of rows without a poster
 * follows the rows whose state changed.
 */
export function applyRowChanges(state: ListState, items: Map<string, MediaItem>): ListState {
  let missingDelta = 0
  let left = 0
  const rows: LibraryRow[] = []
  for (const row of state.rows) {
    const item = items.get(row.id)
    const next = item ? mergeRow(row, item) : row
    const before = lacksPoster(row)
    const after = lacksPoster(next)
    if (before && !after) missingDelta -= 1
    if (!before && after) missingDelta += 1
    if (state.missingOnly && !after) {
      left += 1
      continue
    }
    rows.push(next)
  }
  return {
    ...state,
    rows,
    total: Math.max(0, state.total - left),
    missingPosters: state.missingPosters === null ? null : Math.max(0, state.missingPosters + missingDelta),
  }
}

export function useLibraryList(): LibraryList {
  const [kind, setKindState] = useState<LibraryKind>('movie')
  const [missingOnly, setMissingOnlyState] = useState(false)
  const [typed, setTyped] = useState('')
  const [query, setQuery] = useState('')
  const [state, setState] = useState<ListState>({
    rows: [], total: 0, status: 'loading', kind: 'movie', query: '', missingOnly: false, peopleSearched: true, missingPosters: null,
  })
  const [loadingMore, setLoadingMore] = useState(false)
  const latestRequest = useRef(0)
  const shown = useRef(0)
  shown.current = state.rows.length

  // The search follows the typing with a short delay; emptying the field is immediate
  useEffect(() => {
    const next = effectiveQuery(typed)
    if (next === query) return
    if (next === '') {
      setQuery('')
      return
    }
    const timer = setTimeout(() => setQuery(next), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [typed, query])

  const load = useCallback(async (offset: number) => {
    const request = ++latestRequest.current
    if (offset === 0) setState((previous) => ({ ...previous, status: 'loading' }))
    try {
      const response = await sessionFetch(libraryListUrl(kind, query, offset, missingOnly), { cache: 'no-store', credentials: 'include' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const answer = (await response.json()) as LibraryListAnswer
      if (request !== latestRequest.current) return
      const slice = toLibraryRows(answer, kind)
      setState((previous) => ({
        rows: offset === 0 ? slice : appendRows(previous.rows, slice),
        total: answer.total ?? slice.length,
        status: 'ready',
        kind,
        query,
        missingOnly,
        peopleSearched: answer.peopleSearched !== false,
        missingPosters: typeof answer.missingPosters === 'number' ? answer.missingPosters : null,
      }))
    } catch (error) {
      if (request !== latestRequest.current) return
      console.warn('[ADMIN] Library list unavailable:', error)
      setState((previous) => ({ ...previous, status: 'failed' }))
    }
  }, [kind, query, missingOnly])

  useEffect(() => {
    void load(0)
  }, [load])

  const loadMore = useCallback(async () => {
    setLoadingMore(true)
    try {
      await load(shown.current)
    } finally {
      setLoadingMore(false)
    }
  }, [load])

  const reload = useCallback(() => load(0), [load])

  const setKind = useCallback((next: LibraryKind) => setKindState(next), [])
  const setMissingOnly = useCallback((next: boolean) => setMissingOnlyState(next), [])

  const removeRow = useCallback((id: string) => {
    setState((previous) => {
      const rows = previous.rows.filter((row) => row.id !== id)
      const removed = previous.rows.filter((row) => row.id === id)
      const removedWithoutPoster = removed.filter((row) => lacksPoster(row)).length
      return {
        ...previous,
        rows,
        total: Math.max(0, previous.total - removed.length),
        missingPosters: previous.missingPosters === null ? null : Math.max(0, previous.missingPosters - removedWithoutPoster),
      }
    })
  }, [])

  const setResults = useCallback<Dispatch<SetStateAction<MediaItem[]>>>((action) => {
    setState((previous) => {
      const next = typeof action === 'function' ? action(previous.rows) : action
      return applyRowChanges(previous, new Map(next.map((item) => [item.id, item])))
    })
  }, [])

  return {
    ...state,
    selectedKind: kind,
    selectedMissingOnly: missingOnly,
    setMissingOnly,
    typed,
    setTyped,
    setKind,
    loadingMore,
    loadMore,
    reload,
    removeRow,
    setResults,
  }
}
