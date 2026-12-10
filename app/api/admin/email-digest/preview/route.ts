/**
 * POST /api/admin/email-digest/preview — the email of the draft on the
 * Courriel screen, as it would leave (COURRIELS-2b). Admin only. Nothing is
 * written nor sent: the screen shows the HTML in an isolated frame. The
 * unsubscribe link of the preview matches no account. It greets the
 * administrator by their own first name, as the digest will (COURRIELS-2c).
 *
 * Answers { subject, html } or { empty: true } when the draft announces
 * nothing (no email would leave).
 */

import { NextRequest, NextResponse } from 'next/server'
import { authErrorResponse, requireAdmin } from '@/lib/api-auth'
import { buildDraftEmail, parseDraft } from '@/lib/email/edition-admin'
import { digestAdminDeps, failureResponse, invalidDraftResponse, storeErrorResponse } from '@/lib/email/edition-admin-deps'
import { loadDisplayName } from '@/lib/email/recipients'
import { inertUnsubscribeToken } from '@/lib/email/test-email'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const { user, error, status } = await requireAdmin(request)
  if (error || !user) return authErrorResponse(error || 'Accès refusé', status ?? 403)

  const draft = parseDraft(await request.json().catch(() => null))
  if (!draft) return invalidDraftResponse()

  try {
    const displayName = await loadDisplayName(user.id)
    const built = await buildDraftEmail(new Date(), draft, inertUnsubscribeToken(), digestAdminDeps(), displayName)
    if (!built.ok) return failureResponse(built.failure)
    if (built.value.empty) return NextResponse.json({ success: true, empty: true })
    return NextResponse.json(
      { success: true, empty: false, subject: built.value.email.subject, html: built.value.email.html },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (failure) {
    return storeErrorResponse(failure, 'email-digest/preview')
  }
}
