/**
 * POST /api/admin/email-request-arrived/sample — « M'envoyer un exemple de
 * demande arrivée » on the Courriel screen (COURRIELS-3). Admin only
 * (middleware, then here). Builds the email « Ta demande est arrivée » with a
 * real title of the catalogue (one of the latest watchable films and series
 * with a wide picture) and sends it to the signed-in administrator's own
 * address, read from the session, never from the body; nowhere else. Same
 * limit as the other test emails, counted together: 5 per hour and per
 * administrator. Nothing is written: no request changes.
 *
 * Answers: 200 sent, 503 not_configured or no title in the catalogue, 502
 * refused by Resend, 429 too many tests. No address is ever logged.
 */

import { NextRequest, NextResponse } from 'next/server'
import { authErrorResponse, requireAdmin } from '@/lib/api-auth'
import { allowAttempt } from '@/lib/rate-limit'
import { sendEmail } from '@/lib/email/send'
import { loadDisplayName } from '@/lib/email/recipients'
import { SAMPLE_SUFFIX, buildRequestArrivedEmail } from '@/lib/email/request-arrived-email'
import { sampleArrivedTitle } from '@/lib/email/request-arrived-store'
import { NOT_CONFIGURED_MESSAGE, REFUSAL_MESSAGES } from '@/lib/email/refusal-messages'
import { MAX_TEST_EMAILS, TEST_EMAIL_WINDOW_MS, testEmailLimitKey } from '@/lib/email/test-destination'

export const dynamic = 'force-dynamic'

function answer(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status })
}

export async function POST(request: NextRequest) {
  const { user: admin, error, status } = await requireAdmin(request)
  if (error || !admin) return authErrorResponse(error || 'Accès refusé', status ?? 403)

  const to = admin.email.trim()
  if (!to) return answer(400, { success: false, status: 'invalid_destination', message: 'Votre compte n’a pas d’adresse courriel.' })

  if (!allowAttempt(testEmailLimitKey(admin.id), MAX_TEST_EMAILS, TEST_EMAIL_WINDOW_MS)) {
    return answer(429, { success: false, status: 'rate_limited', message: `${MAX_TEST_EMAILS} essais par heure au plus. Réessayez plus tard.` })
  }

  const title = await sampleArrivedTitle()
  if (!title) {
    return answer(503, { success: false, status: 'no_title', message: 'Aucun titre regardable n’a pu être lu dans le catalogue. Réessayez dans un instant.' })
  }

  const email = buildRequestArrivedEmail({
    title,
    request: { title: title.title, year: title.year, mediaType: title.kind === 'film' ? 'movie' : 'tv', posterUrl: title.posterUrl },
    displayName: await loadDisplayName(admin.id),
  })
  console.log(`[EMAIL] request-arrived sample requested: admin=${admin.id} kind=${title.kind}`)

  const result = await sendEmail({
    to,
    subject: `${email.subject}${SAMPLE_SUFFIX}`,
    html: email.html,
    text: email.text,
    kind: 'request-arrived',
    accountId: admin.id,
  })

  if (result.status === 'sent') {
    return answer(200, { success: true, status: 'sent', message: `Exemple envoyé à votre adresse, avec « ${title.title} ».` })
  }
  if (result.status === 'not_configured') {
    return answer(503, { success: false, status: 'not_configured', message: NOT_CONFIGURED_MESSAGE })
  }
  return answer(502, { success: false, status: 'refused', reason: result.reason, message: REFUSAL_MESSAGES[result.reason] })
}
