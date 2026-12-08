// @vitest-environment jsdom
/**
 * "Ajouter un film" form of the Médiathèque (ImportSection, ADMIN-6B): while
 * TMDB matches are listed and no file path is given, the form says so inside
 * the panel instead of a browser dialog, and nothing is imported. Every route
 * is answered by a stubbed fetch: no film is ever imported.
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, within, fireEvent, waitFor } from '@testing-library/react'
import { ImportSection, PATH_FIRST_MESSAGE } from '@/components/admin/components/ImportSection'

interface Call {
  url: URL
  method: string
  body: Record<string, unknown> | null
}

const MATCHES = [
  { id: 301, title: 'Les Hirondelles', year: 2019, poster_url: null, overview: '', vote_average: 6.8 },
  { id: 302, title: 'Les Hirondelles de Kaboul', year: 2019, poster_url: null, overview: '', vote_average: 7.1 },
]

const UNIMPORTED = [
  { filename: 'Heat.1995.mkv', filepath: '/leon/media/films/Heat.1995.mkv', cleanName: 'Heat', year: 1995 },
  { filename: 'Ronin.1998.mkv', filepath: '/leon/media/films/Ronin.1998.mkv', cleanName: 'Ronin', year: 1998 },
]

function stubRoutes(unimported: typeof UNIMPORTED = []) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: new URL(String(input), 'http://localhost'),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    }
    calls.push(call)
    if (call.method === 'GET' && call.url.pathname === '/api/import') return Response.json({ results: MATCHES })
    if (call.method === 'POST' && call.body?.mode === 'list-unimported') return Response.json({ files: unimported })
    return Response.json({ success: true, film: { title: 'Les Hirondelles' } })
  }))
  return {
    imports: () => calls.filter((call) => call.method === 'POST' && call.body?.mode !== 'list-unimported'),
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ImportSection', () => {
  it('says inside the panel that a path is needed before « Associer », never in a browser dialog', async () => {
    const routes = stubRoutes()
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined)
    render(<ImportSection defaultOpen />)
    await screen.findByText('Tous les fichiers sont importés.')

    // No match listed yet: no message
    expect(screen.queryByText(PATH_FIRST_MESSAGE)).toBeNull()

    fireEvent.change(screen.getByLabelText('Rechercher sur TMDB (pour forcer une correspondance)'), { target: { value: 'hirondelles' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rechercher' }))
    const match = (await screen.findByText('Les Hirondelles')).closest('li') as HTMLElement

    // Matches listed, no path: the message is in the panel, « Associer » points to it and waits
    const message = screen.getByText(PATH_FIRST_MESSAGE)
    expect(message.closest('[role="status"]')).toBeTruthy()
    const associate = within(match).getByRole('button', { name: 'Associer' }) as HTMLButtonElement
    expect(associate.disabled).toBe(true)
    expect(associate.getAttribute('aria-describedby')).toBe('import-path-first')
    expect(document.getElementById('import-path-first')?.textContent).toBe(PATH_FIRST_MESSAGE)
    fireEvent.click(associate)
    expect(routes.imports()).toHaveLength(0)

    // Once a path is given, the message leaves and « Associer » sends that path with the match
    fireEvent.change(screen.getByLabelText('Chemin du fichier (relatif ou absolu)'), { target: { value: '/leon/media/films/Les.Hirondelles.mkv' } })
    expect(screen.queryByText(PATH_FIRST_MESSAGE)).toBeNull()
    expect(associate.disabled).toBe(false)
    expect(associate.getAttribute('aria-describedby')).toBeNull()
    fireEvent.click(associate)
    await waitFor(() => expect(routes.imports()).toHaveLength(1))
    expect(routes.imports()[0].body).toEqual({ mode: 'tmdb', filepath: '/leon/media/films/Les.Hirondelles.mkv', tmdbId: 301 })

    expect(alertSpy).not.toHaveBeenCalled()
  })

  // ADMIN-6D: « Import auto » read the path field as it was before the click
  it('« Import auto » imports the file of its line at the first click, with the path field empty', async () => {
    const routes = stubRoutes(UNIMPORTED)
    render(<ImportSection defaultOpen />)
    const heat = (await screen.findByText('Heat.1995.mkv')).closest('li') as HTMLElement

    fireEvent.click(within(heat).getByRole('button', { name: 'Import auto' }))
    await waitFor(() => expect(routes.imports()).toHaveLength(1))
    expect(routes.imports()[0].body).toEqual({ mode: 'filepath', filepath: '/leon/media/films/Heat.1995.mkv' })
  })

  it('« Import auto » imports the file of its line, not the path already in the field', async () => {
    const routes = stubRoutes(UNIMPORTED)
    render(<ImportSection defaultOpen />)
    const ronin = (await screen.findByText('Ronin.1998.mkv')).closest('li') as HTMLElement

    fireEvent.change(screen.getByLabelText('Chemin du fichier (relatif ou absolu)'), { target: { value: '/leon/media/films/Heat.1995.mkv' } })
    fireEvent.click(within(ronin).getByRole('button', { name: 'Import auto' }))
    await waitFor(() => expect(routes.imports()).toHaveLength(1))
    expect(routes.imports()[0].body).toEqual({ mode: 'filepath', filepath: '/leon/media/films/Ronin.1998.mkv' })
    expect(await screen.findByText('Les Hirondelles importé avec succès.')).toBeTruthy()
  })
})
