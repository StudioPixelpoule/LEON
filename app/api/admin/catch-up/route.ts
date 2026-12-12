/**
 * API Route: the catch-up of the Médiathèque, "Rechercher les fichiers oubliés"
 * (lib/catch-up/catch-up.ts).
 *
 * GET  /api/admin/catch-up : the state ({ catchUp }), the figures of the last
 *   catch-up finished included.
 * POST /api/admin/catch-up : starts it in the background and answers at once
 *   ({ success: true, catchUp }). While one runs, nothing is started:
 *   409 { success: false, error, catchUp }.
 *
 * Adds films and episodes, finds posters, queues conversions; never removes
 * anything.
 *
 * Outside the NAS: 503 nas-only before any work (lib/nas-only.ts).
 *
 * ⚠️ Route admin - Authentification requise
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, authErrorResponse } from '@/lib/api-auth'
import { nasOnlyRefusal } from '@/lib/api-nas-only'
import { getCatchUpState, startCatchUp } from '@/lib/catch-up/catch-up'
import { realCatchUpSteps } from '@/lib/catch-up/steps'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const { error: authError, status: authStatus } = await requireAdmin(request)
  if (authError) return authErrorResponse(authError, authStatus ?? 403)

  return NextResponse.json({ catchUp: getCatchUpState() })
}

export async function POST(request: NextRequest) {
  const { user, error: authError, status: authStatus } = await requireAdmin(request)
  if (authError || !user) return authErrorResponse(authError || 'Accès refusé', authStatus ?? 403)
  const offNas = nasOnlyRefusal('POST /api/admin/catch-up')
  if (offNas) return offNas

  if (getCatchUpState().isRunning || !startCatchUp(realCatchUpSteps())) {
    return NextResponse.json({
      success: false,
      error: 'Une recherche est déjà en cours. Son bilan s’affichera à la fin.',
      catchUp: getCatchUpState(),
    }, { status: 409 })
  }

  console.log(`[API] Catch-up started by admin: ${user.email}`)
  return NextResponse.json({ success: true, catchUp: getCatchUpState() })
}
