/**
 * API Route: end of an upload (TÉLÉVERSEMENT-1)
 *
 * POST /api/admin/uploads/<id>/complete : once every byte is there, moves
 *   the file to its place in one step, never over an existing file.
 *   { path } relative to the films folder (film) or the series folder
 *   (episode). The watcher then imports it as a file copied on the NAS.
 *   409 { received } when the size received is not the size announced.
 *
 * ⚠️ Admin route - authentication required (401 / 403, ADMIN-6C)
 */

import { NextRequest, NextResponse } from 'next/server'
import { nasOnlyRefusal } from '@/lib/api-nas-only'
import { adminRefusal, uploadErrorResponse } from '@/lib/uploads/http'
import { getUploadStore } from '@/lib/uploads/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: NextRequest, { params }: { params: { id: string } }): Promise<NextResponse> {
  const refusal = await adminRefusal(request)
  if (refusal) return refusal
  const offNas = nasOnlyRefusal('POST /api/admin/uploads/<id>/complete')
  if (offNas) return offNas

  try {
    return NextResponse.json(await getUploadStore().complete(params.id))
  } catch (error) {
    return uploadErrorResponse(error, 'Fin d\'un envoi impossible')
  }
}
