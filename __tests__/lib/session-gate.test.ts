import { describe, it, expect, vi } from 'vitest'
import {
  createSessionGate,
  createSessionRenewer,
  type PageLocation,
  type RenewalOutcome,
  type SessionAuthClient,
} from '@/lib/session-gate'

type FetchCall = { input: RequestInfo | URL; init?: RequestInit }

function json(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const REFUSED = { error: 'Non authentifié', authenticated: false }

/**
 * A LEON server that refuses every request until the session is renewed.
 * `renewal` is what the sign-in service answers; `acceptAfterRenewal` says
 * whether the server takes the renewed session.
 */
function setup(options: {
  renewal?: RenewalOutcome | (() => Promise<RenewalOutcome>)
  acceptAfterRenewal?: boolean
  page?: PageLocation
  sentToLoginRecently?: boolean
} = {}) {
  const { renewal = 'renewed', acceptAfterRenewal = true } = options
  const page = options.page || { pathname: '/films', search: '' }
  const state = { sessionValid: false, sentToLogin: options.sentToLoginRecently === true }
  const calls: FetchCall[] = []
  const navigations: string[] = []

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ input, init })
    return state.sessionValid ? json(200, { items: ['a'] }) : json(401, REFUSED)
  })

  const renewSession = vi.fn(async (): Promise<RenewalOutcome> => {
    const outcome = typeof renewal === 'function' ? await renewal() : renewal
    if (outcome === 'renewed' && acceptAfterRenewal) state.sessionValid = true
    return outcome
  })

  const gate = createSessionGate({
    fetch: fetchMock as typeof fetch,
    renewSession,
    location: () => page,
    navigate: url => navigations.push(url),
    wasSentToLoginRecently: () => state.sentToLogin,
    rememberSentToLogin: () => {
      state.sentToLogin = true
    },
  })

  return { gate, state, calls, navigations, fetchMock, renewSession, page }
}

