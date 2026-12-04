/**
 * POST /api/auth/set-password
 *
 * Public route behind the "choose your password" page. The one-time token
 * from the email link is only consumed here, when the form is submitted:
 * mail scanners that visit the link load the page but never post the form.
 *
 * Order matters: the password is validated before the token is verified, so
 * a typo in the form does not burn the link. For the same reason, a password
 * found in a known data breach is refused here, before Supabase gets the
 * chance to refuse it once the link is spent.
 */

import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import { allowAttempt, getClientAddress } from '@/lib/rate-limit'
import { isPasswordLinkType, validateNewPassword } from '@/lib/password-rules'
import { checkPwnedPassword } from '@/lib/pwned-password'

export const dynamic = 'force-dynamic'

const MAX_REQUESTS = 10
const WINDOW_MS = 15 * 60 * 1000
const TOKEN_MAX_LENGTH = 512

const INVALID_LINK_MESSAGE =
  'Ce lien a expiré, a déjà été utilisé ou n\'est pas valide. Demandez un nouveau lien.'

function invalidLink(status: number = 400) {
  return NextResponse.json({ error: INVALID_LINK_MESSAGE, code: 'invalid_link' }, { status })
}

export async function POST(request: NextRequest) {
  if (!allowAttempt(`set-password:${getClientAddress(request)}`, MAX_REQUESTS, WINDOW_MS)) {
    return NextResponse.json(
      { error: 'Trop d\'essais. Réessayez dans quelques minutes.', code: 'rate_limited' },
      { status: 429 }
    )
  }

  let body: { tokenHash?: unknown; type?: unknown; password?: unknown; confirmation?: unknown } | null
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Demande invalide.', code: 'invalid_request' }, { status: 400 })
  }

  const tokenHash = typeof body?.tokenHash === 'string' ? body.tokenHash.trim() : ''
  const type = body?.type
  const password = typeof body?.password === 'string' ? body.password : ''
  const confirmation = typeof body?.confirmation === 'string' ? body.confirmation : ''

  if (!tokenHash || tokenHash.length > TOKEN_MAX_LENGTH || !isPasswordLinkType(type)) {
    return invalidLink()
  }

  const passwordError = validateNewPassword(password, confirmation)
  if (passwordError) {
    return NextResponse.json({ error: passwordError, code: 'invalid_password' }, { status: 400 })
  }

  // "unknown" (service down, slow or unreadable) goes through: Supabase has the last word
  if ((await checkPwnedPassword(password)) === 'compromised') {
    return NextResponse.json(
      {
        error: 'Ce mot de passe figure dans une fuite de données connue. Choisissez-en un autre.',
        code: 'compromised_password',
      },
      { status: 400 }
    )
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !supabaseAnonKey) {
    console.error('[AUTH] set-password: Supabase is not configured')
    return NextResponse.json(
      { error: 'Service indisponible. Réessayez plus tard.', code: 'unavailable' },
      { status: 503 }
    )
  }

  try {
    const cookieStore = await cookies()
    // Session cookies written here sign the person in once the password is set
    const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
        },
      },
    })

    const { data, error: verifyError } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
    if (verifyError || !data.session) {
      // Expired, already used or unknown token. Neither the token nor the reason is logged.
      return invalidLink()
    }

    const { error: updateError } = await supabase.auth.updateUser({ password })
    // "same_password": the person typed the password they already had, which is what they asked for
    if (updateError && updateError.code !== 'same_password') {
      console.error('[AUTH] set-password: password refused:', updateError.code ?? updateError.status ?? 'unknown')
      // The token is spent and the password unchanged: do not leave a session behind
      await supabase.auth.signOut({ scope: 'local' })
      return NextResponse.json(
        {
          error: 'Ce mot de passe n\'a pas été accepté et le lien ne peut plus servir. Demandez un nouveau lien, puis choisissez un autre mot de passe.',
          code: 'password_refused',
        },
        { status: 422 }
      )
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[AUTH] set-password: unexpected failure:', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json(
      { error: 'Une erreur est survenue. Réessayez dans un instant.', code: 'server_error' },
      { status: 500 }
    )
  }
}
