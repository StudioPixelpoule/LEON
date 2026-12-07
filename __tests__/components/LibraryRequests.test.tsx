// @vitest-environment jsdom
/**
 * "Demandes" section of the Médiathèque list (ADMIN-4B): the pending
 * requests and their place in the screen, "Marquer comme ajouté" and its
 * undo, "Refuser" confirmed inside the page, "Remettre en attente" from the
 * processed requests, the empty section. Every route is answered by a stubbed
 * fetch: no request is ever changed for real.
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, render, screen, cleanup, within, fireEvent, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { ToastContext } from '@/components/admin/Toast/Toast'
import { LibraryScreen } from '@/components/admin/views/LibraryScreen'
import { UNDO_DELAY_MS, type MediaRequestAnswer } from '@/lib/admin-requests'

const CATALOG = { films: 522, series: 42, episodes: 2181, pendingConversion: 3 }
const YEAR = new Date().getFullYear()

function request(id: string, title: string, extra: Partial<MediaRequestAnswer> = {}): MediaRequestAnswer {
  return {
    id, user_id: `u-${id}`, user_name: 'Marie', user_is_test: false, tmdb_id: 1, media_type: 'movie',
    title, year: null, status: 'pending',
    created_at: `${YEAR}-12-04T12:00:00Z`, updated_at: `${YEAR}-12-04T12:00:00Z`, ...extra,
  }
}

const DUNE = request('r1', 'Dune', { year: 2021, created_at: `${YEAR}-12-05T12:00:00Z` })
const HEAT = request('r2', 'Heat', { user_name: 'Lionel', created_at: `${YEAR}-12-01T12:00:00Z` })
const TEST_ACCOUNT = request('r3', 'Film de test', { user_name: 'e2e-user', user_is_test: true })
const ADDED = request('r4', 'Zootopie 2', { status: 'added', updated_at: `${YEAR}-12-03T12:00:00Z` })
const REFUSED = request('r5', 'Le Parrain', { status: 'rejected', updated_at: `${YEAR}-12-02T12:00:00Z`, user_name: 'Inconnu' })

interface Call {
  url: URL
  method: string
  body: Record<string, unknown> | null
}

/** Stubs fetch; PATCH answers success unless `refuse` says otherwise; everything is recorded */
function stubRoutes(requests: MediaRequestAnswer[], options: { refuse?: boolean } = {}) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: new URL(String(input), 'http://localhost'),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    }
    calls.push(call)
    const { pathname } = call.url
    if (call.method === 'GET' && pathname === '/api/admin/library-search') {
      return Response.json({ success: true, results: { movies: [], series: [] }, total: 0, peopleSearched: true })
    }
    if (call.method === 'GET' && pathname === '/api/media-requests') {
      return Response.json({ success: true, requests })
    }
    if (call.method === 'PATCH' && pathname.startsWith('/api/media-requests/')) {
      if (options.refuse) return Response.json({ error: 'Erreur base de données' }, { status: 500 })
      return Response.json({ success: true, data: { updated_at: new Date().toISOString() } })
    }
    return Response.json({ error: 'not stubbed' }, { status: 404 })
  }))
  return {
    patches: () => calls.filter((call) => call.method === 'PATCH'),
    deletes: () => calls.filter((call) => call.method === 'DELETE'),
  }
}

function renderScreen() {
  const addToast = vi.fn(() => 'toast')
  const onRequestsChange = vi.fn()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ToastContext.Provider value={{ addToast }}>{children}</ToastContext.Provider>
  )
  render(<LibraryScreen catalog={CATALOG} onRequestsChange={onRequestsChange} />, { wrapper })
  return { addToast, onRequestsChange }
}

function section() {
  return screen.getByRole('region', { name: 'Demandes' })
}

async function pendingList() {
  return within(section()).findByRole('list', { name: 'Demandes en attente' })
}

