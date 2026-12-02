/**
 * Browser side of lib/session-gate.ts: the one way through for requests from
 * the screens to LEON's own routes.
 *
 *   import { sessionFetch } from '@/lib/session-client'
 *   const response = await sessionFetch('/api/media/in-progress')
 *
 * Not for the admin screens, the public password pages, or anything that
 * runs on the server.
 */

import { createBrowserClient } from '@supabase/ssr'
import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import {
  createSessionGate,
  createSessionRenewer,
  type PageLocation,
  type RenewalOutcome,
  type SessionAuthClient,
} from './session-gate'

/** sessionStorage key: when this tab was last sent to the login page. */
const SENT_TO_LOGIN_KEY = 'leon:sent-to-login-at'
/** No second trip to the login page within this delay, unless someone signed in. */
const SENT_TO_LOGIN_QUIET_MS = 5 * 60 * 1000

function getAuthClient(): SessionAuthClient | null {
  if (typeof window === 'undefined') return null
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !supabaseAnonKey) return null
  // In the browser this is one shared client: the same one as AuthContext,
  // reading and writing the same session cookies
  return createBrowserClient(supabaseUrl, supabaseAnonKey).auth
}

function wasSentToLoginRecently(): boolean {
  try {
    const sentAt = Number(window.sessionStorage.getItem(SENT_TO_LOGIN_KEY))
    return sentAt > 0 && Date.now() - sentAt < SENT_TO_LOGIN_QUIET_MS
  } catch {
    // Storage refused (private mode, old browser): the in-memory guard remains
    return false
  }
}

function rememberSentToLogin(): void {
  try {
    window.sessionStorage.setItem(SENT_TO_LOGIN_KEY, String(Date.now()))
  } catch {
    // Same as above
  }
}

/** To call after a successful sign-in: the next expiry may send to the login page again. */
export function forgetSentToLogin(): void {
  try {
    window.sessionStorage.removeItem(SENT_TO_LOGIN_KEY)
  } catch {
    // Same as above
  }
}

const gate = createSessionGate({
  // Looked up at each call: `fetch` must be called on the window
  fetch: (input, init) => fetch(input, init),
  renewSession: createSessionRenewer(getAuthClient, isAuthRetryableFetchError),
  location: () => ({ pathname: window.location.pathname, search: window.location.search }),
  navigate: url => window.location.assign(url),
  wasSentToLoginRecently,
  rememberSentToLogin,
})

/** fetch for LEON's own routes: renews an expired session and asks again. */
export const sessionFetch: typeof fetch = gate.fetch

/** Renews the session (shared with the requests being renewed at that moment). */
export function renewSession(): Promise<RenewalOutcome> {
  return gate.renew()
}

/** Sends to the login page with the way back. Returns whether the browser is leaving. */
export function leaveToLogin(from?: PageLocation): boolean {
  return gate.leaveToLogin(from)
}
