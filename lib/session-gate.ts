/**
 * What the browser does when LEON refuses a request because the session has
 * expired (HTTP 401).
 *
 * Only pages go through the middleware, which renews the session. The API
 * routes check the access token themselves and answer 401 once it has
 * expired. A screen that takes this answer for "nothing to show" displays an
 * empty catalogue until the page is reloaded. Instead:
 * - the session is renewed, once, however many requests were refused at the
 *   same moment;
 * - the request is sent again, once;
 * - if the session cannot be renewed, or the second answer is still a
 *   refusal, the browser goes to the login page, which brings back to the
 *   page that was left.
 *
 * Sending a request twice is safe only because of what a 401 means: LEON's
 * routes check the session first (the middleware for /api/admin, then
 * requireAuth or requireAdmin in the route), so a 401 says the request was
 * refused before anything was done. A request that changes something (POST,
 * PATCH, DELETE) is therefore sent a second time after a 401 and after
 * nothing else: not after another error status, which may come after the
 * change was made, and not after a network failure, where the request may
 * have reached the server. A route must never answer 401 for anything but a
 * missing or refused session (an outside service's 401 is answered as 502).
 * A body given as a stream cannot be sent twice; LEON's screens send JSON
 * text, which can.
 *
 * This file holds the logic only: everything it touches (network, session,
 * address bar) is handed over, so it runs in tests as it is. The browser
 * wiring is in lib/session-client.ts.
 */

import { isPublicPath, loginUrlFor } from './safe-redirect'

export type RenewalOutcome =
  /** A new session is in place: asking again is worth it. */
  | 'renewed'
  /** There is no session any more (never signed in, revoked, refresh token spent). */
  | 'signed-out'
  /**
   * The answer is unknown: the sign-in service could not be reached. The
   * session may well be fine, so nobody is sent to the login page for this.
   */
  | 'unreachable'

export interface PageLocation {
  pathname: string
  search: string
}

export interface SessionGateDeps {
  fetch: typeof fetch
  /** Renews the session with the sign-in service. One call per renewal. */
  renewSession: () => Promise<RenewalOutcome>
  /** The page currently displayed. */
  location: () => PageLocation
  /** Leaves the current page for the given address (full page load). */
  navigate: (url: string) => void
  /**
   * True when this browser tab was already sent to the login page a moment
   * ago and nobody has signed in since. Survives page loads: it is what stops
   * a loop when the pages accept a session that the API routes refuse.
   */
  wasSentToLoginRecently: () => boolean
  /** Remembers that this tab is being sent to the login page. */
  rememberSentToLogin: () => void
}

export interface SessionGate {
  /** Same signature as fetch, for requests to LEON's own routes. */
  fetch: typeof fetch
  /** Renews the session. Calls made while one is running share its outcome. */
  renew: () => Promise<RenewalOutcome>
  /**
   * Sends to the login page, with the way back to `from` (the current page
   * by default). At most once, and never from a public page. Returns whether
   * the browser is leaving.
   */
  leaveToLogin: (from?: PageLocation) => boolean
  /**
   * The session was ended on purpose (the "sign out" button, here or in
   * another tab). Refusals are expected from now on: they are handed back as
   * they are, nothing is renewed and nobody is sent to the login page by
   * this gate. Whoever ended the session takes the browser there.
   *
   * `noticed` is for a sign-out reported by the Supabase client rather than
   * asked for by the caller: while a renewal is running it is the renewal's
   * own doing (the refresh token was refused), not on purpose, and ignored.
   */
  sessionEnded: (noticed?: boolean) => void
  /** Someone signed in: back to normal. */
  sessionStarted: () => void
}

