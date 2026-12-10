/**
 * POST /api/admin/email-digest/send-preview — « M'envoyer cet aperçu » on the
 * Courriel screen (COURRIELS-2b). Admin only. Sends the draft as it stands on
 * the screen (saved or not) to the signed-in administrator's own address,
 * read from the session, never from the body; nowhere else. Same limit as the
 * other test emails, counted together: 5 per hour and per administrator,
 * counted only when an email is about to leave. Nothing is written.
 *
 * Answers: 200 sent, 200 nothing_new (the draft announces nothing: nothing
 * leaves), 503 not_configured or unavailable, 502 refused by Resend, 429 too
 * many tests. No address is ever logged.
 */

import { NextRequest, NextResponse } from 'next/server'
import { authErrorResponse, requireAdmin } from '@/lib/api-auth'
import { allowAttempt } from '@/lib/rate-limit'
import { sendEmail } from '@/lib/email/send'
import { getDigestPreference } from '@/lib/email/preferences'
import { loadDisplayName } from '@/lib/email/recipients'
import { buildDraftEmail, parseDraft } from '@/lib/email/edition-admin'
import { digestAdminDeps, failureResponse, invalidDraftResponse, storeErrorResponse } from '@/lib/email/edition-admin-deps'
import { NOT_CONFIGURED_MESSAGE, REFUSAL_MESSAGES } from '@/lib/email/refusal-messages'
import { inertUnsubscribeToken } from '@/lib/email/test-email'
import { MAX_TEST_EMAILS, TEST_EMAIL_WINDOW_MS, testEmailLimitKey } from '@/lib/email/test-destination'

export const dynamic = 'force-dynamic'

function answer(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status })
}

export async function POST(request: NextRequest) {
  const { user: admin, error, status } = await requireAdmin(request)
  if (error || !admin) return authErrorResponse(error || 'Accès refusé', status ?? 403)

  const draft = parseDraft(await request.json().catch(() => null))
  if (!draft) return invalidDraftResponse()

  const to = admin.email.trim()
  if (!to) return answer(400, { success: false, status: 'invalid_destination', message: 'Votre compte n’a pas d’adresse courriel.' })

  // The administrator's own token when they have one, so the unsubscribe link can be tried on oneself
  const preference = await getDigestPreference(admin.id)
  const token = preference.status === 'ok' && preference.value.token ? preference.value.token : inertUnsubscribeToken()

  let built
  try {
    built = await buildDraftEmail(new Date(), draft, token, digestAdminDeps(), await loadDisplayName(admin.id))
  } catch (failure) {
    return storeErrorResponse(failure, 'email-digest/send-preview')
  }
  if (!built.ok) return failureResponse(built.failure)
  if (built.value.empty) {
    return answer(200, {
      success: true,
      status: 'nothing_new',
      message: 'Ce résumé n’annonce aucun titre : il ne partirait pas, et rien n’a été envoyé.',
    })
  }

  if (!allowAttempt(testEmailLimitKey(admin.id), MAX_TEST_EMAILS, TEST_EMAIL_WINDOW_MS)) {
    return answer(429, { success: false, status: 'rate_limited', message: `${MAX_TEST_EMAILS} essais par heure au plus. Réessayez plus tard.` })
  }

  const email = built.value.email
  console.log(`[EMAIL] digest preview requested: admin=${admin.id} titles=${built.value.titles}`)
  const result = await sendEmail({
    to,
    subject: email.subject,
    html: email.html,
    text: email.text,
    headers: email.headers,
    kind: 'digest',
    accountId: admin.id,
  })

  if (result.status === 'sent') {
    return answer(200, { success: true, status: 'sent', message: 'Aperçu envoyé à votre adresse.' })
  }
  if (result.status === 'not_configured') {
    return answer(503, { success: false, status: 'not_configured', message: NOT_CONFIGURED_MESSAGE })
  }
  return answer(502, { success: false, status: 'refused', reason: result.reason, message: REFUSAL_MESSAGES[result.reason] })
}
