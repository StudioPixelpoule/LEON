// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, within, fireEvent } from '@testing-library/react'

// The shell signs out through the same AuthContext function as the site header
const signOut = vi.fn(() => Promise.resolve())
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ signOut }),
}))

import { AdminShell } from '@/components/admin/shell/AdminShell'
import { ADMIN_SECTIONS, DASHBOARD_LOCATION } from '@/lib/admin-navigation'

const [, mediatheque, transcodage, personnes] = ADMIN_SECTIONS

afterEach(() => {
  cleanup()
  signOut.mockClear()
})

describe('admin shell', () => {
  it('lists the five entries as links in a navigation landmark', () => {
    render(<AdminShell location={DASHBOARD_LOCATION}><p>contenu</p></AdminShell>)

    const nav = screen.getByRole('navigation', { name: 'Administration' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual(['Tableau de bord', 'Médiathèque', 'Transcodage', 'Personnes', 'Courriel'])
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/admin',
      '/admin?vue=mediatheque',
      '/admin?vue=transcodage',
      '/admin?vue=personnes',
      '/admin?vue=courriel',
    ])
    expect(screen.getByText('contenu')).toBeTruthy()
  })

  it('announces the active entry, and only that one', () => {
    render(<AdminShell location={{ section: transcodage, tab: null }}><p /></AdminShell>)

    const nav = screen.getByRole('navigation', { name: 'Administration' })
    const current = within(nav).getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page')
    expect(current.map((link) => link.textContent)).toEqual(['Transcodage'])
  })

  it('shows no title or sub-tabs for an entry without sub-tabs', () => {
    render(<AdminShell location={DASHBOARD_LOCATION}><p /></AdminShell>)

    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
    expect(screen.getAllByRole('navigation')).toHaveLength(1)
  })

  it('shows no title or sub-tabs on the Médiathèque, which has none left (ADMIN-4C)', () => {
    render(<AdminShell location={{ section: mediatheque, tab: null }}><p /></AdminShell>)

    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Sections de Médiathèque' })).toBeNull()
    const nav = screen.getByRole('navigation', { name: 'Administration' })
    expect(within(nav).getByRole('link', { name: 'Médiathèque' }).getAttribute('aria-current')).toBe('page')
  })

  it('shows no title or sub-tabs on Personnes, which has none left (ADMIN-5)', () => {
    render(<AdminShell location={{ section: personnes, tab: null }}><p /></AdminShell>)

    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Sections de Personnes' })).toBeNull()
    const nav = screen.getByRole('navigation', { name: 'Administration' })
    expect(within(nav).getByRole('link', { name: 'Personnes' }).getAttribute('aria-current')).toBe('page')
  })

  it('still shows the page title and the sub-tabs of an entry that would have some', () => {
    // No entry has sub-tabs any more; the shell keeps the ability, checked on a made-up entry
    const withTabs = {
      slug: 'personnes',
      label: 'Exemple',
      view: null,
      tabs: [
        { slug: 'un', label: 'Un', view: 'people' as const },
        { slug: 'deux', label: 'Deux', view: 'library' as const },
      ],
    }
    render(<AdminShell location={{ section: withTabs, tab: withTabs.tabs[1] }}><p /></AdminShell>)

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Exemple')
    const tabs = within(screen.getByRole('navigation', { name: 'Sections de Exemple' })).getAllByRole('link')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Un', 'Deux'])
    expect(tabs.map((tab) => tab.getAttribute('aria-current'))).toEqual([null, 'page'])
    expect(tabs[1].getAttribute('href')).toBe('/admin?vue=personnes&onglet=deux')
  })

  it('makes no request of its own (its figures come from the admin page)', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<AdminShell location={DASHBOARD_LOCATION}><p /></AdminShell>)
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('shows nothing about the version while it is unknown', () => {
    render(<AdminShell location={DASHBOARD_LOCATION}><p /></AdminShell>)
    expect(screen.queryByText(/^Version/)).toBeNull()
    expect(screen.queryByText(/en ligne depuis/)).toBeNull()
  })

  it('shows the short version and the start date', () => {
    render(
      <AdminShell location={DASHBOARD_LOCATION} build={{ version: '2df8bd3a91c4e5f6', startedAt: '2026-12-06T13:40:00Z' }}>
        <p />
      </AdminShell>
    )
    expect(screen.getByText('Version 2df8bd3')).toBeTruthy()
    expect(screen.getByText(/^en ligne depuis le 6 décembre à \d{1,2} h \d{2}$/)).toBeTruthy()
  })

  it('shows the conversion queue at the right of « Transcodage », without changing its name', () => {
    render(<AdminShell location={DASHBOARD_LOCATION} queueSize={13}><p /></AdminShell>)

    const nav = screen.getByRole('navigation', { name: 'Administration' })
    const transcode = within(nav).getByRole('link', { name: 'Transcodage' })
    expect(transcode.textContent).toBe('Transcodage13')
    expect(transcode.getAttribute('aria-describedby')).toBe('admin-transcode-queue')
    expect(document.getElementById('admin-transcode-queue')?.textContent).toBe('13 conversions dans la file')
    // No other entry carries a count
    expect(within(nav).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Tableau de bord', 'Médiathèque', 'Transcodage13', 'Personnes', 'Courriel',
    ])
  })

  it('hides the counter when the queue is empty or unknown', () => {
    const { rerender } = render(<AdminShell location={DASHBOARD_LOCATION} queueSize={0}><p /></AdminShell>)
    const nav = screen.getByRole('navigation', { name: 'Administration' })
    expect(within(nav).getByRole('link', { name: 'Transcodage' }).textContent).toBe('Transcodage')

    rerender(<AdminShell location={DASHBOARD_LOCATION} queueSize={null}><p /></AdminShell>)
    expect(within(nav).getByRole('link', { name: 'Transcodage' }).textContent).toBe('Transcodage')
    expect(within(nav).getByRole('link', { name: 'Transcodage' }).hasAttribute('aria-describedby')).toBe(false)
  })

  it('offers the way back to the site and the sign-out at the bottom of the column', () => {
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
    render(<AdminShell location={DASHBOARD_LOCATION}><p /></AdminShell>)

    expect(signOut).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }))
    expect(signOut).toHaveBeenCalledTimes(1)
    expect(signOut).toHaveBeenCalledWith()
  })

  it('shows the version below the two links', () => {
    render(
      <AdminShell location={DASHBOARD_LOCATION} build={{ version: 'a1b2c3d', startedAt: '2026-12-06T13:40:00Z' }}>
        <p />
      </AdminShell>
    )

    const version = screen.getByText('Version a1b2c3d')
    const signOutButton = screen.getByRole('button', { name: 'Se déconnecter' })
    expect(signOutButton.compareDocumentPosition(version) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  // MENU-MOBILE: under 800px the entries are one line that scrolls sideways
  describe('active entry on a scrolling line', () => {
    const [, , , , courriel] = ADMIN_SECTIONS
    const rect = (left: number, right: number) => ({ left, right, top: 0, bottom: 44, width: right - left, height: 44, x: left, y: 0, toJSON: () => ({}) })

    function layout(positions: { list: [number, number]; current: [number, number] }) {
      return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        if (this.tagName === 'UL') return rect(...positions.list)
        if (this.getAttribute('aria-current') === 'page') return rect(...positions.current)
        return rect(0, 0)
      })
    }

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('brings an active entry hidden on the right into view', () => {
      layout({ list: [0, 375], current: [480, 575] })
      render(<AdminShell location={{ section: courriel, tab: null }}><p /></AdminShell>)

      const list = within(screen.getByRole('navigation', { name: 'Administration' })).getByRole('list')
      expect(list.scrollLeft).toBe(200)
    })

    it('brings an active entry hidden on the left back into view', () => {
      layout({ list: [0, 375], current: [-120, -10] })
      render(<AdminShell location={DASHBOARD_LOCATION}><p /></AdminShell>)

      const list = within(screen.getByRole('navigation', { name: 'Administration' })).getByRole('list')
      expect(list.scrollLeft).toBe(-120)
    })

    it('leaves the line alone when the active entry already shows (wide screens)', () => {
      layout({ list: [24, 236], current: [24, 236] })
      render(<AdminShell location={{ section: transcodage, tab: null }}><p /></AdminShell>)

      const list = within(screen.getByRole('navigation', { name: 'Administration' })).getByRole('list')
      expect(list.scrollLeft).toBe(0)
    })
  })
})
