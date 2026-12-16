// @vitest-environment jsdom
/**
 * The pages' error messages are reported (ALERTES-2): a sheet the address
 * names but LEON no longer has, a page that fails (app/error.tsx,
 * app/global-error.tsx), and the catalogues whose load fails — which now say
 * so with « Réessayer » instead of showing an empty catalogue.
 *
 * Each message shown sends exactly one report; the same message again in a
 * row, an expired session and a real empty catalogue send none.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, renderHook, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { INCIDENTS_URL, resetIncidentReports } from '@/lib/incidents/report'
import { useLinkedSheet } from '@/lib/hooks/useLinkedSheet'
import ErrorPage from '@/app/error'
import GlobalError from '@/app/global-error'
import FilmsPage from '@/app/films/page'
import SeriesPage from '@/app/series/page'
import MaListePage from '@/app/ma-liste/page'

const FILM_ID = '11111111-1111-4111-8111-111111111111'
const SERIES_ID = '33333333-3333-4333-8333-333333333333'

// --- Dependencies ------------------------------------------------------------

interface FakeResponse {
  ok: boolean
  status: number
  json: () => Promise<unknown>
}

function answer(status: number, body: unknown = {}): FakeResponse {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

const routes = vi.hoisted(() => new Map<string, () => unknown>())

vi.mock('@/lib/session-client', () => ({
  sessionFetch: vi.fn(async (url: string) => {
    for (const [prefix, respond] of routes) {
      if (url.startsWith(prefix)) return respond()
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }),
  renewSession: vi.fn(async () => 'signed-out'),
  leaveToLogin: vi.fn(() => true),
}))

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }))
vi.mock('@/components/Header/Header', () => ({ default: () => null }))

// --- Reports -----------------------------------------------------------------

let fetchMock: ReturnType<typeof vi.fn>

function reports(): Array<Record<string, string>> {
  return fetchMock.mock.calls
    .filter(([url]) => url === INCIDENTS_URL)
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)))
}

beforeEach(() => {
  routes.clear()
  resetIncidentReports()
  fetchMock = vi.fn(async () => ({ ok: true, status: 204 }))
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// --- Sheet -------------------------------------------------------------------

describe('a sheet the address names but LEON no longer has → sheet', () => {
  it('a film: reported with the film as title', () => {
    window.history.replaceState(null, '', `/films?fiche=${FILM_ID}`)
    const { result, rerender } = renderHook((props: { ready: boolean }) => useLinkedSheet({
      sheetKind: 'film', ready: props.ready, items: [] as Array<{ id: string }>, idOf: item => item.id, open: () => undefined,
    }), { initialProps: { ready: false } })
    rerender({ ready: true })

    expect(result.current.unavailable).toBe(true)
    expect(reports()).toEqual([{ kind: 'sheet', mediaId: FILM_ID, detail: `/films?fiche=${FILM_ID} : film absent du catalogue` }])
  })

  it('a series: reported, the series named in the detail', () => {
    window.history.replaceState(null, '', `/series?fiche=${SERIES_ID}`)
    const { rerender } = renderHook((props: { ready: boolean }) => useLinkedSheet({
      sheetKind: 'series', ready: props.ready, items: [] as Array<{ id: string }>, idOf: item => item.id, open: () => undefined,
    }), { initialProps: { ready: false } })
    rerender({ ready: true })

    expect(reports()).toEqual([{ kind: 'sheet', detail: `/series?fiche=${SERIES_ID} : série absente du catalogue` }])
  })

  it('a title that is there opens, and nothing is reported', () => {
    window.history.replaceState(null, '', `/films?fiche=${FILM_ID}`)
    const open = vi.fn()
    const { rerender } = renderHook((props: { ready: boolean }) => useLinkedSheet({
      sheetKind: 'film', ready: props.ready, items: [{ id: FILM_ID }], idOf: item => item.id, open,
    }), { initialProps: { ready: false } })
    rerender({ ready: true })

    expect(open).toHaveBeenCalled()
    expect(reports()).toEqual([])
  })
})

// --- Error pages -------------------------------------------------------------

describe('a page that fails → page', () => {
  it('app/error.tsx: reported once, with the film of the address, even after « Réessayer »', () => {
    window.history.replaceState(null, '', `/films?fiche=${FILM_ID}`)
    const error = Object.assign(new TypeError('x is undefined'), { digest: 'abc123' })
    const { unmount } = render(<ErrorPage error={error} reset={() => undefined} />)
    expect(screen.getByText('Cette page n’a pas pu s’afficher. L’erreur a été signalée.')).toBeTruthy()

    // « Réessayer » fails the same way: the page is mounted again
    unmount()
    render(<ErrorPage error={Object.assign(new TypeError('x is undefined'), { digest: 'abc123' })} reset={() => undefined} />)

    expect(reports()).toEqual([{
      kind: 'page',
      mediaId: FILM_ID,
      detail: '/films : TypeError: x is undefined (digest abc123)',
    }])
  })

  it('app/global-error.tsx: reported once', () => {
    window.history.replaceState(null, '', '/ma-liste')
    // The page is the whole document: render it in a container of its own
    const holder = document.createElement('div')
    render(<GlobalError error={new Error('layout failed')} reset={() => undefined} />, { container: holder })

    expect(holder.textContent).toContain('LEON n’a pas pu s’afficher. L’erreur a été signalée.')
    expect(reports()).toEqual([{ kind: 'page', detail: '/ma-liste : Error: layout failed' }])
  })
})

// --- Catalogues --------------------------------------------------------------

describe('Films: a failed load is no empty catalogue', () => {
  it('says so with « Réessayer », reports once, then shows the films once they load', async () => {
    let loads = 0
    routes.set('/api/media/grouped', () => { loads += 1; return answer(500, { success: false }) })
    render(<FilmsPage />)

    expect((await screen.findByRole('alert')).textContent).toContain('Les films n’ont pas pu être chargés.')
    expect(screen.queryByText('Aucun film trouvé')).toBeNull()

    // Fails again the same way: the message comes back, no second report
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    await waitFor(() => expect(loads).toBe(2))
    expect(await screen.findByRole('alert')).toBeTruthy()

    expect(reports()).toEqual([{ kind: 'page', detail: 'Films : /api/media/grouped?type=movie : réponse 500' }])

    // Back: a real empty catalogue says so, without a report
    routes.set('/api/media/grouped', () => answer(200, { success: true, media: [] }))
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByText('Aucun film trouvé')).toBeTruthy()
    expect(reports()).toHaveLength(1)
  })

  it('a real empty catalogue: « Aucun film trouvé », nothing reported', async () => {
    routes.set('/api/media/grouped', () => answer(200, { success: true, media: [] }))
    render(<FilmsPage />)

    expect(await screen.findByText('Aucun film trouvé')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(reports()).toEqual([])
  })

  it('an expired session: not reported', async () => {
    routes.set('/api/media/grouped', () => answer(401, { error: 'Non authentifié' }))
    render(<FilmsPage />)

    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(reports()).toEqual([])
  })
})

describe('Séries: a failed load is no empty catalogue', () => {
  it('says so with « Réessayer », and reports once', async () => {
    routes.set('/api/series/list', () => { throw new TypeError('Failed to fetch') })
    render(<SeriesPage />)

    expect((await screen.findByRole('alert')).textContent).toContain('Les séries n’ont pas pu être chargées.')
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
    expect(screen.queryByText('Aucune série disponible')).toBeNull()
    expect(reports()).toEqual([{ kind: 'page', detail: 'Séries : /api/series/list : Failed to fetch' }])
  })

  it('a real empty catalogue: « Aucune série disponible », nothing reported', async () => {
    routes.set('/api/series/list', () => answer(200, { success: true, series: [] }))
    render(<SeriesPage />)

    expect(await screen.findByText('Aucune série disponible')).toBeTruthy()
    expect(reports()).toEqual([])
  })
})

describe('Ma liste: a failed load is no empty list', () => {
  it('Favoris that fail: the message with « Réessayer », reported once', async () => {
    routes.set('/api/favorites', () => answer(503))
    routes.set('/api/media/in-progress', () => answer(200, { success: true, media: [] }))
    render(<MaListePage />)

    expect((await screen.findByRole('alert')).textContent).toContain('Vos favoris n’ont pas pu être chargés.')
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
    expect(reports()).toEqual([{ kind: 'page', detail: 'Ma liste, Favoris : /api/favorites?type=all : réponse 503' }])
  })

  it('En cours that fails: its own message, reported', async () => {
    routes.set('/api/favorites', () => answer(200, { favorites: [] }))
    routes.set('/api/media/in-progress', () => answer(500))
    render(<MaListePage />)

    fireEvent.click(await screen.findByRole('button', { name: 'En cours' }))

    expect((await screen.findByRole('alert')).textContent).toContain('Les films en cours n’ont pas pu être chargés.')
    expect(reports()).toEqual([{ kind: 'page', detail: 'Ma liste, En cours : /api/media/in-progress : réponse 500' }])
  })

  it('an empty list: its usual message, nothing reported', async () => {
    routes.set('/api/favorites', () => answer(200, { favorites: [] }))
    routes.set('/api/media/in-progress', () => answer(200, { success: true, media: [] }))
    render(<MaListePage />)

    expect(await screen.findByText(/Aucun film ni aucune série dans votre liste/)).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(reports()).toEqual([])
  })
})
