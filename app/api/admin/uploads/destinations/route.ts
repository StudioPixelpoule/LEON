/**
 * API Route: where an episode can be sent (TÉLÉVERSEMENT-1)
 *
 * GET /api/admin/uploads/destinations : read-only, the series folders and,
 *   for each, its season folders (number and name), so that the screen can
 *   offer a series and a season.
 *   { series: [{ folder, seasons: [{ number, folder }], seasonless }] }
 *   `seasonless`: a mini-series kept without season folders, whose episodes
 *   go to the root of its folder.
 *
 * ⚠️ Admin route - authentication required (401 / 403, ADMIN-6C)
 */

import { NextRequest, NextResponse } from 'next/server'
import { nasOnlyRefusal } from '@/lib/api-nas-only'
import { adminRefusal, uploadErrorResponse } from '@/lib/uploads/http'
import { getUploadStore } from '@/lib/uploads/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest): Promise<NextResponse> {
  const refusal = await adminRefusal(request)
  if (refusal) return refusal
  const offNas = nasOnlyRefusal('GET /api/admin/uploads/destinations')
  if (offNas) return offNas

  try {
    return NextResponse.json({ series: await getUploadStore().destinations() })
  } catch (error) {
    return uploadErrorResponse(error, 'Lecture des dossiers de séries impossible')
  }
}