describe('session gate: requests', () => {
  it('hands back a normal answer as it is, without renewing', async () => {
    const { gate, state, renewSession, fetchMock, navigations } = setup()
    state.sessionValid = true

    const response = await gate.fetch('/api/media/in-progress')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ items: ['a'] })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(renewSession).not.toHaveBeenCalled()
    expect(navigations).toEqual([])
  })

  it('renews the session on a 401 and asks again', async () => {
    const { gate, renewSession, fetchMock, navigations } = setup()

    const response = await gate.fetch('/api/media/grouped?type=movie')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ items: ['a'] })
    expect(renewSession).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(navigations).toEqual([])
  })

  it('sends to the login page, with the way back, when the session cannot be renewed', async () => {
    const { gate, fetchMock, navigations } = setup({
      renewal: 'signed-out',
      page: { pathname: '/series', search: '?genre=drame&tri=annee' },
    })

    const response = await gate.fetch('/api/series/list')

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual(REFUSED)
    // No point in asking again without a session
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(navigations).toEqual(['/login?redirect=%2Fseries%3Fgenre%3Ddrame%26tri%3Dannee'])
  })

  it('sends to the login page when the second answer is still a 401', async () => {
    const { gate, fetchMock, renewSession, navigations } = setup({ acceptAfterRenewal: false })

    const response = await gate.fetch('/api/favorites?type=movie')

    expect(response.status).toBe(401)
    expect(renewSession).toHaveBeenCalledTimes(1)
    // Asked twice, never a third time
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(navigations).toEqual(['/login?redirect=%2Ffilms'])
  })

  it('leaves the device signed in when the sign-in service cannot be reached', async () => {
    const { gate, fetchMock, navigations } = setup({ renewal: 'unreachable' })

    const response = await gate.fetch('/api/media/in-progress')

    expect(response.status).toBe(401)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(navigations).toEqual([])
  })

  it('treats a renewal that throws as a passing failure', async () => {
    const { gate, navigations } = setup({
      renewal: () => Promise.reject(new Error('network down')),
    })

    const response = await gate.fetch('/api/media/in-progress')

    expect(response.status).toBe(401)
    expect(navigations).toEqual([])
  })

  it('shares one renewal between requests refused at the same moment', async () => {
    let release: (outcome: RenewalOutcome) => void = () => {}
    const { gate, renewSession, fetchMock, navigations } = setup({
      renewal: () => new Promise<RenewalOutcome>(resolve => { release = resolve }),
    })

    const pending = [
      gate.fetch('/api/media/grouped?type=movie'),
      gate.fetch('/api/media/in-progress'),
      gate.fetch('/api/favorites?type=movie'),
      gate.fetch('/api/trailer?tmdb_id=1&type=movie'),
    ]
    // Let the four refusals come back before the renewal answers
    await vi.waitFor(() => expect(renewSession).toHaveBeenCalled())
    await new Promise(resolve => setTimeout(resolve, 0))
    release('renewed')
    const responses = await Promise.all(pending)

    expect(responses.map(r => r.status)).toEqual([200, 200, 200, 200])
    expect(renewSession).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(8)
    expect(navigations).toEqual([])
  })

  it('does not renew again for a refusal that was on its way during the renewal', async () => {
    const { state, navigations } = setup()
    const renewSession = vi.fn(async (): Promise<RenewalOutcome> => {
      state.sessionValid = true
      return 'renewed'
    })
    // The slow request is refused before the renewal, its answer arrives after
    let releaseSlow: (response: Response) => void = () => {}
    let slowSent = false
    const fetchMock = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      if (input === '/api/slow' && !slowSent) {
        slowSent = true
        return new Promise<Response>(resolve => { releaseSlow = resolve })
      }
      return state.sessionValid ? json(200) : json(401, REFUSED)
    })
    const gate = createSessionGate({
      fetch: fetchMock as typeof fetch,
      renewSession,
      location: () => ({ pathname: '/films', search: '' }),
      navigate: url => navigations.push(url),
      wasSentToLoginRecently: () => false,
      rememberSentToLogin: () => {},
    })

    const slow = gate.fetch('/api/slow')
    const fast = await gate.fetch('/api/fast')
    expect(fast.status).toBe(200)
    releaseSlow(json(401, REFUSED))
    const slowResponse = await slow

    expect(slowResponse.status).toBe(200)
    expect(renewSession).toHaveBeenCalledTimes(1)
    expect(navigations).toEqual([])
  })

  it('renews again when the session expires a second time', async () => {
    const { gate, state, renewSession } = setup()

    expect((await gate.fetch('/api/media/in-progress')).status).toBe(200)
    state.sessionValid = false
    expect((await gate.fetch('/api/media/in-progress')).status).toBe(200)

    expect(renewSession).toHaveBeenCalledTimes(2)
  })

  it('sends a POST again exactly as it was', async () => {
    const { gate, calls } = setup()
    const init: RequestInit = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaId: 'm1', position: 1234, duration: 5400 }),
    }

    const response = await gate.fetch('/api/playback-position', init)

    expect(response.status).toBe(200)
    expect(calls).toHaveLength(2)
    expect(calls[1].input).toBe('/api/playback-position')
    expect(calls[1].init).toBe(init)
    expect(calls[1].init?.method).toBe('POST')
    expect(calls[1].init?.body).toBe(calls[0].init?.body)
    expect(calls[1].init?.headers).toEqual({ 'Content-Type': 'application/json' })
  })

  it('sends a Request object again with its body', async () => {
    const { gate, calls } = setup()
    const request = new Request('http://localhost/api/media-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Stalker' }),
    })

    const response = await gate.fetch(request)

    expect(response.status).toBe(200)
    expect(calls).toHaveLength(2)
    const second = calls[1].input as Request
    expect(second.method).toBe('POST')
    expect(await second.json()).toEqual({ title: 'Stalker' })
  })

  it.each([400, 403, 404, 500, 502, 503])('hands back a %i as it is', async status => {
    const { navigations, renewSession } = setup()
    const body = { error: 'boom' }
    const fetchMock = vi.fn(async () => json(status, body))
    const gate = createSessionGate({
      fetch: fetchMock as typeof fetch,
      renewSession,
      location: () => ({ pathname: '/films', search: '' }),
      navigate: url => navigations.push(url),
      wasSentToLoginRecently: () => false,
      rememberSentToLogin: () => {},
    })

    const response = await gate.fetch('/api/media/grouped?type=movie')

    expect(response.status).toBe(status)
    expect(await response.json()).toEqual(body)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(renewSession).not.toHaveBeenCalled()
    expect(navigations).toEqual([])
  })

  it('lets a network failure through to the caller', async () => {
    const { renewSession, navigations } = setup()
    const gate = createSessionGate({
      fetch: (async () => { throw new TypeError('Failed to fetch') }) as typeof fetch,
      renewSession,
      location: () => ({ pathname: '/films', search: '' }),
      navigate: url => navigations.push(url),
      wasSentToLoginRecently: () => false,
      rememberSentToLogin: () => {},
    })

    await expect(gate.fetch('/api/media/in-progress')).rejects.toThrow('Failed to fetch')
    expect(renewSession).not.toHaveBeenCalled()
    expect(navigations).toEqual([])
  })
})

