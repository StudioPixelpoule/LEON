/**
 * PUT /api/account/digest   { subscribed: boolean }
 *
 * Turns the Friday digest on or off for the signed-in account (the session's
 * account, never one named in the request): the same change as the
 * unsubscribe link of the email (email_preferences.weekly_digest). The row
 * is created when the account has none. See lib/email/preferences.ts.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, authErrorResponse } from '@/lib/api-auth'
import { setDigestForAccount } from '@/lib/email/preferences'
import { ACCOUNT_MESSAGES } from '@/lib/account-settings'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

export async function PUT(request: NextRequest) {
  const { user, error: authError } = await requireAuth(request)
  if (authError || !user) return authErrorResponse(authError || 'Non authentifié')

  const body = (await request.json().catch(() => null)) as { subscribed?: unknown } | null
  if (typeof body?.subscribed !== 'boolean') {
    return NextResponse.json(
      { error: ACCOUNT_MESSAGES.invalidRequest, code: 'invalid_request' },
      { status: 400, headers: NO_STORE }
    )
  }

  const answer = await setDigestForAccount(user.id, body.subscribed)
  if (answer.status !== 'ok') {
    return NextResponse.json(
      { error: ACCOUNT_MESSAGES.unavailable, code: 'unavailable' },
      { status: 503, headers: NO_STORE }
    )
  }
  return NextResponse.json({ weeklyDigest: answer.value }, { headers: NO_STORE })
}
