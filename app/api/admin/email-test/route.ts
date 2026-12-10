/**
 * POST /api/admin/email-test
 *
 * Admin only (checked by the middleware, then again here). Sends the test
 * email (lib/email/test-email.ts) to:
 *   { destination: 'self' }                          the signed-in administrator's
 *                                                    own address, read from the
 *                                                    session, never from the body
 *   { destination: 'mail-tester', address }          one address of mail-tester.com
 *                                                    (test-xxxx@srv1.mail-tester.com)
 * Nothing else is accepted. At most 5 sends per hour and per administrator.
 *
 * Answers: 200 sent, 503 not_configured (no Resend key), 502 refused by
 * Resend, 429 too many tests. No address is ever logged.
 */

import { NextRequest, NextResponse } from 'next/server'
import { authErrorResponse, requireAdmin } from '@/lib/api-auth'
import { allowAttempt } from '@/lib/rate-limit'
import { sendEmail, type RefusalReason } from '@/lib/email/send'
import { ensureEmailPreferences } from '@/lib/email/preferences'
import {
  buildTestEmail,
  inertUnsubscribeToken,
  parseTestDestination,
  samplePosters,
} from '@/lib/email/test-email'

export const dynamic = 'force-dynamic'

const MAX_TESTS = 5
const WINDOW_MS = 60 * 60 * 1000

const REFUSAL_MESSAGES: Record<RefusalReason, string> = {
  rate_limited: 'Resend a refusé l’envoi : trop de demandes en même temps. Réessayez dans un instant.',
  quota_exceeded: 'Resend a refusé l’envoi : le quota de courriels du jour ou du mois est atteint.',
  unauthorized: 'Resend a refusé l’envoi : la clé est refusée ou n’a pas le droit d’écrire depuis leon.direct.',
  invalid: 'Resend a refusé ce courriel. Les journaux du serveur donnent le code de l’erreur.',
  unavailable: 'Resend ne répond pas pour le moment. Réessayez dans quelques minutes.',
}

function answer(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status })
}

export async function POST(request: NextRequest) {
  const { user: admin, error: authError, status: authStatus } = await requireAdmin(request)
  if (authError || !admin) {
    return authErrorResponse(authError || 'Accès refusé', authStatus ?? 403)
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return answer(400, { success: false, status: 'invalid_request', message: 'Demande invalide.' })
  }

  const destination = parseTestDestination(body)
  if (!destination) {
    return answer(400, {
      success: false,
      status: 'invalid_destination',
      message: 'L’essai part vers votre adresse, ou vers une adresse de mail-tester.com (test-…@srv1.mail-tester.com).',
    })
  }

  const to = destination.kind === 'self' ? admin.email.trim() : destination.address
  if (!to) {
    return answer(400, { success: false, status: 'invalid_destination', message: 'Votre compte n’a pas d’adresse courriel.' })
  }

  // Counted once the request is valid, whatever Resend answers
  if (!allowAttempt(`email-test:${admin.id}`, MAX_TESTS, WINDOW_MS)) {
    return answer(429, {
      success: false,
      status: 'rate_limited',
      message: `${MAX_TESTS} essais par heure au plus. Réessayez plus tard.`,
    })
  }

  // The administrator's own token when the preferences table exists (so the
  // unsubscribe link can be tried on oneself); an inert one otherwise, and
  // always for mail-tester.com, whose report is readable by its link
  let token = inertUnsubscribeToken()
  if (destination.kind === 'self') {
    const preferences = await ensureEmailPreferences(admin.id)
    if (preferences.status === 'ok') token = preferences.value.token
  }

  const email = buildTestEmail(await samplePosters(), token)
  console.log(`[EMAIL] test email requested: admin=${admin.id} destination=${destination.kind}`)

  const result = await sendEmail({
    to,
    subject: email.subject,
    html: email.html,
    text: email.text,
    headers: email.headers,
    kind: 'test',
    accountId: destination.kind === 'self' ? admin.id : null,
  })

  if (result.status === 'sent') {
    return answer(200, {
      success: true,
      status: 'sent',
      message: destination.kind === 'self'
        ? 'Courriel d’essai envoyé à votre adresse.'
        : 'Courriel d’essai envoyé à mail-tester.com. Ouvrez sa page de résultat pour lire la note.',
    })
  }

  if (result.status === 'not_configured') {
    return answer(503, {
      success: false,
      status: 'not_configured',
      message: 'L’envoi n’est pas configuré : la clé RESEND_API_KEY manque sur le serveur.',
    })
  }

  return answer(502, {
    success: false,
    status: 'refused',
    reason: result.reason,
    message: REFUSAL_MESSAGES[result.reason],
  })
}