describe('session gate: leaving for the login page', () => {
  it.each(['/login', '/mot-de-passe-oublie', '/choisir-mot-de-passe'])(
    'never leaves from the public page %s',
    async pathname => {
      const { gate, navigations } = setup({
        renewal: 'signed-out',
        page: { pathname, search: '?redirect=%2Ffilms' },
      })

      const response = await gate.fetch('/api/media/in-progress')

      expect(response.status).toBe(401)
      expect(navigations).toEqual([])
      expect(gate.leaveToLogin()).toBe(false)
    }
  )

  it('leaves once even when ten requests fail', async () => {
    const { gate, navigations, renewSession } = setup({ renewal: 'signed-out' })

    const responses = await Promise.all(
      Array.from({ length: 10 }, (_unused, i) => gate.fetch(`/api/route-${i}`))
    )
    // And later ones, after the renewal has been given up
    await gate.fetch('/api/late')

    expect(responses.every(r => r.status === 401)).toBe(true)
    expect(navigations).toEqual(['/login?redirect=%2Ffilms'])
    expect(renewSession.mock.calls.length).toBeLessThanOrEqual(2)
  })

  it('leaves once when ten second tries are refused', async () => {
    const { gate, navigations, renewSession } = setup({ acceptAfterRenewal: false })

    await Promise.all(Array.from({ length: 10 }, (_unused, i) => gate.fetch(`/api/route-${i}`)))

    expect(navigations).toHaveLength(1)
    expect(renewSession).toHaveBeenCalledTimes(1)
  })

  it('does not go back to the login page it was just sent to (no loop across page loads)', async () => {
    // Pages accept the session, API routes refuse it: after one trip to the
    // login page, which sends straight back, the tab must stay where it is
    const { gate, navigations } = setup({ acceptAfterRenewal: false, sentToLoginRecently: true })

    const response = await gate.fetch('/api/media/in-progress')

    expect(response.status).toBe(401)
    expect(navigations).toEqual([])
  })

  it('remembers the trip to the login page', async () => {
    const { gate, state } = setup({ renewal: 'signed-out' })

    await gate.fetch('/api/media/in-progress')

    expect(state.sentToLogin).toBe(true)
  })

  it('uses the page displayed when the refusal came back', async () => {
    // A sign-out makes AuthContext start its own navigation to /login while
    // the renewal is still answering: the way back is the page before that
    const page = { pathname: '/ma-liste', search: '' }
    const navigations: string[] = []
    const gate = createSessionGate({
      fetch: (async () => json(401, REFUSED)) as typeof fetch,
      renewSession: async () => {
        page.pathname = '/login'
        return 'signed-out'
      },
      location: () => ({ pathname: page.pathname, search: page.search }),
      navigate: url => navigations.push(url),
      wasSentToLoginRecently: () => false,
      rememberSentToLogin: () => {},
    })

    await gate.fetch('/api/favorites?type=movie')

    expect(navigations).toEqual(['/login?redirect=%2Fma-liste'])
  })

  it('can be asked directly, as the player does', () => {
    const { gate, navigations } = setup({ page: { pathname: '/films', search: '?play=42' } })

    expect(gate.leaveToLogin()).toBe(true)
    expect(gate.leaveToLogin()).toBe(true)

    expect(navigations).toEqual(['/login?redirect=%2Ffilms%3Fplay%3D42'])
  })
})

