/**
 * POST /api/admin/invitations
 *
 * Admin only (checked by the middleware, then again here). Sends a Supabase
 * invitation email with the service-role client:
 *   { email, firstName? }  invites a new person
 *   { userId }             sends the invitation again to someone who has not
 *                          accepted it yet
 *
 * The email link is built by the template from the Site URL and lands on
 * /choisir-mot-de-passe with type=invite. No address is ever logged.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, authErrorResponse } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'
import { allowAttempt } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const MAX_INVITATIONS = 10
const WINDOW_MS = 15 * 60 * 1000
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const EMAIL_MAX_LENGTH = 254
const FIRST_NAME_MAX_LENGTH = 50
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const ALREADY_ACTIVE_MESSAGE = 'Cette adresse a déjà un compte actif. Aucune invitation n\'a été envoyée.'

interface AuthFailure {
  code?: string
  status?: number
}

function failure(error: string, code: string, status: number) {
  return NextResponse.json({ success: false, error, code }, { status })
}

/** Turn a Supabase Auth refusal into an answer for the admin. Only the error code is logged. */
function sendRefused(error: AuthFailure) {
  if (error.code === 'email_exists') {
    return failure(ALREADY_ACTIVE_MESSAGE, 'already_active', 409)
  }
  if (error.code === 'over_email_send_rate_limit' || error.status === 429) {
    return failure(
      'Trop de courriels envoyés en peu de temps. Réessayez dans quelques minutes.',
      'rate_limited',
      429
    )
  }
  if (error.code === 'email_address_invalid' || error.code === 'validation_failed') {
    return failure('Adresse courriel invalide.', 'invalid_email', 400)
  }
  console.error('[ADMIN] invitation: send refused:', error.code ?? error.status ?? 'unknown')
  return failure(
    'L\'invitation n\'a pas pu être envoyée. Réessayez dans un instant.',
    'send_failed',
    502
  )
}

export async function POST(request: NextRequest) {
  const { user: admin, error: authError, status: authStatus } = await requireAdmin(request)
  if (authError || !admin) {
    return authErrorResponse(authError || 'Accès refusé', authStatus ?? 403)
  }

  if (!allowAttempt(`invitation:${admin.id}`, MAX_INVITATIONS, WINDOW_MS)) {
    return failure('Trop d\'invitations en peu de temps. Réessayez dans quelques minutes.', 'rate_limited', 429)
  }

  let body: { email?: unknown; firstName?: unknown; userId?: unknown } | null
  try {
    body = await request.json()
  } catch {
    return failure('Demande invalide.', 'invalid_request', 400)
  }

  try {
    const supabase = createSupabaseAdmin()

    // Send again: the address comes from the account, never from the browser
    if (body?.userId !== undefined) {
      const userId = typeof body.userId === 'string' ? body.userId : ''
      if (!UUID_PATTERN.test(userId)) {
        return failure('Demande invalide.', 'invalid_request', 400)
      }

      const { data: found, error: findError } = await supabase.auth.admin.getUserById(userId)
      if (findError || !found?.user?.email) {
        return failure('Cette personne est introuvable.', 'not_found', 404)
      }
      if (found.user.email_confirmed_at) {
        return failure(
          'Cette personne a déjà choisi son mot de passe. Aucune invitation n\'a été envoyée.',
          'already_active',
          409
        )
      }

      const { error } = await supabase.auth.admin.inviteUserByEmail(found.user.email)
      if (error) return sendRefused(error)

      console.log(`[ADMIN] invitation sent again: user=${userId}`)
      return NextResponse.json({ success: true, message: 'Invitation renvoyée.' })
    }

    const address = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    if (!address || address.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(address)) {
      return failure('Adresse courriel invalide.', 'invalid_email', 400)
    }

    const rawFirstName = body?.firstName
    if (rawFirstName !== undefined && rawFirstName !== null && typeof rawFirstName !== 'string') {
      return failure('Demande invalide.', 'invalid_request', 400)
    }
    const firstName = typeof rawFirstName === 'string' ? rawFirstName.trim() : ''
    if (firstName.length > FIRST_NAME_MAX_LENGTH) {
      return failure(`Le prénom est trop long (${FIRST_NAME_MAX_LENGTH} caractères au plus).`, 'invalid_first_name', 400)
    }

    // Same metadata as the former sign-up form. The database trigger on
    // auth.users copies it into the profiles table.
    const displayName = firstName || address.split('@')[0]

    // No redirectTo: the email template builds its link from the Site URL.
    // Supabase answers "email_exists" for an account that is already active,
    // and sends a fresh link to one that is still waiting.
    const { data, error } = await supabase.auth.admin.inviteUserByEmail(address, {
      data: { display_name: displayName },
    })
    if (error) return sendRefused(error)

    console.log(`[ADMIN] invitation sent: user=${data.user?.id ?? 'unknown'}`)
    return NextResponse.json({ success: true, message: 'Invitation envoyée.' })
  } catch (error) {
    console.error('[ADMIN] invitation: unexpected failure:', error instanceof Error ? error.name : 'unknown')
    return failure('Une erreur est survenue. Réessayez dans un instant.', 'server_error', 500)
  }
}
