// @vitest-environment jsdom
/**
 * FRONT-2: header restyle. Same links and same buttons as before; the
 * buttons now read search, request, account, as in the validated mock-up.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, within, fireEvent } from '@testing-library/react'
import Header from '@/components/Header/Header'
import type { GroupedMedia } from '@/app/api/media/grouped/route'

vi.mock('next/navigation', () => ({
  usePathname: () => '/series',
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { email: 'personne@example.com', user_metadata: {} }, signOut: vi.fn() }),
}))

vi.mock('@/components/MediaRequestModal/MediaRequestModal', () => ({
  MediaRequestModal: ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div role="dialog" /> : null),
}))

afterEach(cleanup)

describe('Header', () => {
  it('keeps the logo and the three catalogue links, the current one marked', () => {
    render(<Header />)

    expect(screen.getByRole('link', { name: 'LEON' }).getAttribute('href')).toBe('/films')
    const nav = screen.getByRole('navigation', { name: 'Catalogue' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Films', '/films'],
      ['Séries', '/series'],
      ['Ma liste', '/ma-liste'],
    ])
    expect(within(nav).getByRole('link', { name: 'Séries' }).getAttribute('aria-current')).toBe('page')
    expect(within(nav).getByRole('link', { name: 'Films' }).getAttribute('aria-current')).toBeNull()
  })

  it('orders the buttons search, request, account', () => {
    render(<Header movies={[] as GroupedMedia[]} onMovieClick={vi.fn()} />)

    const names = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))
    expect(names).toEqual(['Rechercher', 'Demander un film ou une série', 'Menu utilisateur'])
  })

  it('still opens the request window and the account menu', () => {
    render(<Header />)

    fireEvent.click(screen.getByRole('button', { name: 'Demander un film ou une série' }))
    expect(screen.getByRole('dialog')).toBeTruthy()

    const account = screen.getByRole('button', { name: 'Menu utilisateur' })
    fireEvent.click(account)
    expect(account.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: 'Déconnexion' })).toBeTruthy()
  })
})
