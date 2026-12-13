/**
 * POST /api/auth/change-password   { currentPassword, password, confirmation }
 *
 * The password section of the "Paramètres" page. For the signed-in account
 * only: the account and its address come from the session (requireAuth),
 * never from the request.
 *
 * Order:
 * 1. the new pair follows the rules of lib/password-rules.ts and differs from
 *    the current password (nothing counted, nothing asked of Supabase);
 * 2. at most MAX_ATTEMPTS checks of the current password per account every
 *    quarter of an hour, so that a session left open cannot be used to try
 *    passwords one after the other;
 * 3. the current password is checked by signing in with it on a separate
 *    client that keeps nothing; that check session is closed at once;
 * 4. a password found in a known data breach is refused (lib/pwned-password.ts);
 * 5. the password is changed with the browser's own session (its cookies).
 *    Supabase Auth then closes every other session of the account: the other
 *    devices must sign in again, this one stays signed in.
 *
 * Neither password, nor the address, ever reaches the logs: only the account
 * id and Supabase's error code (authErrorForLog without text).
 */

import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'
import { requireAuth, authErrorResponse } from '@/lib/api-auth'
import { allowAttempt } from '@/lib/rate-limit'
import { validateNewPassword } from '@/lib/password-rules'
import { checkPwnedPassword } from '@/lib/pwned-password'
import { AUTH_MESSAGES, authErrorForLog, authErrorMessage } from '@/lib/auth-errors'

export const dynamic = 'force-dynamic'

const MAX_ATTEMPTS = 5
const WINDOW_MS = 15 * 60 * 1000

const NO_STORE = { 'Cache-Control': 'no-store' }

function refuse(message: string, code: string, status: number) {
  return NextResponse.json({ error: message, code }, { status, headers: NO_STORE })
}

/** Status of an Auth refusal once turned into French: never a 200, never Supabase's own. */
function statusFor(message: string): number {
  if (message === AUTH_MESSAGES.rateLimited) return 429
  if (message === AUTH_MESSAGES.sessionExpired) return 401
  if (message === AUTH_MESSAGES.reauthenticationNeeded) return 403
  if (message === AUTH_MESSAGES.unavailable || message === AUTH_MESSAGES.network) return 503
  if (message === AUTH_MESSAGES.generic) return 500
  return 400
}

type CurrentPasswordCheck = 'right' | 'wrong' | { refusal: unknown }

/**
 * Signs in with the current password on a client of its own (nothing stored,
 * no cookie written), then closes that session. Only this route's check
 * uses it: the browser's session is not touched.
 */
async function checkCurrentPassword(
  supabaseUrl: string,
  supabaseAnonKey: string,
  userId: string,
  email: string,
  currentPassword: string
): Promise<CurrentPasswordCheck> {
  const checker = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data, error } = await checker.auth.signInWithPassword({ email, password: currentPassword })
  if (error) {
    return authErrorMessage(error) === AUTH_MESSAGES.invalidCredentials ? 'wrong' : { refusal: error }
  }

  // Close the check session right away; a failure here leaves a session nobody holds
  const { error: signOutError } = await checker.auth.signOut({ scope: 'local' })
  if (signOutError) {
    console.warn(`[AUTH] change-password: check session not closed: account=${userId} ${authErrorForLog(signOutError, { withText: false })}`)
  }

  // Never expected: the address of the session belongs to another account
  return data.user?.id === userId ? 'right' : 'wrong'
}

export async function POST(request: NextRequest) {
  const { user, error: authError } = await requireAuth(request)
  if (authError || !user) return authErrorResponse(authError || 'Non authentifié')

  const body = (await request.json().catch(() => null)) as
    | { currentPassword?: unknown; password?: unknown; confirmation?: unknown }
    | null
  const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : ''
  const password = typeof body?.password === 'string' ? body.password : ''
  const confirmation = typeof body?.confirmation === 'string' ? body.confirmation : ''

  if (!currentPassword) {
    return refuse(AUTH_MESSAGES.currentPasswordMissing, 'current_password_missing', 400)
  }
  const passwordError = validateNewPassword(password, confirmation)
  if (passwordError) return refuse(passwordError, 'invalid_password', 400)
  if (password === currentPassword) return refuse(AUTH_MESSAGES.samePassword, 'same_password', 400)

  if (!allowAttempt(`change-password:${user.id}`, MAX_ATTEMPTS, WINDOW_MS)) {
    console.warn(`[AUTH] change-password: too many attempts: account=${user.id}`)
    return refuse(AUTH_MESSAGES.tooManyPasswordAttempts, 'rate_limited', 429)
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !supabaseAnonKey || !user.email) {
    console.error('[AUTH] change-password: Supabase is not configured or the account has no address')
    return refuse(AUTH_MESSAGES.unavailable, 'unavailable', 503)
  }

  try {
    const check = await checkCurrentPassword(supabaseUrl, supabaseAnonKey, user.id, user.email, currentPassword)
    if (check === 'wrong') {
      console.warn(`[AUTH] change-password: wrong current password: account=${user.id}`)
      return refuse(AUTH_MESSAGES.currentPasswordWrong, 'wrong_password', 400)
    }
    if (check !== 'right') {
      console.error(`[AUTH] change-password: check refused: account=${user.id} ${authErrorForLog(check.refusal, { withText: false })}`)
      const message = authErrorMessage(check.refusal)
      return refuse(message, 'check_failed', statusFor(message))
    }

    // "unknown" (service down, slow or unreadable) goes through: Supabase has the last word
    if ((await checkPwnedPassword(password)) === 'compromised') {
      return refuse(AUTH_MESSAGES.compromisedPassword, 'compromised_password', 400)
    }

    const cookieStore = await cookies()
    // The browser's own session: Supabase keeps it and closes the account's other sessions
    const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          // A session renewed on the way is handed back to the browser
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
        },
      },
    })

    const { data: sessionData } = await supabase.auth.getSession()
    if (sessionData.session?.user.id !== user.id) {
      return refuse(AUTH_MESSAGES.sessionExpired, 'session_expired', 401)
    }

    const { error: updateError } = await supabase.auth.updateUser({ password })
    if (updateError) {
      console.error(`[AUTH] change-password: password refused: account=${user.id} ${authErrorForLog(updateError, { withText: false })}`)
      const message = authErrorMessage(updateError)
      return refuse(message, 'password_refused', statusFor(message))
    }

    console.log(`[AUTH] password changed, other sessions closed: account=${user.id}`)
    return NextResponse.json({ success: true }, { headers: NO_STORE })
  } catch (error) {
    console.error(`[AUTH] change-password: unexpected failure: account=${user.id} ${authErrorForLog(error, { withText: false })}`)
    return refuse(AUTH_MESSAGES.generic, 'server_error', 500)
  }
}
