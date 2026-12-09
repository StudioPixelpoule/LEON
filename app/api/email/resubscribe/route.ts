/**
 * POST /api/email/resubscribe
 *
 * Public route, protected by the unsubscribe token only: the « Me réabonner »
 * button of the /desabonnement page, right after an unsubscribe by mistake.
 * See lib/email/token-route.ts.
 */

import type { NextRequest } from 'next/server'
import { handleTokenRequest } from '@/lib/email/token-route'

export const dynamic = 'force-dynamic'

export function POST(request: NextRequest) {
  return handleTokenRequest(request, 'resubscribe')
}