export function createSessionGate(deps: SessionGateDeps): SessionGate {
  let renewalInFlight: Promise<RenewalOutcome> | null = null
  let renewing = false
  /** Renewals that succeeded since the page was loaded. */
  let renewalsDone = 0
  let leaving = false
  /** True between a sign-out on purpose and the next sign-in. */
  let endedOnPurpose = false

  const renew = (): Promise<RenewalOutcome> => {
    if (endedOnPurpose) return Promise.resolve<RenewalOutcome>('signed-out')
    if (renewalInFlight) return renewalInFlight
    // Set before the renewal starts: it may report a sign-out straight away
    renewing = true
    const running = Promise.resolve()
      .then(() => deps.renewSession())
      .catch((): RenewalOutcome => 'unreachable')
      .then(outcome => {
        if (outcome === 'renewed') renewalsDone++
        renewalInFlight = null
        renewing = false
        return outcome
      })
    renewalInFlight = running
    return running
  }

  const leaveToLogin = (from?: PageLocation): boolean => {
    if (leaving) return true
    if (endedOnPurpose) return false
    const page = from || deps.location()
    if (isPublicPath(page.pathname)) return false
    if (deps.wasSentToLoginRecently()) return false
    leaving = true
    deps.rememberSentToLogin()
    deps.navigate(loginUrlFor(page.pathname, page.search))
    return true
  }

  const gatedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // A Request object can only be sent once: keep a copy for the second try
    const isRequest = typeof Request !== 'undefined' && input instanceof Request
    const secondInput = isRequest ? (input as Request).clone() : input

    const renewalsBefore = renewalsDone
    // A network failure is thrown to the caller as it is: the request may
    // have been carried out, it is never sent again from here
    const first = await deps.fetch(input, init)
    // Only an explicit 401 proves that nothing was done (see the top of the file)
    if (first.status !== 401) return first
    // Signed out on purpose: the refusal is the expected answer
    if (endedOnPurpose) return first

    // The page as it is now: by the time the renewal answers, something else
    // may have started a navigation
    const page = deps.location()

    // A renewal that ended while this request was on its way already put a
    // new session in place: no need for another one
    const outcome = renewalsDone > renewalsBefore ? 'renewed' : await renew()

    // The sign-out button may have been used while the renewal was answering
    if (outcome === 'unreachable' || endedOnPurpose) return first
    if (outcome === 'signed-out') {
      leaveToLogin(page)
      return first
    }

    const second = await deps.fetch(secondInput, init)
    if (second.status === 401) leaveToLogin(page)
    return second
  }

  const sessionEnded = (noticed?: boolean): void => {
    if (noticed && renewing) return
    endedOnPurpose = true
  }

  const sessionStarted = (): void => {
    endedOnPurpose = false
  }

  return { fetch: gatedFetch, renew, leaveToLogin, sessionEnded, sessionStarted }
}

/** The part of the Supabase auth client the renewal needs. */
export interface SessionAuthClient {
  getSession: () => Promise<{ data: { session: unknown }; error: unknown }>
  refreshSession: () => Promise<{ data: { session: unknown }; error: unknown }>
  onAuthStateChange: (callback: (event: string) => void) => unknown
}

/**
 * Builds the renewal on top of the Supabase browser client.
 *
 * `getSession()` renews the session by itself when it reads an access token
 * that has expired, which is the usual case. It does nothing when the token
 * still looks valid to this device (a television whose clock is late, a token
 * the server no longer accepts): `refreshSession()` then forces the renewal.
 * The TOKEN_REFRESHED event tells which of the two happened, so that the
 * refresh token is exchanged once, not twice.
 *
 * @param getAuth the auth client, or null when Supabase is not configured
 * @param isPassingFailure true for an error that says nothing about the
 *   session (network down, sign-in service unavailable)
 */
export function createSessionRenewer(
  getAuth: () => SessionAuthClient | null,
  isPassingFailure: (error: unknown) => boolean
): () => Promise<RenewalOutcome> {
  let listening = false
  let refreshesSeen = 0

  const outcomeOfFailure = (error: unknown): RenewalOutcome =>
    error && isPassingFailure(error) ? 'unreachable' : 'signed-out'

  return async () => {
    const auth = getAuth()
    if (!auth) return 'unreachable'

    if (!listening) {
      listening = true
      auth.onAuthStateChange(event => {
        if (event === 'TOKEN_REFRESHED') refreshesSeen++
      })
    }

    try {
      const refreshesBefore = refreshesSeen
      const loaded = await auth.getSession()
      if (!loaded.data.session) return outcomeOfFailure(loaded.error)
      if (refreshesSeen > refreshesBefore) return 'renewed'

      const forced = await auth.refreshSession()
      return forced.data.session ? 'renewed' : outcomeOfFailure(forced.error)
    } catch {
      // Anything thrown here is not an answer about the session
      return 'unreachable'
    }
  }
}
