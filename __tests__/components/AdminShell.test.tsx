// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, within, waitFor, fireEvent } from '@testing-library/react'

// The shell signs out through the same AuthContext function as the site header
const signOut = vi.fn(() => Promise.resolve())
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ signOut }),
}))

import { AdminShell } from '@/components/admin/shell/AdminShell'
import { ADMIN_SECTIONS, DASHBOARD_LOCATION } from '@/lib/admin-navigation'

const [, mediatheque, transcodage] = ADMIN_SECTIONS

function mockHealth(answer: () => Promise<Response>) {
  const fetchMock = vi.fn(answer)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  // The shell logs a warning when the version cannot be read: keep the output quiet
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  signOut.mockClear()
})

describe('admin shell', () => {
  it('lists the four entries as links in a navigation landmark', () => {
    mockHealth(() => Promise.reject(new Error('offline')))
    render(<AdminShell location={DASHBOARD_LOCATION}><p>contenu</p></AdminShell>)

    const nav = screen.getByRole('navigation', { name: 'Administration' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual(['Tableau de bord', 'Médiathèque', 'Transcodage', 'Personnes'])
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/admin',
      '/admin?vue=mediatheque&onglet=bibliotheque',
      '/admin?vue=transcodage',
      '/admin?vue=personnes&onglet=utilisateurs',
    ])
    expect(screen.getByText('contenu')).toBeTruthy()
  })

  it('announces the active entry, and only that one', () => {
    mockHealth(() => Promise.reject(new Error('offline')))
    render(<AdminShell location={{ section: transcodage, tab: null }}><p /></AdminShell>)

    const nav = screen.getByRole('navigation', { name: 'Administration' })
    const current = within(nav).getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page')
    expect(current.map((link) => link.textContent)).toEqual(['Transcodage'])
  })

  it('shows no title or sub-tabs for an entry without sub-tabs', () => {
    mockHealth(() => Promise.reject(new Error('offline')))
    render(<AdminShell location={DASHBOARD_LOCATION}><p /></AdminShell>)

    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
    expect(screen.getAllByRole('navigation')).toHaveLength(1)
  })

  it('shows the page title and the sub-tabs, with the active one announced', () => {
    mockHealth(() => Promise.reject(new Error('offline')))
    render(<AdminShell location={{ section: mediatheque, tab: mediatheque.tabs[1] }}><p /></AdminShell>)

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Médiathèque')
    const tabs = within(screen.getByRole('navigation', { name: 'Sections de Médiathèque' })).getAllByRole('link')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Bibliothèque', 'Affiches', 'Génériques', 'Demandes', 'Scanner'])
    expect(tabs.map((tab) => tab.getAttribute('aria-current'))).toEqual([null, 'page', null, null, null])
    expect(tabs[1].getAttribute('href')).toBe('/admin?vue=mediatheque&onglet=affiches')
  })

  it('shows the version read on /api/health', async () => {
    const fetchMock = mockHealth(() => Promise.resolve(new Response(JSON.stringify({ status: 'ok', version: 'a1b2c3d' }))))
    render(<AdminShell location={DASHBOARD_LOCATION}><p /></AdminShell>)

    await waitFor(() => expect(screen.getByText('Version a1b2c3d')).toBeTruthy())
    expect(fetchMock).toHaveBeenCalledWith('/api/health', expect.objectContaining({ cache: 'no-store' }))
  })

  it('shows nothing when the version cannot be read', async () => {
    const fetchMock = mockHealth(() => Promise.resolve(new Response('error', { status: 500 })))
    render(<AdminShell location={DASHBOARD_LOCATION}><p /></AdminShell>)

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await Promise.resolve()
    expect(screen.queryByText(/^Version/)).toBeNull()
  })

  it('offers the way back to the site and the sign-out at the bottom of the column', () => {
    mockHealth(() => Promise.reject(new Error('offline')))
    render(<AdminShell location={DASHBOARD_LOCATION}><p /></AdminShell>)

    const back = screen.getByRole('link', { name: 'Retour à LEON' })
    expect(back.getAttribute('href')).toBe('/films')
    // The wordmark at the top keeps its link to the site too
    expect(screen.getByRole('link', { name: 'LEON' }).getAttribute('href')).toBe('/films')

    const signOutButton = screen.getByRole('button', { name: 'Se déconnecter' })
    expect(signOutButton.getAttribute('type')).toBe('button')
    // Both sit in the column, outside the menu of entries
    const menu = screen.getByRole('navigation', { name: 'Administration' })
    expect(menu.contains(back)).toBe(false)
    expect(menu.contains(signOutButton)).toBe(false)
  })

  it('signs out through AuthContext, once per click', () => {
    mockHealth(() => Promise.reject(new Error('offline')))
    render(<AdminShell location={DASHBOARD_LOCATION}><p /></AdminShell>)

    expect(signOut).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }))
    expect(signOut).toHaveBeenCalledTimes(1)
    expect(signOut).toHaveBeenCalledWith()
  })

  it('shows the version below the two links', async () => {
    mockHealth(() => Promise.resolve(new Response(JSON.stringify({ version: 'a1b2c3d' }))))
    render(<AdminShell location={DASHBOARD_LOCATION}><p /></AdminShell>)

    const version = await screen.findByText('Version a1b2c3d')
    const signOutButton = screen.getByRole('button', { name: 'Se déconnecter' })
    expect(signOutButton.compareDocumentPosition(version) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
