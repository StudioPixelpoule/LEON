/**
 * POST /api/admin/email-digest-test
 *
 * Admin only (checked by the middleware, then again here). Builds the real
 * Friday digest of the week under way (lib/email/digest-data.ts, catalogue
 * read only) and sends it, as a test, to:
 *   { destination: 'self' }                          the signed-in administrator's
 *                                                    own address, read from the
 *                                                    session, never from the body
 *   { destination: 'mail-tester', address }          one address of mail-tester.com
 * Nothing else is accepted. Same limit as the layout test, counted together:
 * 5 test emails per hour and per administrator, counted only when an email
 * is about to leave.
 *
 * Answers: 200 sent, 200 nothing_new (no new title this week: nothing is
 * sent, as on a real Friday), 503 not_configured (no Resend key) or
 * unavailable (catalogue unreadable), 502 refused by Resend, 429 too many
 * tests. No address is ever logged. Nothing is written to the database.
 */

import { NextRequest, NextResponse } from 'next/server'
import { authErrorResponse, requireAdmin } from '@/lib/api-auth'
import { allowAttempt } from '@/lib/rate-limit'
import { sendEmail } from '@/lib/email/send'
import { getDigestPreference } from '@/lib/email/preferences'
import { shouldSendDigest } from '@/lib/email/digest'
import { buildCurrentWeekDigest } from '@/lib/email/digest-data'
import { buildDigestEmail } from '@/lib/email/digest-email'
import { NOT_CONFIGURED_MESSAGE, REFUSAL_MESSAGES } from '@/lib/email/refusal-messages'
import { inertUnsubscribeToken, parseTestDestination } from '@/lib/email/test-email'
import { MAX_TEST_EMAILS, TEST_EMAIL_WINDOW_MS, testEmailLimitKey } from '@/lib/email/test-destination'

export const dynamic = 'force-dynamic'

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

  const digest = await buildCurrentWeekDigest(new Date())
  if (!digest) {
    return answer(503, {
      success: false,
      status: 'unavailable',
      message: 'Le catalogue ne peut pas être lu pour le moment. Réessayez dans quelques minutes.',
    })
  }

  if (!shouldSendDigest(digest.newArrivals)) {
    console.log(`[EMAIL] digest test: nothing new this week, nothing sent: admin=${admin.id}`)
    return answer(200, {
      success: true,
      status: 'nothing_new',
      message: 'Aucune nouveauté depuis vendredi dernier : le résumé ne partirait pas cette semaine, et rien n’a été envoyé.',
    })
  }

  // Counted only when an email is about to leave, whatever Resend answers
  if (!allowAttempt(testEmailLimitKey(admin.id), MAX_TEST_EMAILS, TEST_EMAIL_WINDOW_MS)) {
    return answer(429, {
      success: false,
      status: 'rate_limited',
      message: `${MAX_TEST_EMAILS} essais par heure au plus. Réessayez plus tard.`,
    })
  }

  // The administrator's own token when they already have one (read only), so
  // the unsubscribe link can be tried on oneself; an inert one otherwise, and
  // always for mail-tester.com, whose report is readable by its link
  let token = inertUnsubscribeToken()
  if (destination.kind === 'self') {
    const preference = await getDigestPreference(admin.id)
    if (preference.status === 'ok' && preference.value.token) token = preference.value.token
  }

  const email = buildDigestEmail({
    newArrivals: digest.newArrivals,
    discoveries: digest.discoveries,
    note: null,
    unsubscribeToken: token,
  })
  console.log(
    `[EMAIL] digest test requested: admin=${admin.id} destination=${destination.kind} `
    + `new=${digest.newArrivals.length} discoveries=${digest.discoveries.length}`
  )

  const result = await sendEmail({
    to,
    subject: email.subject,
    html: email.html,
    text: email.text,
    headers: email.headers,
    kind: 'digest',
    accountId: destination.kind === 'self' ? admin.id : null,
  })

  if (result.status === 'sent') {
    const count = digest.newArrivals.length
    const what = `Résumé de cette semaine (${count} ${count === 1 ? 'nouveauté' : 'nouveautés'})`
    return answer(200, {
      success: true,
      status: 'sent',
      message: destination.kind === 'self'
        ? `${what} envoyé à votre adresse.`
        : `${what} envoyé à mail-tester.com. Ouvrez sa page de résultat pour lire la note.`,
    })
  }

  if (result.status === 'not_configured') {
    return answer(503, { success: false, status: 'not_configured', message: NOT_CONFIGURED_MESSAGE })
  }

  return answer(502, {
    success: false,
    status: 'refused',
    reason: result.reason,
    message: REFUSAL_MESSAGES[result.reason],
  })
}
