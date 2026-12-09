import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { loginUrlFor } from '@/lib/safe-redirect'

// Public pages (no session required), matched exactly
const publicRoutes = new Set([
  '/login',
  // "Forgot password" form: by definition used by someone who cannot sign in
  '/mot-de-passe-oublie',
  // Landing page of the reset and invitation email links
  '/choisir-mot-de-passe',
  // Unsubscribe link of LEON's emails: nothing changes until its button is pressed
  '/desabonnement',
])

// Routes admin (nécessitent le rôle admin)
const adminRoutes = ['/admin', '/api/admin']

// Liste des emails admin (depuis variable d'environnement)
// Format: "email1@example.com,email2@example.com"
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map(email => email.trim().toLowerCase())
  .filter(Boolean)

type SessionCookie = { name: string; value: string; options: CookieOptions }

export async function middleware(req: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  // Without the Supabase settings the middleware lets everything through (degraded mode)
  if (!supabaseUrl || !supabaseAnonKey) {
    console.warn('[AUTH] Supabase variables are not set, middleware disabled')
    return NextResponse.next({ request: { headers: req.headers } })
  }

  // The session lives in one cookie, or in several once it is too large for
  // one (sb-<ref>-auth-token.0, .1, ...). When it is renewed, @supabase/ssr
  // hands over the whole set at once: every new fragment, and the removal of
  // the fragments no longer used. They are kept here until the outcome is
  // known, then written on whichever response goes out. A response rebuilt for
  // each cookie would only carry the last one.
  const sessionCookies = new Map<string, SessionCookie>()

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return req.cookies.getAll()
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(cookie => sessionCookies.set(cookie.name, cookie))
      },
    },
  })

  // Reads the session from the cookies, without a network call while the
  // access token is valid. Once it has expired (or is about to, within 90
  // seconds), the refresh token is exchanged for a new session: one call.
  const { data: { session } } = await supabase.auth.getSession()

  // Only a session that was renewed is written back. When there is none (no
  // cookie, renewal refused, Supabase unreachable) the cookies of the browser
  // are left as they are: a passing failure must not sign a device out.
  const renewedCookies = session ? Array.from(sessionCookies.values()) : []

  // Every response that leaves must carry the renewed session: the old
  // refresh token is already spent
  const withSession = (response: NextResponse): NextResponse => {
    renewedCookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
    return response
  }

  const next = (): NextResponse => {
    // The rest of this request (route handlers, server components) reads the
    // renewed session too, not the expired one the browser sent
    renewedCookies.forEach(({ name, value }) => {
      if (value) {
        req.cookies.set(name, value)
      } else {
        req.cookies.delete(name)
      }
    })
    return withSession(NextResponse.next({ request: { headers: req.headers } }))
  }

  const pathname = req.nextUrl.pathname
  const isApiRoute = pathname.startsWith('/api/')

  if (publicRoutes.has(pathname)) {
    // Already signed in: the login page sends to the catalogue. The password
    // pages stay reachable, an email link must work on a device where
    // someone is signed in.
    if (session && pathname === '/login') {
      return withSession(NextResponse.redirect(new URL('/films', req.url)))
    }
    return next()
  }

  if (!session) {
    // An API caller cannot follow a redirect to a page: it gets a plain refusal
    if (isApiRoute) {
      return NextResponse.json({ error: 'Non authentifié', authenticated: false }, { status: 401 })
    }
    // The way back keeps the query string (/admin?vue=transcodage), checked
    // by lib/safe-redirect.ts: a path inside LEON only, of reasonable length
    return NextResponse.redirect(new URL(loginUrlFor(pathname, req.nextUrl.search), req.url))
  }

  if (adminRoutes.some(route => pathname.startsWith(route))) {
    const userEmail = session.user?.email?.toLowerCase()
    const isAdmin = userEmail && ADMIN_EMAILS.includes(userEmail)

    if (!isAdmin) {
      if (isApiRoute) {
        return withSession(NextResponse.json({ error: 'Accès non autorisé' }, { status: 403 }))
      }
      return withSession(NextResponse.redirect(new URL('/films', req.url)))
    }
  }

  return next()
}

export const config = {
  matcher: [
    /*
     * Match:
     * - Toutes les pages (sauf static)
     * - /api/admin/* (routes admin protégées)
     * Note: /api/* est exclu sauf /api/admin/*
     */
    '/((?!_next/static|_next/image|favicon.ico|public|placeholder|api(?!/admin)).*)',
  ],
}

