/**
 * API Route: which files are already on the NAS (TÉLÉVERSEMENT-4)
 *
 * POST /api/admin/uploads/present : read-only. Body (JSON):
 *   { files: [{ type: 'film' | 'episode', fileName,
 *               seriesFolder? | newSeriesName?, season? }] }
 *   the same description of a file as the opening of an upload, without
 *   size or date, 500 files at most. Answers { present: boolean[] }, one per
 *   file, in order: true when a file of that name (under either writing of
 *   its accents) is already at the destination the opening would compute.
 *
 * Nothing else is answered (no path, no listing) and nothing is written.
 * The destination is computed by the server, with the same checks as the
 * other upload routes: never a path from the browser, nothing outside the
 * films and series folders. A file the opening would refuse is « false ».
 *
 * POST because the list of a whole season does not fit an address.
 *
 * ⚠️ Admin route - authentication required (401 / 403, ADMIN-6C)
 */

import { NextRequest, NextResponse } from 'next/server'
import { nasOnlyRefusal } from '@/lib/api-nas-only'
import { adminRefusal, uploadErrorResponse } from '@/lib/uploads/http'
import { getUploadStore } from '@/lib/uploads/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refusal = await adminRefusal(request)
  if (refusal) return refusal
  const offNas = nasOnlyRefusal('POST /api/admin/uploads/present')
  if (offNas) return offNas

  try {
    const body: unknown = await request.json().catch(() => null)
    return NextResponse.json({ present: await getUploadStore().present(body) })
  } catch (error) {
    return uploadErrorResponse(error, 'Vérification des fichiers déjà présents impossible')
  }
}