describe('session gate: signing out on purpose', () => {
  it('hands the refusals back without renewing or leaving once the sign-out button was used', async () => {
    // The favourites are asked again as soon as the account disappears from
    // the screen: that request is refused, which is expected
    const { gate, state, renewSession, fetchMock, navigations } = setup({ renewal: 'signed-out' })

    gate.sessionEnded()
    const response = await gate.fetch('/api/favorites?type=movie')

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual(REFUSED)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(renewSession).not.toHaveBeenCalled()
    expect(navigations).toEqual([])
    // The next expiry must still be able to send to the login page
    expect(state.sentToLogin).toBe(false)
  })

  it('does not leave when asked directly either', () => {
    const { gate, navigations, state } = setup()

    gate.sessionEnded()

    expect(gate.leaveToLogin()).toBe(false)
    expect(navigations).toEqual([])
    expect(state.sentToLogin).toBe(false)
  })

  it('does not renew for the player either', async () => {
    const { gate, renewSession } = setup()

    gate.sessionEnded()

    expect(await gate.renew()).toBe('signed-out')
    expect(renewSession).not.toHaveBeenCalled()
  })

  it('does not leave when the button is used while a renewal is answering', async () => {
    let release: (outcome: RenewalOutcome) => void = () => {}
    const { gate, renewSession, navigations, fetchMock } = setup({
      renewal: () => new Promise<RenewalOutcome>(resolve => { release = resolve }),
    })

    const pending = gate.fetch('/api/media/in-progress')
    await vi.waitFor(() => expect(renewSession).toHaveBeenCalled())
    gate.sessionEnded()
    release('signed-out')
    const response = await pending

    expect(response.status).toBe(401)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(navigations).toEqual([])
  })

  it('stands down for a sign-out noticed outside a renewal (another tab)', async () => {
    const { gate, renewSession, navigations } = setup({ renewal: 'signed-out' })

    gate.sessionEnded(true)
    const response = await gate.fetch('/api/media/in-progress')

    expect(response.status).toBe(401)
    expect(renewSession).not.toHaveBeenCalled()
    expect(navigations).toEqual([])
  })

  it('still leaves with the way back when the sign-out comes from the renewal itself', async () => {
    // A refused refresh token makes Supabase report a sign-out while the
    // renewal is running: nobody asked for it, the way back is kept
    const { gate, navigations } = setup({
      renewal: async () => {
        gate.sessionEnded(true)
        return 'signed-out'
      },
      page: { pathname: '/series', search: '' },
    })

    const response = await gate.fetch('/api/series/list')

    expect(response.status).toBe(401)
    expect(navigations).toEqual(['/login?redirect=%2Fseries'])
  })

  it('goes back to normal after a sign-in', async () => {
    const { gate, renewSession } = setup()

    gate.sessionEnded()
    gate.sessionStarted()
    const response = await gate.fetch('/api/media/in-progress')

    expect(response.status).toBe(200)
    expect(renewSession).toHaveBeenCalledTimes(1)
  })
})

