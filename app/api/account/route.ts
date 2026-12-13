/**
 * GET /api/account
 *
 * What the "Paramètres" page (/parametres) shows of the signed-in account:
 * its display name, its address (read only) and whether it receives the
 * Friday digest. The account always comes from the session (requireAuth),
 * never from the request. Nothing here is logged but the account id.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, authErrorResponse } from '@/lib/api-auth'
import { loadDisplayName } from '@/lib/email/recipients'
import { getDigestPreference } from '@/lib/email/preferences'
import type { AccountSettings } from '@/lib/account-settings'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(request: NextRequest) {
  const { user, error } = await requireAuth(request)
  if (error || !user) return authErrorResponse(error || 'Non authentifié')

  const [displayName, digest] = await Promise.all([
    loadDisplayName(user.id),
    getDigestPreference(user.id),
  ])

  const settings: AccountSettings = {
    displayName,
    email: user.email,
    // Unreadable for now: the page shows the switch as unavailable rather than guess
    weeklyDigest: digest.status === 'ok' ? digest.value.subscribed : null,
  }
  return NextResponse.json(settings, { headers: NO_STORE })
}