function lineOf(list: HTMLElement, title: RegExp) {
  return within(list).getByText(title).closest('li') as HTMLElement
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('list', () => {
  it('shows the pending requests between the title-sentence and the list, test accounts left out', async () => {
    stubRoutes([HEAT, TEST_ACCOUNT, DUNE, ADDED])
    renderScreen()

    const list = await pendingList()
    expect(within(section()).getByRole('heading', { name: 'Demandes' })).toBeTruthy()
    expect(within(section()).getByText('2 demandes en attente')).toBeTruthy()

    // The most recent first; one line each: title, by whom, when, actions
    const lines = within(list).getAllByRole('listitem')
    expect(lines.map((line) => line.querySelector('p')?.textContent)).toEqual([
      '« Dune » (2021), par Marie, le 5 décembre',
      '« Heat », par Lionel, le 1 décembre',
    ])
    expect(within(lines[0]).getAllByRole('button').map((button) => button.textContent)).toEqual(['Marquer comme ajouté', 'Refuser'])
    expect(screen.queryByText(/Film de test/)).toBeNull()

    // Between the head of the screen and the Films / Séries selector
    const headline = screen.getByText('Médiathèque.')
    const selector = screen.getByRole('group', { name: 'Films ou séries' })
    expect(headline.compareDocumentPosition(section()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(section().compareDocumentPosition(selector) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(section().id).toBe('demandes')
  })

  it('takes a single grey line when nothing is pending', async () => {
    const routes = stubRoutes([ADDED, TEST_ACCOUNT])
    renderScreen()

    expect(await within(section()).findByText('Aucune demande en attente')).toBeTruthy()
    expect(within(section()).queryByRole('list')).toBeNull()
    expect(within(section()).getByRole('button', { name: 'Voir les demandes traitées' })).toBeTruthy()
    expect(routes.patches()).toHaveLength(0)
  })

  it('says so when the requests cannot be read, instead of showing none', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Erreur serveur' }, { status: 500 })))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderScreen()

    expect(await within(section()).findByText('Demandes indisponibles pour le moment')).toBeTruthy()
    expect(within(section()).queryByText('Aucune demande en attente')).toBeNull()
  })
})

describe('Marquer comme ajouté', () => {
  it('sends status added without confirmation, updates the figures, and can be undone', async () => {
    const routes = stubRoutes([DUNE, HEAT])
    const { onRequestsChange } = renderScreen()
    const list = await pendingList()

    fireEvent.click(within(lineOf(list, /Dune/)).getByRole('button', { name: 'Marquer comme ajouté' }))

    await within(section()).findByText('« Dune » (2021) est marqué comme ajouté.')
    expect(routes.patches().map((call) => [call.url.pathname, call.body])).toEqual([['/api/media-requests/r1', { status: 'added' }]])
    expect(within(section()).getByText('1 demande en attente')).toBeTruthy()
    expect(within(list).queryByText(/Dune/)).toBeNull()
    expect(onRequestsChange).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(within(section()).getByRole('heading', { name: 'Demandes' }))

    fireEvent.click(within(section()).getByRole('button', { name: 'Annuler' }))

    await within(section()).findByText('« Dune » (2021) est remis en attente.')
    expect(routes.patches().map((call) => call.body)).toEqual([{ status: 'added' }, { status: 'pending' }])
    expect(within(section()).getByText('2 demandes en attente')).toBeTruthy()
    expect(within(await pendingList()).getByText(/Dune/)).toBeTruthy()
    expect(onRequestsChange).toHaveBeenCalledTimes(2)
    expect(routes.deletes()).toHaveLength(0)
  })

  it('offers the undo only for a few seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    stubRoutes([DUNE])
    renderScreen()
    const list = await pendingList()

    fireEvent.click(within(lineOf(list, /Dune/)).getByRole('button', { name: 'Marquer comme ajouté' }))
    await within(section()).findByRole('button', { name: 'Annuler' })

    await act(() => vi.advanceTimersByTimeAsync(UNDO_DELAY_MS + 50))
    await waitFor(() => expect(within(section()).queryByRole('button', { name: 'Annuler' })).toBeNull())
    expect(within(section()).getByText('Aucune demande en attente')).toBeTruthy()
  })

  it('keeps the line and warns when the route refuses', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    stubRoutes([DUNE], { refuse: true })
    const { addToast, onRequestsChange } = renderScreen()
    const list = await pendingList()

    fireEvent.click(within(lineOf(list, /Dune/)).getByRole('button', { name: 'Marquer comme ajouté' }))

    await waitFor(() => expect(addToast).toHaveBeenCalledWith('error', 'Action impossible', expect.any(String)))
    expect(within(list).getByText(/Dune/)).toBeTruthy()
    expect(within(section()).getByText('1 demande en attente')).toBeTruthy()
    expect(onRequestsChange).not.toHaveBeenCalled()
  })
})

describe('Refuser', () => {
  it('asks inside the page, and sends nothing when cancelled', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const routes = stubRoutes([DUNE, HEAT])
    renderScreen()
    const list = await pendingList()

    const refuse = within(lineOf(list, /Heat/)).getByRole('button', { name: 'Refuser' })
    fireEvent.click(refuse)

    const group = within(section()).getByRole('group', { name: 'Confirmer le refus de « Heat »' })
    expect(within(group).getByText('Refuser la demande « Heat » de Lionel ?')).toBeTruthy()
    expect(within(group).getByText(/La personne n’est pas prévenue/)).toBeTruthy()
    expect(document.activeElement).toBe(within(group).getByRole('button', { name: 'Annuler' }))

    fireEvent.click(within(group).getByRole('button', { name: 'Annuler' }))

    expect(within(section()).queryByRole('group')).toBeNull()
    expect(document.activeElement).toBe(refuse)
    expect(routes.patches()).toHaveLength(0)
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('sends status rejected once confirmed', async () => {
    const routes = stubRoutes([DUNE, HEAT])
    const { onRequestsChange } = renderScreen()
    const list = await pendingList()

    fireEvent.click(within(lineOf(list, /Heat/)).getByRole('button', { name: 'Refuser' }))
    fireEvent.click(within(section()).getByRole('button', { name: 'Refuser la demande' }))

    await within(section()).findByText('La demande « Heat » est refusée.')
    expect(routes.patches().map((call) => [call.url.pathname, call.body])).toEqual([['/api/media-requests/r2', { status: 'rejected' }]])
    expect(within(section()).getByText('1 demande en attente')).toBeTruthy()
    expect(within(section()).queryByRole('button', { name: 'Annuler' })).toBeNull()
    expect(onRequestsChange).toHaveBeenCalledTimes(1)
    expect(routes.deletes()).toHaveLength(0)
  })
})

describe('demandes traitées', () => {
  it('unfolds the processed requests in grey, with their status and date', async () => {
    stubRoutes([DUNE, REFUSED, ADDED, TEST_ACCOUNT])
    renderScreen()
    await pendingList()

    const toggle = within(section()).getByRole('button', { name: 'Voir les demandes traitées' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.textContent).toBe('Masquer les demandes traitées')

    const processed = within(section()).getByRole('list', { name: 'Demandes traitées' })
    const lines = within(processed).getAllByRole('listitem')
    expect(lines.map((line) => line.querySelector('p')?.textContent)).toEqual([
      '« Zootopie 2 », par Marie · Ajouté le 3 décembre',
      '« Le Parrain », par une personne inconnue · Refusé le 2 décembre',
    ])
    expect(within(lines[0]).getAllByRole('button').map((button) => button.textContent)).toEqual(['Remettre en attente'])
  })

  it('« Remettre en attente » sends status pending and moves the request back up', async () => {
    const routes = stubRoutes([REFUSED])
    const { onRequestsChange } = renderScreen()
    await within(section()).findByText('Aucune demande en attente')

    fireEvent.click(within(section()).getByRole('button', { name: 'Voir les demandes traitées' }))
    const processed = within(section()).getByRole('list', { name: 'Demandes traitées' })
    fireEvent.click(within(processed).getByRole('button', { name: 'Remettre en attente' }))

    await within(section()).findByText('« Le Parrain » est remis en attente.')
    expect(routes.patches().map((call) => [call.url.pathname, call.body])).toEqual([['/api/media-requests/r5', { status: 'pending' }]])
    expect(within(section()).getByText('1 demande en attente')).toBeTruthy()
    expect(within(await pendingList()).getByText(/Le Parrain/)).toBeTruthy()
    expect(within(section()).getByText('Aucune demande traitée.')).toBeTruthy()
    expect(onRequestsChange).toHaveBeenCalledTimes(1)
  })
})
