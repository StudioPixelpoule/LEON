// @vitest-environment jsdom
/**
 * "Générique" section of a series' detail window (ADMIN-4C): reads the
 * settings and the seasons, sets a duration (POST, same body as the former
 * Génériques sub-tab), refuses a text that is not a duration, removes a
 * duration after a confirmation inside the window (DELETE). Every route is
 * answered by a stubbed fetch: nothing is ever written.
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, within, fireEvent, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { ToastContext } from '@/components/admin/Toast/Toast'
import { SeriesCredits } from '@/components/admin/components/SeriesCredits'
import type { CreditsSetting } from '@/lib/admin-credits'

interface Call {
  url: URL
  method: string
  body: Record<string, unknown> | null
}

type Handler = (call: Call) => { status?: number; json: unknown }

function setting(season: number | null, seconds: number): CreditsSetting {
  return { id: `c-${season}`, show_name: 'Dark', season_number: season, credits_duration: seconds, timing_source: 'manual' }
}

function stubRoutes(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = []
  const routes: Record<string, Handler> = {
    'GET /api/admin/credits-settings': () => ({ json: { success: true, settings: [setting(null, 90), setting(2, 120)] } }),
    'GET /api/series/s1': () => ({ json: { success: true, serie: { seasons: [{ season: 1 }, { season: 2 }], pendingSeasons: [{ season: 3 }] } } }),
    'POST /api/admin/credits-settings': (call) => ({ json: { success: true, setting: { ...call.body, id: 'new' } } }),
    'DELETE /api/admin/credits-settings': () => ({ json: { success: true } }),
    ...overrides,
  }
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: new URL(String(input), 'http://localhost'),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    }
    calls.push(call)
    const handler = routes[`${call.method} ${call.url.pathname}`]
    if (!handler) return Response.json({ error: 'not stubbed' }, { status: 404 })
    const { status = 200, json } = handler(call)
    return Response.json(json, { status })
  }))
  return {
    calls,
    writes: () => calls.filter((call) => call.method !== 'GET'),
  }
}

function renderCredits() {
  const addToast = vi.fn(() => 'toast')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ToastContext.Provider value={{ addToast }}>{children}</ToastContext.Provider>
  )
  render(<SeriesCredits seriesId="s1" showName="Dark" />, { wrapper })
  return { addToast }
}

function section() {
  return screen.getByRole('region', { name: 'Générique' })
}

function line(label: string) {
  const found = within(section()).getAllByRole('listitem').find((item) => item.textContent?.startsWith(label))
  if (!found) throw new Error(`No line ${label}`)
  return found
}

async function linesText() {
  const items = await within(section()).findAllByRole('listitem')
  return items.map((item) => item.textContent)
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('reading', () => {
  it('shows the duration of the series, then of each season, ready or awaiting its conversion', async () => {
    const routes = stubRoutes()
    renderCredits()

    expect(within(section()).getByText('Lecture du générique…')).toBeTruthy()
    expect(await linesText()).toEqual([
      'Toute la série1:30ModifierRetirer',
      'Saison 11:30, comme la sérieRégler',
      'Saison 22:00ModifierRetirer',
      'Saison 31:30, comme la sérieRégler',
    ])
    expect(within(section()).getByText(/quand il reste ce temps dans un épisode, LEON propose le suivant/)).toBeTruthy()

    const read = routes.calls.find((call) => call.url.pathname === '/api/admin/credits-settings')
    expect(Object.fromEntries(read!.url.searchParams)).toEqual({ show_name: 'Dark' })
    expect(routes.writes()).toHaveLength(0)
  })

  it('says the duration is the default one when nothing is set', async () => {
    stubRoutes({ 'GET /api/admin/credits-settings': () => ({ json: { success: true, settings: [] } }) })
    renderCredits()
    expect(await linesText()).toEqual([
      'Toute la série0:45, par défautRégler',
      'Saison 10:45, par défautRégler',
      'Saison 20:45, par défautRégler',
      'Saison 30:45, par défautRégler',
    ])
  })

  it('takes the seasons of a series still being converted (503 of the series route)', async () => {
    stubRoutes({
      'GET /api/admin/credits-settings': () => ({ json: { success: true, settings: [] } }),
      'GET /api/series/s1': () => ({ status: 503, json: { error: 'Série en cours de transcodage', pendingSeasons: [{ season: 1 }] } }),
    })
    renderCredits()
    expect(await linesText()).toEqual(['Toute la série0:45, par défautRégler', 'Saison 10:45, par défautRégler'])
  })

  it('says so when the settings cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubRoutes({ 'GET /api/admin/credits-settings': () => ({ status: 500, json: { error: 'down' } }) })
    renderCredits()
    expect(await within(section()).findByText('Le réglage du générique est indisponible pour le moment.')).toBeTruthy()
    expect(within(section()).queryByRole('list')).toBeNull()
  })
})

describe('setting a duration', () => {
  it('saves a season through the existing route, with the body of the former sub-tab', async () => {
    const routes = stubRoutes()
    const { addToast } = renderCredits()
    await linesText()

    fireEvent.click(within(line('Saison 1')).getByRole('button', { name: 'Régler' }))
    const field = within(section()).getByRole('textbox', { name: 'Durée du générique pour la saison 1' })
    expect(document.activeElement).toBe(field)
    fireEvent.change(field, { target: { value: '1:45' } })
    fireEvent.click(within(section()).getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() => expect(routes.writes()).toHaveLength(1))
    const [post] = routes.writes()
    expect(post.method).toBe('POST')
    expect(post.url.pathname).toBe('/api/admin/credits-settings')
    expect(post.body).toEqual({ show_name: 'Dark', season_number: 1, credits_duration: 105, timing_source: 'manual' })

    expect(await within(section()).findByText('1:45')).toBeTruthy()
    expect(within(line('Saison 1')).getByRole('button', { name: 'Modifier' })).toBe(document.activeElement)
    expect(addToast).toHaveBeenCalledWith('success', 'Générique enregistré', 'Dark, saison 1 : 1:45')
  })

  it('changes the duration of the whole series, which the seasons without one follow', async () => {
    const routes = stubRoutes()
    renderCredits()
    await linesText()

    fireEvent.click(within(line('Toute la série')).getByRole('button', { name: 'Modifier' }))
    const field = within(section()).getByRole('textbox', { name: 'Durée du générique pour toute la série' })
    expect((field as HTMLInputElement).value).toBe('1:30')
    fireEvent.change(field, { target: { value: '60' } })
    fireEvent.submit(field.closest('form') as HTMLFormElement)

    await waitFor(() => expect(routes.writes()).toHaveLength(1))
    expect(routes.writes()[0].body).toEqual({ show_name: 'Dark', season_number: null, credits_duration: 60, timing_source: 'manual' })
    await waitFor(() => expect(line('Saison 1').textContent).toBe('Saison 11:00, comme la sérieRégler'))
  })

  it('refuses a text that is not a duration, and sends nothing', async () => {
    const routes = stubRoutes()
    renderCredits()
    await linesText()

    fireEvent.click(within(line('Saison 1')).getByRole('button', { name: 'Régler' }))
    const field = within(section()).getByRole('textbox', { name: 'Durée du générique pour la saison 1' })
    fireEvent.change(field, { target: { value: 'une minute' } })
    fireEvent.click(within(section()).getByRole('button', { name: 'Enregistrer' }))

    expect(within(section()).getByRole('alert').textContent).toBe('Écrivez une durée en secondes (90) ou en minutes et secondes (1:30).')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(routes.writes()).toHaveLength(0)
  })

  it('closes the field with Escape or "Annuler", without sending anything', async () => {
    const routes = stubRoutes()
    renderCredits()
    await linesText()

    fireEvent.click(within(line('Saison 3')).getByRole('button', { name: 'Régler' }))
    fireEvent.keyDown(within(section()).getByRole('textbox'), { key: 'Escape' })
    expect(within(section()).queryByRole('textbox')).toBeNull()
    expect(within(line('Saison 3')).getByRole('button', { name: 'Régler' })).toBe(document.activeElement)

    fireEvent.click(within(line('Saison 3')).getByRole('button', { name: 'Régler' }))
    fireEvent.click(within(section()).getByRole('button', { name: 'Annuler' }))
    expect(within(section()).queryByRole('textbox')).toBeNull()
    expect(routes.writes()).toHaveLength(0)
  })

  it('keeps the field open when the route refuses', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    stubRoutes({ 'POST /api/admin/credits-settings': () => ({ status: 500, json: { error: 'down' } }) })
    const { addToast } = renderCredits()
    await linesText()

    fireEvent.click(within(line('Saison 1')).getByRole('button', { name: 'Régler' }))
    fireEvent.change(within(section()).getByRole('textbox'), { target: { value: '90' } })
    fireEvent.click(within(section()).getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() => expect(addToast).toHaveBeenCalledWith('error', 'Générique non enregistré', 'Réessayez dans un instant.'))
    expect(within(section()).getByRole('textbox')).toBeTruthy()
    expect(line('Saison 1').textContent).toContain('comme la série')
  })
})

describe('removing a duration', () => {
  it('asks inside the window, and sends nothing when cancelled', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const routes = stubRoutes()
    renderCredits()
    await linesText()

    const remove = within(line('Saison 2')).getByRole('button', { name: 'Retirer' })
    fireEvent.click(remove)
    const question = within(section()).getByRole('group', { name: 'Confirmer le retrait : Saison 2' })
    expect(within(question).getByText('Retirer la durée de la saison 2 ? Elle reprendra celle de la série (1:30).')).toBeTruthy()
    expect(within(question).getByRole('button', { name: 'Annuler' })).toBe(document.activeElement)

    fireEvent.click(within(question).getByRole('button', { name: 'Annuler' }))
    expect(within(section()).queryByRole('group')).toBeNull()
    expect(within(line('Saison 2')).getByRole('button', { name: 'Retirer' })).toBe(document.activeElement)
    expect(routes.writes()).toHaveLength(0)
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('removes it through the existing route once confirmed; the season follows the series again', async () => {
    const routes = stubRoutes()
    const { addToast } = renderCredits()
    await linesText()

    fireEvent.click(within(line('Saison 2')).getByRole('button', { name: 'Retirer' }))
    const question = within(section()).getByRole('group', { name: 'Confirmer le retrait : Saison 2' })
    fireEvent.click(within(question).getByRole('button', { name: 'Retirer' }))

    await waitFor(() => expect(routes.writes()).toHaveLength(1))
    const [sent] = routes.writes()
    expect(sent.method).toBe('DELETE')
    expect(sent.url.pathname).toBe('/api/admin/credits-settings')
    expect(Object.fromEntries(sent.url.searchParams)).toEqual({ show_name: 'Dark', season_number: '2' })

    await waitFor(() => expect(line('Saison 2').textContent).toBe('Saison 21:30, comme la sérieRégler'))
    expect(within(line('Saison 2')).getByRole('button', { name: 'Régler' })).toBe(document.activeElement)
    expect(addToast).toHaveBeenCalledWith('success', 'Durée retirée', 'Dark, saison 2')
  })

  it('removes the duration of the whole series without a season parameter', async () => {
    const routes = stubRoutes()
    renderCredits()
    await linesText()

    fireEvent.click(within(line('Toute la série')).getByRole('button', { name: 'Retirer' }))
    const question = within(section()).getByRole('group', { name: 'Confirmer le retrait : Toute la série' })
    expect(within(question).getByText('Retirer la durée de toute la série ? Les saisons sans réglage reprendront 45 secondes.')).toBeTruthy()
    fireEvent.click(within(question).getByRole('button', { name: 'Retirer' }))

    await waitFor(() => expect(routes.writes()).toHaveLength(1))
    expect(Object.fromEntries(routes.writes()[0].url.searchParams)).toEqual({ show_name: 'Dark' })
    await waitFor(() => expect(line('Saison 1').textContent).toBe('Saison 10:45, par défautRégler'))
  })
})
