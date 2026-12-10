/**
 * POST /api/email/unsubscribe
 *
 * Public route, protected by the unsubscribe token only. Turns the Friday
 * digest off for the account that owns the token. Used by the
 * /desabonnement page and, through the List-Unsubscribe and
 * List-Unsubscribe-Post headers, by mail clients (one-click, RFC 8058).
 * No GET: opening the address changes nothing. See lib/email/token-route.ts.
 */

import type { NextRequest } from 'next/server'
import { handleTokenRequest } from '@/lib/email/token-route'

export const dynamic = 'force-dynamic'

export function POST(request: NextRequest) {
  return handleTokenRequest(request, 'unsubscribe')
}
