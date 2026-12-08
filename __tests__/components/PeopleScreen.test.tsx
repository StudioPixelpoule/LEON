// @vitest-environment jsdom
/**
 * Admin Personnes screen (ADMIN-5): the list and its title-sentence, the
 * actions of each line, the invitation panel, the deletion and the
 * cancellation of an invitation confirmed inside the page after a preview,
 * and the removal of a playback position. Every route is answered by a
 * stubbed fetch: no account is ever invited, deleted or changed.
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, within, fireEvent, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { ToastContext } from '@/components/admin/Toast/Toast'
import { PeopleScreen } from '@/components/admin/views/PeopleScreen'
import type { AdminUser } from '@/types/admin'

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER_ADMIN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const LEA_ID = '11111111-1111-4111-8111-111111111111'
const CAMILLE_ID = '22222222-2222-4222-8222-222222222222'
const E2E_ID = '33333333-3333-4333-8333-333333333333'
const DUNE_ID = '44444444-4444-4444-8444-444444444444'

function person(overrides: Partial<AdminUser>): AdminUser {
  return {
    id: LEA_ID,
    email: 'lea@example.test',
    display_name: 'Léa',
    created_at: '2026-10-01T10:00:00Z',
    last_sign_in_at: '2026-12-01T10:00:00Z',
    email_confirmed: true,
    invited_at: '2026-10-01T10:00:00Z',
    invitation_pending: false,
    in_progress_count: 0,
    completed_count: 0,
    total_watch_time_minutes: 0,
    in_progress_items: [],
    is_admin: false,
    is_self: false,
    last_watched: null,
    ...overrides,
  }
}

function users(): AdminUser[] {
  return [
    person({ id: ADMIN_ID, email: 'moi@example.test', display_name: 'Lionel', is_admin: true, is_self: true }),
    person({ id: OTHER_ADMIN_ID, email: 'autre.admin@example.test', display_name: 'Alex', is_admin: true }),
    person({
      id: LEA_ID,
      in_progress_count: 1,
      in_progress_items: [{
        media_id: DUNE_ID, title: 'Dune', poster_url: null, media_type: 'movie',
        position: 900, duration: 9000, progress_percent: 10, updated_at: new Date(Date.now() - 60_000).toISOString(),
      }],
    }),
    person({
      id: CAMILLE_ID, email: 'camille@example.test', display_name: 'Camille', last_sign_in_at: null,
      email_confirmed: false, invitation_pending: true, invited_at: `${new Date().getFullYear()}-12-03T18:00:00Z`,
    }),
    person({ id: E2E_ID, email: 'e2e-user@leon.direct', display_name: 'Test' }),
  ]
}

interface Call {
  url: URL
  method: string
  body: Record<string, unknown> | null
}

type Handler = (call: Call) => unknown

const PREVIEW = { name: 'Léa', activated: true, favorites: 3, positions: 1, history: 14, requests: 2 }

function stubRoutes(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = []
  const routes: Record<string, Handler> = {
    'GET /api/users': () => ({ success: true, users: users(), count: 5 }),
    [`GET /api/admin/users/${LEA_ID}`]: () => ({ success: true, preview: PREVIEW }),
    [`GET /api/admin/users/${CAMILLE_ID}`]: () => ({ success: true, preview: { ...PREVIEW, name: 'Camille', activated: false, favorites: 0, positions: 0, history: 0, requests: 0 } }),
    [`DELETE /api/admin/users/${LEA_ID}`]: () => ({ success: true, message: 'Le compte de Léa est supprimé.' }),
    [`DELETE /api/admin/users/${CAMILLE_ID}`]: () => ({ success: true, message: 'L\'invitation de Camille est annulée.' }),
    'POST /api/admin/invitations': () => ({ success: true, message: 'Invitation envoyée.' }),
    'DELETE /api/users': () => ({ success: true, deleted: 1 }),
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
    const result = handler(call)
    return result instanceof Response ? result : Response.json(result)
  }))
  return {
    calls,
    writes: () => calls.filter((call) => call.method !== 'GET'),
  }
}

function renderScreen() {
  const addToast = vi.fn(() => 'toast')
  const onPeopleChange = vi.fn()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ToastContext.Provider value={{ addToast }}>{children}</ToastContext.Provider>
  )
  render(<PeopleScreen onPeopleChange={onPeopleChange} />, { wrapper })
  return { addToast, onPeopleChange }
}

function rowOf(name: string): HTMLElement {
  const header = screen.getByRole('rowheader', { name: new RegExp(`^${name}`) })
  return header.closest('tr') as HTMLElement
}

async function ready() {
  await screen.findByText('Quatre personnes.')
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Personnes: list', () => {
  it('shows the title-sentence, who watches, the lines and the bottom of the section', async () => {
    stubRoutes()
    renderScreen()
    await ready()

    expect(screen.getByText('Léa regarde Dune.')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: 'Personnes' })).toBeTruthy()
    // Test accounts are hidden
    expect(screen.queryByText('e2e-user@leon.direct')).toBeNull()
    expect(screen.getAllByRole('rowheader')).toHaveLength(4)

    expect(within(rowOf('Lionel')).getByText('Administrateur')).toBeTruthy()
    expect(within(rowOf('Lionel')).getByText('(vous)', { exact: false })).toBeTruthy()
    expect(within(rowOf('Léa')).getByText('Compte actif')).toBeTruthy()
    expect(within(rowOf('Léa')).getByText('regarde Dune')).toBeTruthy()
    expect(within(rowOf('Camille')).getByText('Invitation envoyée le 3 décembre')).toBeTruthy()
    expect(within(rowOf('Camille')).getByText('Pas encore connecté')).toBeTruthy()
    expect(screen.getByText(/^Les comptes de test ne sont pas affichés\./)).toBeTruthy()
  })

  it('offers no action on oneself or on an administrator', async () => {
    stubRoutes()
    renderScreen()
    await ready()

    for (const name of ['Lionel', 'Alex']) {
      expect(within(rowOf(name)).queryAllByRole('button')).toHaveLength(0)
    }
    expect(within(rowOf('Léa')).queryByRole('button', { name: 'Supprimer le compte' })).toBeTruthy()
    expect(within(rowOf('Léa')).queryByRole('button', { name: 'Renvoyer' })).toBeNull()
    expect(within(rowOf('Camille')).getByRole('button', { name: 'Renvoyer' })).toBeTruthy()
    expect(within(rowOf('Camille')).getByRole('button', { name: 'Annuler l\'invitation' })).toBeTruthy()
    expect(within(rowOf('Camille')).queryByRole('button', { name: 'Supprimer le compte' })).toBeNull()
  })

  it('says when the list cannot be read', async () => {
    stubRoutes({ 'GET /api/users': () => Response.json({ error: 'boom' }, { status: 500 }) })
    renderScreen()
    expect(await screen.findByText('La liste des personnes est indisponible pour le moment.')).toBeTruthy()
  })
})

describe('Personnes: invitations', () => {
  it('« Renvoyer » sends the invitation again by account id', async () => {
    const routes = stubRoutes({ 'POST /api/admin/invitations': () => ({ success: true, message: 'Invitation renvoyée.' }) })
    const { addToast } = renderScreen()
    await ready()

    fireEvent.click(within(rowOf('Camille')).getByRole('button', { name: 'Renvoyer' }))
    await waitFor(() => expect(addToast).toHaveBeenCalledWith('success', 'Invitation renvoyée', expect.any(String)))
    expect(routes.writes().map((call) => [call.method, call.url.pathname, call.body]))
      .toEqual([['POST', '/api/admin/invitations', { userId: CAMILLE_ID }]])
  })

  it('« Inviter une personne » opens the existing form in a panel of the page', async () => {
    const routes = stubRoutes()
    const { addToast } = renderScreen()
    await ready()

    const open = screen.getByRole('button', { name: 'Inviter une personne' })
    expect(open.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(open)
    expect(open.getAttribute('aria-expanded')).toBe('true')

    const panel = screen.getByRole('region', { name: 'Inviter une personne' })
    fireEvent.change(within(panel).getByLabelText('Adresse courriel'), { target: { value: 'sacha@example.test' } })
    fireEvent.change(within(panel).getByLabelText(/Prénom/), { target: { value: 'Sacha' } })
    fireEvent.click(within(panel).getByRole('button', { name: 'Envoyer l\'invitation' }))

    await waitFor(() => expect(addToast).toHaveBeenCalledWith('success', 'Invitation envoyée', expect.any(String)))
    expect(screen.queryByRole('region', { name: 'Inviter une personne' })).toBeNull()
    expect(routes.writes().map((call) => [call.method, call.url.pathname, call.body]))
      .toEqual([['POST', '/api/admin/invitations', { email: 'sacha@example.test', firstName: 'Sacha' }]])
  })
})

describe('Personnes: deletion', () => {
  it('reads the preview, confirms inside the page by naming the person, then deletes', async () => {
    const routes = stubRoutes()
    const { onPeopleChange, addToast } = renderScreen()
    await ready()

    fireEvent.click(within(rowOf('Léa')).getByRole('button', { name: 'Supprimer le compte' }))
    const group = await screen.findByRole('group', { name: 'Supprimer le compte de Léa ?' })
    await within(group).findByText(/Seront aussi effacés : 3 favoris, 1 position de lecture, 14 lignes d'historique et 2 demandes de films\. C'est irréversible\./)
    // The focus goes to the button that changes nothing
    expect(document.activeElement).toBe(within(group).getByRole('button', { name: 'Annuler' }))
    expect(routes.writes()).toEqual([])

    fireEvent.click(within(group).getByRole('button', { name: 'Supprimer le compte de Léa' }))
    await waitFor(() => expect(screen.queryByRole('rowheader', { name: /^Léa/ })).toBeNull())
    expect(routes.writes().map((call) => [call.method, call.url.pathname, call.url.search]))
      .toEqual([['DELETE', `/api/admin/users/${LEA_ID}`, '']])
    expect(onPeopleChange).toHaveBeenCalled()
    expect(addToast).toHaveBeenCalledWith('success', 'Compte supprimé', 'Le compte de Léa est supprimé.')
  })

  it('« Annuler » closes the confirmation without deleting anything', async () => {
    const routes = stubRoutes()
    renderScreen()
    await ready()

    const trigger = within(rowOf('Léa')).getByRole('button', { name: 'Supprimer le compte' })
    fireEvent.click(trigger)
    const group = await screen.findByRole('group', { name: 'Supprimer le compte de Léa ?' })
    await within(group).findByText(/irréversible/)
    fireEvent.click(within(group).getByRole('button', { name: 'Annuler' }))

    expect(screen.queryByRole('group', { name: 'Supprimer le compte de Léa ?' })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(within(rowOf('Léa')).getByRole('button', { name: 'Supprimer le compte' })))
    expect(routes.writes()).toEqual([])
  })

  it('deletes nothing when the preview cannot be read', async () => {
    const routes = stubRoutes({
      [`GET /api/admin/users/${LEA_ID}`]: () => Response.json({ success: false }, { status: 500 }),
    })
    renderScreen()
    await ready()

    fireEvent.click(within(rowOf('Léa')).getByRole('button', { name: 'Supprimer le compte' }))
    const group = await screen.findByRole('group', { name: 'Supprimer le compte de Léa ?' })
    await within(group).findByText(/L'aperçu est indisponible : rien ne sera supprimé/)
    const confirm = within(group).getByRole('button', { name: 'Supprimer le compte de Léa' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.click(confirm)
    expect(routes.writes()).toEqual([])
  })

  it('keeps the line and says why when the deletion fails', async () => {
    stubRoutes({
      [`DELETE /api/admin/users/${LEA_ID}`]: () => Response.json(
        { success: false, error: 'Les demandes de films de cette personne ont été effacées, mais son compte n\'a pas pu être supprimé. Réessayez dans un instant.' },
        { status: 502 }
      ),
    })
    const { addToast, onPeopleChange } = renderScreen()
    await ready()

    fireEvent.click(within(rowOf('Léa')).getByRole('button', { name: 'Supprimer le compte' }))
    const group = await screen.findByRole('group', { name: 'Supprimer le compte de Léa ?' })
    await within(group).findByText(/irréversible/)
    fireEvent.click(within(group).getByRole('button', { name: 'Supprimer le compte de Léa' }))

    await waitFor(() => expect(addToast).toHaveBeenCalledWith('error', 'Suppression impossible', expect.stringMatching(/son compte n'a pas pu être supprimé/)))
    expect(screen.getByRole('rowheader', { name: /^Léa/ })).toBeTruthy()
    expect(onPeopleChange).not.toHaveBeenCalled()
  })

  it('cancels an invitation with its own wording', async () => {
    const routes = stubRoutes()
    renderScreen()
    await ready()

    fireEvent.click(within(rowOf('Camille')).getByRole('button', { name: 'Annuler l\'invitation' }))
    const group = await screen.findByRole('group', { name: 'Annuler l\'invitation de Camille ?' })
    await within(group).findByText(/le lien de l'invitation ne fonctionnera plus/)
    fireEvent.click(within(group).getByRole('button', { name: 'Annuler l\'invitation de Camille' }))

    await waitFor(() => expect(screen.queryByRole('rowheader', { name: /^Camille/ })).toBeNull())
    expect(routes.writes().map((call) => [call.method, call.url.pathname, call.url.search]))
      .toEqual([['DELETE', `/api/admin/users/${CAMILLE_ID}`, '?mode=invitation']])
  })
})

describe('Personnes: lectures en cours', () => {
  it('removes a playback position after a confirmation (former Utilisateurs sub-tab)', async () => {
    const routes = stubRoutes()
    renderScreen()
    await ready()

    fireEvent.click(within(rowOf('Léa')).getByRole('button', { name: 'Lectures en cours (1)' }))
    const list = screen.getByRole('list', { name: 'Lectures en cours de Léa' })
    fireEvent.click(within(list).getByRole('button', { name: 'Retirer' }))
    const group = within(list).getByRole('group', { name: 'Retirer Dune' })
    expect(within(group).getByText(/Retirer Dune des lectures en cours de Léa \?/)).toBeTruthy()
    expect(routes.writes()).toEqual([])

    fireEvent.click(within(group).getByRole('button', { name: 'Retirer' }))
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Lectures en cours de Léa' })).toBeNull())
    expect(routes.writes().map((call) => [call.method, call.url.pathname, call.url.searchParams.get('userId'), call.url.searchParams.get('mediaId')]))
      .toEqual([['DELETE', '/api/users', LEA_ID, DUNE_ID]])
  })
})

describe('Personnes at the keyboard (ADMIN-6D)', () => {
  it('« Inviter une personne »: the focus goes to the address, Escape closes and gives it back', async () => {
    stubRoutes()
    renderScreen()
    await ready()

    const open = screen.getByRole('button', { name: 'Inviter une personne' })
    open.focus()
    fireEvent.click(open)
    expect(document.activeElement).toBe(screen.getByLabelText('Adresse courriel'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Inviter une personne' })).toBeNull()
    expect(document.activeElement).toBe(open)
  })

  it('Escape cancels the deletion of an account inside the page, deleting nothing', async () => {
    const routes = stubRoutes()
    renderScreen()
    await ready()

    const remove = within(rowOf('Léa')).getByRole('button', { name: 'Supprimer le compte' })
    remove.focus()
    fireEvent.click(remove)
    const group = await screen.findByRole('group', { name: 'Supprimer le compte de Léa ?' })
    await within(group).findByText(/C'est irréversible\./)
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(screen.queryByRole('group', { name: 'Supprimer le compte de Léa ?' })).toBeNull()
    expect(routes.writes()).toHaveLength(0)
  })
})
