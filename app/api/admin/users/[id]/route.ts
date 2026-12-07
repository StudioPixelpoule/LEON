/**
 * API Route: one account, seen from the admin (ADMIN-5, écran Personnes)
 *
 * GET    /api/admin/users/[id]                  preview, no effect: display
 *        name, account activated or not, and how many favourites, playback
 *        positions, history lines and film requests would be erased
 * DELETE /api/admin/users/[id]                  deletes the account
 * DELETE /api/admin/users/[id]?mode=invitation  cancels an invitation: same
 *        deletion, refused for an account that was ever activated
 *
 * Order of the deletion: the person's film requests first (media_requests
 * points to auth.users without ON DELETE rule, it would block), then the
 * account through the Supabase Auth admin API. The database then erases in
 * cascade the profile, favourites, positions, history and downloads.
 *
 * Refused, whatever the screen shows: an id that is not a UUID, the
 * administrator's own account, any address listed in ADMIN_EMAILS.
 * Logs carry account ids only, never an address (decision of 2026-12-02).
 *
 * ⚠️ Admin route - authentication required
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, authErrorResponse, isAdminUser } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'
import { accountDisplayName, isActivatedAccount } from '@/lib/admin-people'

export const dynamic = 'force-dynamic'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Supabase = ReturnType<typeof createSupabaseAdmin>

/** Tables counted in the preview, keyed by the field of the answer */
const COUNTED_TABLES = {
  favorites: 'favorites',
  positions: 'playback_positions',
  history: 'watch_history',
  requests: 'media_requests',
} as const

type CountedKey = keyof typeof COUNTED_TABLES

export interface AccountDeletionPreview {
  name: string
  activated: boolean
  favorites: number
  positions: number
  history: number
  requests: number
}

interface TargetAccount {
  id: string
  email: string | null
  name: string
  activated: boolean
}

interface RouteContext {
  params: { id: string }
}

function failure(error: string, code: string, status: number) {
  return NextResponse.json({ success: false, error, code }, { status })
}

type Checked =
  | { ok: true; supabase: Supabase; target: TargetAccount }
  | { ok: false; response: NextResponse }

/**
 * Every check shared by the preview and the deletion: administrator signed in,
 * valid id, existing account, neither oneself nor an administrator.
 */
async function checkTarget(request: NextRequest, context: RouteContext): Promise<Checked> {
  const { user: admin, error: authError, status: authStatus } = await requireAdmin(request)
  if (authError || !admin) {
    return { ok: false, response: authErrorResponse(authError || 'Accès refusé', authStatus ?? 403) }
  }

  const id = context.params?.id ?? ''
  if (!UUID_PATTERN.test(id)) {
    return { ok: false, response: failure('Identifiant de compte invalide.', 'invalid_id', 400) }
  }

  if (id === admin.id) {
    console.warn(`[ADMIN] account deletion refused (own account): user=${id}`)
    return { ok: false, response: failure('Vous ne pouvez pas supprimer votre propre compte.', 'self', 403) }
  }

  const supabase = createSupabaseAdmin()
  const { data, error } = await supabase.auth.admin.getUserById(id)
  if (error || !data?.user) {
    return { ok: false, response: failure('Cette personne est introuvable.', 'not_found', 404) }
  }

  const account = data.user
  if (isAdminUser({ email: account.email ?? '' })) {
    console.warn(`[ADMIN] account deletion refused (administrator): user=${id}`)
    return {
      ok: false,
      response: failure('Le compte d\'un administrateur ne peut pas être supprimé depuis l\'admin.', 'administrator', 403),
    }
  }

  return {
    ok: true,
    supabase,
    target: {
      id,
      email: account.email ?? null,
      name: accountDisplayName(account.user_metadata ?? {}, account.email ?? null),
      activated: isActivatedAccount(account),
    },
  }
}

async function countRows(supabase: Supabase, table: string, userId: string): Promise<number> {
  const { count, error } = await supabase
    .from(table)
    .select('user_id', { count: 'exact', head: true })
    .eq('user_id', userId)
  if (error) throw new Error(`${table}: ${error.message}`)
  return count ?? 0
}

export async function GET(request: NextRequest, context: RouteContext) {
  const checked = await checkTarget(request, context)
  if (!checked.ok) return checked.response
  const { supabase, target } = checked

  try {
    const keys = Object.keys(COUNTED_TABLES) as CountedKey[]
    const counts = await Promise.all(keys.map((key) => countRows(supabase, COUNTED_TABLES[key], target.id)))
    const preview: AccountDeletionPreview = {
      name: target.name,
      activated: target.activated,
      favorites: 0,
      positions: 0,
      history: 0,
      requests: 0,
    }
    keys.forEach((key, index) => { preview[key] = counts[index] })

    return NextResponse.json({ success: true, preview }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error(`[ADMIN] account preview failed: user=${target.id}:`, error instanceof Error ? error.message : 'unknown')
    return failure('L\'aperçu est indisponible pour le moment. Réessayez dans un instant.', 'preview_failed', 500)
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const checked = await checkTarget(request, context)
  if (!checked.ok) return checked.response
  const { supabase, target } = checked

  const invitationOnly = new URL(request.url).searchParams.get('mode') === 'invitation'
  if (invitationOnly && target.activated) {
    return failure(
      'Cette personne a déjà activé son compte : ce n\'est plus une invitation. Rien n\'a été supprimé.',
      'already_active',
      409
    )
  }

  // 1. Film requests: no ON DELETE rule on their link to the account
  const { error: requestsError, count: requestsDeleted } = await supabase
    .from('media_requests')
    .delete({ count: 'exact' })
    .eq('user_id', target.id)

  if (requestsError) {
    console.error(`[ADMIN] account deletion: film requests not erased, account kept: user=${target.id}:`, requestsError.message)
    return failure(
      'Les demandes de films de cette personne n\'ont pas pu être effacées. Rien n\'a été supprimé.',
      'requests_failed',
      500
    )
  }

  // 2. The account; the database erases the rest in cascade
  let deleteError: { message?: string; code?: string } | null = null
  try {
    const { error } = await supabase.auth.admin.deleteUser(target.id)
    deleteError = error
  } catch (error) {
    deleteError = { message: error instanceof Error ? error.name : 'unknown' }
  }

  if (deleteError) {
    console.error(
      `[ADMIN] account deletion failed AFTER its film requests were erased: user=${target.id}, requests=${requestsDeleted ?? 0}:`,
      deleteError.code ?? deleteError.message ?? 'unknown'
    )
    return failure(
      'Les demandes de films de cette personne ont été effacées, mais son compte n\'a pas pu être supprimé. Réessayez dans un instant.',
      'account_failed',
      502
    )
  }

  console.log(
    `[ADMIN] ${invitationOnly ? 'invitation cancelled' : 'account deleted'}: user=${target.id}, requests=${requestsDeleted ?? 0}`
  )
  return NextResponse.json({
    success: true,
    message: invitationOnly
      ? `L'invitation de ${target.name} est annulée.`
      : `Le compte de ${target.name} est supprimé.`,
  })
}
