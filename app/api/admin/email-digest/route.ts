/**
 * /api/admin/email-digest — the Friday digest of the admin's Courriel screen
 * (COURRIELS-2b). Admin only (checked by the middleware, then again here).
 *
 *   GET   the edition being prepared (next Friday 17:00, Toronto time), the
 *         week that has just gone, LEON's « À découvrir » draw and the
 *         history. { setup: 'missing' } while the migration is not applied.
 *   PUT   « Enregistrer »: the draft of the screen (order, removed, added,
 *         « À découvrir », word). Removed titles are never proposed again.
 *   POST  { action: 'suspend' | 'resume' | 'reset', sendAt }: suspend this
 *         week, resume it, or go back to LEON's proposal.
 *
 * Answers 409 when the week is no longer the one being prepared, or already
 * leaving; 503 when the catalogue cannot be read. Nothing is sent from here.
 */

import { NextRequest, NextResponse } from 'next/server'
import { authErrorResponse, requireAdmin } from '@/lib/api-auth'
import {
  getDigestScreen,
  parseDraft,
  resetDigestDraft,
  saveDigestDraft,
  setDigestSuspended,
} from '@/lib/email/edition-admin'
import {
  digestAdminDeps,
  failureResponse,
  forgetCachedCatalogue,
  invalidDraftResponse,
  storeErrorResponse,
} from '@/lib/email/edition-admin-deps'

export const dynamic = 'force-dynamic'

const ROUTE = 'email-digest'

async function screen(): Promise<NextResponse> {
  const answer = await getDigestScreen(new Date(), digestAdminDeps())
  if (!answer.ok) return failureResponse(answer.failure)
  return NextResponse.json({ success: true, ...answer.value }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function GET(request: NextRequest) {
  const { user, error, status } = await requireAdmin(request)
  if (error || !user) return authErrorResponse(error || 'Accès refusé', status ?? 403)
  try {
    return await screen()
  } catch (failure) {
    return storeErrorResponse(failure, ROUTE)
  }
}

export async function PUT(request: NextRequest) {
  const { user, error, status } = await requireAdmin(request)
  if (error || !user) return authErrorResponse(error || 'Accès refusé', status ?? 403)

  const draft = parseDraft(await request.json().catch(() => null))
  if (!draft) return invalidDraftResponse()

  try {
    forgetCachedCatalogue()
    const saved = await saveDigestDraft(new Date(), draft, digestAdminDeps())
    if (!saved.ok) return failureResponse(saved.failure)
    return await screen()
  } catch (failure) {
    return storeErrorResponse(failure, ROUTE)
  }
}

export async function POST(request: NextRequest) {
  const { user, error, status } = await requireAdmin(request)
  if (error || !user) return authErrorResponse(error || 'Accès refusé', status ?? 403)

  const body: unknown = await request.json().catch(() => null)
  const { action, sendAt } = (body && typeof body === 'object' ? body : {}) as { action?: unknown; sendAt?: unknown }
  if ((action !== 'suspend' && action !== 'resume' && action !== 'reset') || typeof sendAt !== 'string') {
    return NextResponse.json({ success: false, status: 'invalid_request', message: 'Demande invalide.' }, { status: 400 })
  }

  try {
    const deps = digestAdminDeps()
    const now = new Date()
    const done = action === 'reset'
      ? await resetDigestDraft(now, sendAt, deps)
      : await setDigestSuspended(now, sendAt, action === 'suspend', deps)
    if (!done.ok) return failureResponse(done.failure)
    return await screen()
  } catch (failure) {
    return storeErrorResponse(failure, ROUTE)
  }
}
