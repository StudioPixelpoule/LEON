// @vitest-environment jsdom
/**
 * "Choose your password" form: a password refused because it appears in a
 * known data breach is an input error, not a dead link. The route is simulated.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import ChoosePasswordForm from '@/app/choisir-mot-de-passe/ChoosePasswordForm'

const TOKEN = 'one-time-token-hash'
const COMPROMISED_MESSAGE = 'Ce mot de passe figure dans une fuite de données connue. Choisissez-en un autre.'
const SPENT_MESSAGE =
  'Ce mot de passe n\'a pas été accepté et le lien ne peut plus servir. Demandez un nouveau lien, puis choisissez un autre mot de passe.'

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function fill(password: string) {
  fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: password } })
  fireEvent.change(screen.getByLabelText('Confirmez le mot de passe'), { target: { value: password } })
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: /enregistrer/i }))
}

describe('ChoosePasswordForm', () => {
  const fetchMock = vi.fn()
  const assign = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    assign.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('location', { ...window.location, search: '', pathname: '/choisir-mot-de-passe', assign })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('shows a "compromised" refusal as an input error and stays usable with the same link', async () => {
    fetchMock.mockResolvedValueOnce(answer(400, { error: COMPROMISED_MESSAGE, code: 'compromised_password' }))
    fetchMock.mockResolvedValueOnce(answer(200, { success: true }))
    render(<ChoosePasswordForm tokenHash={TOKEN} type="invite" />)

    fill('motdepasse123')
    submit()

    expect((await screen.findByRole('alert')).textContent).toBe(COMPROMISED_MESSAGE)
    // Not the dead-link screen: the fields are still there, no "ask for a new link" button
    expect(screen.getByLabelText('Mot de passe')).toBeTruthy()
    expect(screen.getByLabelText('Confirmez le mot de passe')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Mot de passe oublié' })).toBeNull()
    const button = screen.getByRole('button', { name: 'Enregistrer et entrer' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)

    fill('a much better passphrase')
    submit()

    await waitFor(() => expect(assign).toHaveBeenCalledWith('/films'))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const second = fetchMock.mock.calls[1]
    expect(second[0]).toBe('/api/auth/set-password')
    expect(JSON.parse(second[1].body)).toEqual({
      tokenHash: TOKEN,
      type: 'invite',
      password: 'a much better passphrase',
      confirmation: 'a much better passphrase',
    })
  })

  it('clears the "compromised" message on the next attempt', async () => {
    fetchMock.mockResolvedValueOnce(answer(400, { error: COMPROMISED_MESSAGE, code: 'compromised_password' }))
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    render(<ChoosePasswordForm tokenHash={TOKEN} type="recovery" />)

    fill('motdepasse123')
    submit()
    await screen.findByRole('alert')

    fill('a much better passphrase')
    submit()

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it.each([
    ['password_refused', 422, SPENT_MESSAGE],
    ['invalid_link', 400, 'Ce lien a expiré, a déjà été utilisé ou n\'est pas valide. Demandez un nouveau lien.'],
  ])('still shows the dead-link screen for "%s"', async (code, status, message) => {
    fetchMock.mockResolvedValueOnce(answer(status, { error: message, code }))
    render(<ChoosePasswordForm tokenHash={TOKEN} type="invite" />)

    fill('motdepasse123')
    submit()

    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(screen.queryByLabelText('Mot de passe')).toBeNull()
    expect(screen.queryByRole('button', { name: /enregistrer/i })).toBeNull()
    expect(screen.getByRole('link', { name: 'Mot de passe oublié' }).getAttribute('href')).toBe('/mot-de-passe-oublie')
  })
})
