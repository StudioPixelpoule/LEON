/**
 * API Route: upload of films and episodes (TÉLÉVERSEMENT-1)
 *
 * GET  /api/admin/uploads : the uploads in progress, to resume them after a
 *   page reload. { uploads: UploadView[], chunkSize }
 * POST /api/admin/uploads : opens an upload, or gives back the unfinished
 *   upload of the same file. { upload, chunkSize, resumed }
 *
 * The protocol is described at the top of lib/uploads/store.ts.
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
  const offNas = nasOnlyRefusal('GET /api/admin/uploads')
  if (offNas) return offNas

  try {
    const store = getUploadStore()
    return NextResponse.json({ uploads: await store.list(), chunkSize: store.chunkSize })
  } catch (error) {
    return uploadErrorResponse(error, 'Liste des envois impossible')
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refusal = await adminRefusal(request)
  if (refusal) return refusal
  const offNas = nasOnlyRefusal('POST /api/admin/uploads')
  if (offNas) return offNas

  try {
    const body: unknown = await request.json().catch(() => null)
    const opened = await getUploadStore().open(body)
    return NextResponse.json(opened, { status: opened.resumed ? 200 : 201 })
  } catch (error) {
    return uploadErrorResponse(error, 'Ouverture d\'un envoi impossible')
  }
}