describe('session gate: the admin screens (ADMIN-6C)', () => {
  const TRANSCODE_PAGE: PageLocation = { pathname: '/admin', search: '?vue=transcodage' }
  const NOT_ADMIN = { error: 'Accès réservé aux administrateurs', authenticated: false }

  /** An admin route that answers `status` with `body` to every request. */
  function adminServer(status: number, body: unknown = { error: 'boom' }) {
    const navigations: string[] = []
    const fetchMock = vi.fn(async () => json(status, body))
    const renewSession = vi.fn(async (): Promise<RenewalOutcome> => 'renewed')
    const gate = createSessionGate({
      fetch: fetchMock as typeof fetch,
      renewSession,
      location: () => TRANSCODE_PAGE,
      navigate: url => navigations.push(url),
      wasSentToLoginRecently: () => false,
      rememberSentToLogin: () => {},
    })
    return { gate, fetchMock, renewSession, navigations }
  }

  it('renews on a 401 to an admin GET, then asks again', async () => {
    const { gate, calls, renewSession, navigations } = setup({ page: TRANSCODE_PAGE })

    const response = await gate.fetch('/api/admin/transcode-queue', { cache: 'no-store', credentials: 'include' })

    expect(response.status).toBe(200)
    expect(renewSession).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(2)
    expect(calls[1].input).toBe('/api/admin/transcode-queue')
    expect(navigations).toEqual([])
  })

  it('sends an admin POST a second time after a 401, with the same body, once', async () => {
    const { gate, calls, renewSession } = setup({ page: TRANSCODE_PAGE })
    const init: RequestInit = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start' }),
    }

    const response = await gate.fetch('/api/transcode', init)

    expect(response.status).toBe(200)
    expect(renewSession).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(2)
    expect(calls.map(call => call.init?.method)).toEqual(['POST', 'POST'])
    expect(calls[1].init?.body).toBe(JSON.stringify({ action: 'start' }))
  })

  it.each(['POST', 'PATCH', 'DELETE'])(
    'never sends a %s again after an answer other than 401: it may have been carried out',
    async method => {
      for (const status of [200, 400, 403, 404, 409, 500, 502, 503, 504]) {
        const { gate, fetchMock, renewSession, navigations } = adminServer(status)

        const response = await gate.fetch('/api/admin/delete-media?id=1', { method, body: '{}' })

        expect(response.status).toBe(status)
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(renewSession).not.toHaveBeenCalled()
        expect(navigations).toEqual([])
      }
    }
  )

  it('never sends a POST again after a network failure: it may have reached the server', async () => {
    const navigations: string[] = []
    const renewSession = vi.fn(async (): Promise<RenewalOutcome> => 'renewed')
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    const gate = createSessionGate({
      fetch: fetchMock as typeof fetch,
      renewSession,
      location: () => TRANSCODE_PAGE,
      navigate: url => navigations.push(url),
      wasSentToLoginRecently: () => false,
      rememberSentToLogin: () => {},
    })

    await expect(gate.fetch('/api/scan', { method: 'POST' })).rejects.toThrow('Failed to fetch')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(renewSession).not.toHaveBeenCalled()
    expect(navigations).toEqual([])
  })

  it('sends a POST a second time only once, even when the second answer is a 401 again', async () => {
    const { gate, calls, navigations } = setup({ page: TRANSCODE_PAGE, acceptAfterRenewal: false })

    const response = await gate.fetch('/api/scan', { method: 'POST' })

    expect(response.status).toBe(401)
    expect(calls).toHaveLength(2)
    expect(navigations).toEqual(['/login?redirect=%2Fadmin%3Fvue%3Dtranscodage'])
  })

  it.each(['GET', 'POST'])('takes a 403 "not an administrator" for what it is on a %s: no renewal, no login page', async method => {
    const { gate, fetchMock, renewSession, navigations } = adminServer(403, NOT_ADMIN)

    const response = await gate.fetch('/api/admin/overview', { method })

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual(NOT_ADMIN)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(renewSession).not.toHaveBeenCalled()
    expect(navigations).toEqual([])
  })

  it('sends to the login page with the admin entry and its parameters as the way back', async () => {
    const { gate, navigations } = setup({ renewal: 'signed-out', page: TRANSCODE_PAGE })

    const response = await gate.fetch('/api/admin/transcode-queue')

    expect(response.status).toBe(401)
    expect(navigations).toEqual(['/login?redirect=%2Fadmin%3Fvue%3Dtranscodage'])
  })

  it('keeps the admin page open when the sign-in service cannot be reached', async () => {
    const { gate, calls, navigations, state } = setup({ renewal: 'unreachable', page: TRANSCODE_PAGE })

    const response = await gate.fetch('/api/transcode', { method: 'POST', body: '{"action":"start"}' })

    expect(response.status).toBe(401)
    expect(calls).toHaveLength(1)
    expect(navigations).toEqual([])
    expect(state.sentToLogin).toBe(false)
  })

  it('does nothing of the kind after the sign-out button of the admin', async () => {
    const { gate, calls, renewSession, navigations } = setup({ renewal: 'signed-out', page: TRANSCODE_PAGE })

    gate.sessionEnded()
    const read = await gate.fetch('/api/admin/transcode-queue')
    const action = await gate.fetch('/api/transcode', { method: 'POST', body: '{"action":"start"}' })

    expect(read.status).toBe(401)
    expect(action.status).toBe(401)
    expect(calls).toHaveLength(2)
    expect(renewSession).not.toHaveBeenCalled()
    expect(navigations).toEqual([])
  })

  it('keeps the path alone when the parameters of the page are too long to carry', async () => {
    const page = { pathname: '/admin', search: `?vue=mediatheque&q=${'x'.repeat(2000)}` }
    const { gate, navigations } = setup({ renewal: 'signed-out', page })

    await gate.fetch('/api/admin/library-search')

    expect(navigations).toEqual(['/login?redirect=%2Fadmin'])
  })
})

