'use client'

/**
 * Reads the Médiathèque list (ADMIN-4A) from GET /api/admin/library-search
 * in list mode: films or series, the titles added most recently without a
 * search, the matches of the text typed otherwise, by slices of 50.
 *
 * The text typed is sent 300 ms after the last key. An answer that arrives
 * after a newer request is dropped. The rows already shown stay on screen
 * while the next ones load, and when a request fails.
 */

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import {
  LIBRARY_PAGE_SIZE,
  appendRows,
  effectiveQuery,
  toLibraryRows,
  yearOf,
  type LibraryKind,
  type LibraryListAnswer,
  type LibraryRow,
} from '@/lib/admin-library'
import type { MediaItem } from './useLibrarySearch'

export const LIBRARY_LIST_URL = '/api/admin/library-search'
export const SEARCH_DELAY_MS = 300

export function libraryListUrl(kind: LibraryKind, query: string, offset: number): string {
  const params = new URLSearchParams({ view: 'list', type: kind, offset: String(offset), limit: String(LIBRARY_PAGE_SIZE) })
  if (query) params.set('q', query)
  return `${LIBRARY_LIST_URL}?${params.toString()}`
}

export type LibraryListStatus = 'loading' | 'ready' | 'failed'

interface ListState {
  rows: LibraryRow[]
  total: number
  status: LibraryListStatus
  /** Kind and search the rows answer */
  kind: LibraryKind
  query: string
  peopleSearched: boolean
}

export interface LibraryList extends ListState {
  /** Kind chosen in the selector (the rows may still answer the previous one) */
  selectedKind: LibraryKind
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

export function useLibraryList(): LibraryList {
  const [kind, setKindState] = useState<LibraryKind>('movie')
  const [typed, setTyped] = useState('')
  const [query, setQuery] = useState('')
  const [state, setState] = useState<ListState>({
    rows: [], total: 0, status: 'loading', kind: 'movie', query: '', peopleSearched: true,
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
      const response = await fetch(libraryListUrl(kind, query, offset), { cache: 'no-store', credentials: 'include' })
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
        peopleSearched: answer.peopleSearched !== false,
      }))
    } catch (error) {
      if (request !== latestRequest.current) return
      console.warn('[ADMIN] Library list unavailable:', error)
      setState((previous) => ({ ...previous, status: 'failed' }))
    }
  }, [kind, query])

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

  const removeRow = useCallback((id: string) => {
    setState((previous) => {
      const rows = previous.rows.filter((row) => row.id !== id)
      const removed = previous.rows.length - rows.length
      return { ...previous, rows, total: Math.max(0, previous.total - removed) }
    })
  }, [])

  const setResults = useCallback<Dispatch<SetStateAction<MediaItem[]>>>((action) => {
    setState((previous) => {
      const next = typeof action === 'function' ? action(previous.rows) : action
      const items = new Map(next.map((item) => [item.id, item]))
      return {
        ...previous,
        rows: previous.rows.map((row) => {
          const item = items.get(row.id)
          return item ? mergeRow(row, item) : row
        }),
      }
    })
  }, [])

  return { ...state, selectedKind: kind, typed, setTyped, setKind, loadingMore, loadMore, reload, removeRow, setResults }
}
