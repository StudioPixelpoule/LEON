/**
 * API Route: settle a group of incidents (ALERTES-3)
 * POST /api/admin/incidents/resolve - « Réglé » on a line of the dashboard.
 *
 * Body: { kind, titleKey, throughId }, as the dashboard received the group
 * from GET /api/admin/overview. Every row of that kind and title not settled
 * yet, up to throughId (the newest row shown), gets resolved_at = now. A row
 * noted after the dashboard was read stays unsettled: the line comes back.
 *
 * A write in the database only, never on the NAS's disk: not limited to the
 * NAS (ADMIN-LÉGER). The database is reached by the server only, with the
 * service-role client (SÉCURITÉ-BASE).
 *
 * ⚠️ Admin route - authentication required (401 without a session, 403 for a
 * member who is not an administrator, ADMIN-6C)
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, authErrorResponse } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'
import { parseResolveRequest } from '@/lib/admin-incidents'
import { resolveIncidentGroup } from '@/lib/incidents/admin-list'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const authResult = await requireAdmin(request)
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Demande illisible' }, { status: 400 })
  }

  const resolve = parseResolveRequest(body)
  if (!resolve) {
    return NextResponse.json({ error: 'Groupe d’incidents invalide' }, { status: 400 })
  }

  try {
    const resolved = await resolveIncidentGroup(createSupabaseAdmin(), resolve, new Date())
    console.log(
      `[API] Incidents settled: kind=${resolve.kind} title=${resolve.titleKey || 'none'} `
      + `through=${resolve.throughId} rows=${resolved}`
    )
    return NextResponse.json({ success: true, resolved }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[API] Incidents not settled:', error instanceof Error ? error.message : 'unknown error')
    return NextResponse.json({ error: 'Impossible de marquer ces incidents comme réglés' }, { status: 500 })
  }
}