describe('session renewal with the Supabase client', () => {
  const session = { access_token: 'new' }
  const passing = { passing: true }
  const isPassingFailure = (error: unknown) => error === passing

  /** A fake auth client. `expired` makes getSession renew by itself, as Supabase does. */
  function fakeAuth(options: {
    expired?: boolean
    getSessionResult?: { data: { session: unknown }; error: unknown }
    refreshResult?: { data: { session: unknown }; error: unknown }
  }) {
    const listeners: Array<(event: string) => void> = []
    const auth = {
      getSession: vi.fn(async () => {
        if (options.getSessionResult) return options.getSessionResult
        if (options.expired) listeners.forEach(listener => listener('TOKEN_REFRESHED'))
        return { data: { session }, error: null }
      }),
      refreshSession: vi.fn(async () => {
        const result = options.refreshResult || { data: { session }, error: null }
        if (result.data.session) listeners.forEach(listener => listener('TOKEN_REFRESHED'))
        return result
      }),
      onAuthStateChange: vi.fn((callback: (event: string) => void) => {
        listeners.push(callback)
      }),
    }
    return auth satisfies SessionAuthClient
  }

  it('exchanges the refresh token once when the access token has expired', async () => {
    const auth = fakeAuth({ expired: true })
    const renew = createSessionRenewer(() => auth, isPassingFailure)

    expect(await renew()).toBe('renewed')
    expect(auth.getSession).toHaveBeenCalledTimes(1)
    expect(auth.refreshSession).not.toHaveBeenCalled()
  })

  it('forces the renewal when the token still looks valid to the device', async () => {
    const auth = fakeAuth({ expired: false })
    const renew = createSessionRenewer(() => auth, isPassingFailure)

    expect(await renew()).toBe('renewed')
    expect(auth.refreshSession).toHaveBeenCalledTimes(1)
  })

  it('listens to the client once, however many renewals', async () => {
    const auth = fakeAuth({ expired: true })
    const renew = createSessionRenewer(() => auth, isPassingFailure)

    await renew()
    await renew()

    expect(auth.onAuthStateChange).toHaveBeenCalledTimes(1)
  })

  it('reports a device that is not signed in', async () => {
    const auth = fakeAuth({ getSessionResult: { data: { session: null }, error: null } })
    const renew = createSessionRenewer(() => auth, isPassingFailure)

    expect(await renew()).toBe('signed-out')
    expect(auth.refreshSession).not.toHaveBeenCalled()
  })

  it('reports a refresh token that is refused', async () => {
    const refused = { message: 'Invalid Refresh Token' }
    const whileLoading = fakeAuth({ getSessionResult: { data: { session: null }, error: refused } })
    const whenForced = fakeAuth({ refreshResult: { data: { session: null }, error: refused } })

    expect(await createSessionRenewer(() => whileLoading, isPassingFailure)()).toBe('signed-out')
    expect(await createSessionRenewer(() => whenForced, isPassingFailure)()).toBe('signed-out')
  })

  it('reports a sign-in service that cannot be reached', async () => {
    const whileLoading = fakeAuth({ getSessionResult: { data: { session: null }, error: passing } })
    const whenForced = fakeAuth({ refreshResult: { data: { session: null }, error: passing } })

    expect(await createSessionRenewer(() => whileLoading, isPassingFailure)()).toBe('unreachable')
    expect(await createSessionRenewer(() => whenForced, isPassingFailure)()).toBe('unreachable')
  })

  it('reports an unexpected error as a passing failure', async () => {
    const auth = fakeAuth({})
    auth.getSession.mockRejectedValueOnce(new Error('lock timeout'))

    expect(await createSessionRenewer(() => auth, isPassingFailure)()).toBe('unreachable')
  })

  it('reports a missing Supabase configuration as a passing failure', async () => {
    expect(await createSessionRenewer(() => null, isPassingFailure)()).toBe('unreachable')
  })
})
