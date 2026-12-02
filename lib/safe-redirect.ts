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
 * The value if it is a path inside LEON, null otherwise.
 *
 * Accepted: a single leading "/" followed by anything a path, a query and a
 * fragment may hold. Refused: another site ("https://...", "//host"), a
 * scheme ("javascript:..."), a backslash anywhere (browsers read "/\host" as
 * "//host"), and control characters (browsers drop tabs and line breaks
 * while parsing, which turns "/<tab>/host" into "//host").
 */
export function safeRedirectPath(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.length === 0) return null
  if (value.charAt(0) !== '/') return null
  if (value.charAt(1) === '/') return null
  if (value.indexOf('\\') !== -1) return null
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return null
  }
  return value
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

/** Address of the login page that brings back to the given page afterwards. */
export function loginUrlFor(pathname: string, search: string): string {
  const target = safeRedirectPath(pathname + search)
  return target ? `/login?redirect=${encodeURIComponent(target)}` : '/login'
}
