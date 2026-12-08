/**
 * Where to send someone around the login page.
 *
 * The login page receives the page to come back to in its `redirect`
 * parameter. That value comes from the address bar, so anyone can craft it:
 * it is only followed when it is a path inside LEON.
 *
 * Pure functions only: no browser API, usable on the server and in tests.
 */

/** Pages that work without a session. Same list as middleware.ts. */
export const PUBLIC_PATHS: readonly string[] = [
  '/login',
  '/mot-de-passe-oublie',
  '/choisir-mot-de-passe',
]

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.indexOf(pathname) !== -1
}

/**
 * Longest way back accepted, path and query together. Far above any address
 * LEON builds itself (/admin?vue=transcodage, a search on a catalogue page):
 * anything longer is not worth carrying through the login page.
 */
export const MAX_REDIRECT_LENGTH = 1024

/**
 * The value if it is a path inside LEON, null otherwise.
 *
 * Accepted: a single leading "/" followed by anything a path, a query and a
 * fragment may hold. Refused: another site ("https://...", "//host"), a
 * scheme ("javascript:..."), a backslash anywhere (browsers read "/\host" as
 * "//host"), control characters (browsers drop tabs and line breaks while
 * parsing, which turns "/<tab>/host" into "//host"), a path that becomes
 * "//host" once its dot segments are resolved ("/..//host", "/%2e%2e//host"),
 * and anything longer than MAX_REDIRECT_LENGTH.
 */
export function safeRedirectPath(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.length === 0) return null
  if (value.length > MAX_REDIRECT_LENGTH) return null
  if (value.charAt(0) !== '/') return null
  if (value.charAt(1) === '/') return null
  if (value.indexOf('\\') !== -1) return null
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return null
  }
  if (resolvesOutsideRoot(value)) return null
  return value
}

/** Base used to resolve a path the way a browser would, without a browser. */
const RESOLVE_BASE = 'http://leon.invalid'

/**
 * True when a browser would read the path as another site, or as a path
 * starting with "//" (which, written back into an address, is another site).
 */
function resolvesOutsideRoot(path: string): boolean {
  if (typeof URL !== 'function') return false
  try {
    const resolved = new URL(path, RESOLVE_BASE)
    return resolved.origin !== RESOLVE_BASE || resolved.pathname.startsWith('//')
  } catch {
    return true
  }
}

/**
 * Where to go after a successful sign-in, from the query string of the
 * login page ("?redirect=%2Fseries"). The home page when there is nothing
 * usable.
 */
export function postLoginDestination(search: string): string {
  const match = /[?&]redirect=([^&#]*)/.exec(search)
  if (!match) return '/'
  let decoded: string
  try {
    decoded = decodeURIComponent(match[1].replace(/\+/g, ' '))
  } catch {
    return '/'
  }
  return safeRedirectPath(decoded) || '/'
}

/**
 * Address of the login page that brings back to the given page afterwards,
 * with its query string ("/admin?vue=transcodage"). The fragment is not part
 * of it: the server never sees it.
 *
 * Used by the middleware (a page asked for without a session) and by the
 * browser (lib/session-gate.ts). When the query string makes the way back
 * unusable (too long), the path alone is kept; when the path itself is
 * unusable, the login page brings back to the home page.
 *
 * @param search the query string, with its leading "?", or ""
 */
export function loginUrlFor(pathname: string, search: string): string {
  const target = safeRedirectPath(pathname + search) || safeRedirectPath(pathname)
  return target ? `/login?redirect=${encodeURIComponent(target)}` : '/login'
}
