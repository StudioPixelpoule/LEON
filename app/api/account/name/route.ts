/**
 * PUT /api/account/name   { displayName }
 *
 * Changes the display name of the signed-in account (the session's account,
 * never one named in the request). 1 to 40 characters once the spaces around
 * and the runs of spaces inside are removed (lib/account-settings.ts).
 *
 * Written in both places that hold a name: profiles.display_name (the Friday
 * digest greets with it) and the account's user_metadata.display_name (the
 * site header, the admin, the media requests). Both writes can be repeated:
 * after a failure the page simply sends the name again.
 *
 * The name itself is never logged.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, authErrorResponse } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'
import { ACCOUNT_MESSAGES, checkDisplayName } from '@/lib/account-settings'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

function unavailable() {
  return NextResponse.json(
    { error: ACCOUNT_MESSAGES.unavailable, code: 'unavailable' },
    { status: 503, headers: NO_STORE }
  )
}

export async function PUT(request: NextRequest) {
  const { user, error: authError } = await requireAuth(request)
  if (authError || !user) return authErrorResponse(authError || 'Non authentifié')

  const body = (await request.json().catch(() => null)) as { displayName?: unknown } | null
  const check = checkDisplayName(body?.displayName)
  if (!check.ok) {
    return NextResponse.json({ error: check.error, code: 'invalid_name' }, { status: 400, headers: NO_STORE })
  }

  try {
    const supabase = createSupabaseAdmin()

    // The profile row may not exist yet: insert it, or change its name only
    const { error: profileError } = await supabase
      .from('profiles')
      .upsert({ id: user.id, display_name: check.name }, { onConflict: 'id' })
    if (profileError) {
      console.error(`[DB] account name: profile not written: account=${user.id} code=${profileError.code ?? 'unknown'}`)
      return unavailable()
    }

    // Supabase merges user_metadata: the other keys of the account stay as they are
    const { error: accountError } = await supabase.auth.admin.updateUserById(user.id, {
      user_metadata: { display_name: check.name },
    })
    if (accountError) {
      console.error(`[AUTH] account name: account not updated: account=${user.id} code=${accountError.code ?? accountError.name ?? 'unknown'}`)
      return unavailable()
    }

    console.log(`[API] account name changed: account=${user.id}`)
    return NextResponse.json({ displayName: check.name }, { headers: NO_STORE })
  } catch (error) {
    console.error(`[API] account name: unexpected failure: account=${user.id} ${error instanceof Error ? error.name : 'unknown'}`)
    return unavailable()
  }
}
