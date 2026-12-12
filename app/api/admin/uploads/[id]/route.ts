/**
 * API Route: one upload (TÉLÉVERSEMENT-1)
 *
 * GET    /api/admin/uploads/<id> : its state. { upload }
 * PUT    /api/admin/uploads/<id>?offset=N : the chunk that starts at byte N,
 *   raw bytes as body, 25 MiB at most. { received }
 *   409 { received } when N is not the bytes received so far or a chunk is
 *   already being written; 413 above the chunk size.
 * DELETE /api/admin/uploads/<id> : abandons it and erases its files.
 *
 * The protocol is described at the top of lib/uploads/store.ts.
 *
 * ⚠️ Admin route - authentication required (401 / 403, ADMIN-6C)
 */

import { NextRequest, NextResponse } from 'next/server'
import { nasOnlyRefusal } from '@/lib/api-nas-only'
import { adminRefusal, uploadErrorResponse } from '@/lib/uploads/http'
import { getUploadStore, UploadError } from '@/lib/uploads/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

interface Context {
  params: { id: string }
}

export async function GET(request: NextRequest, { params }: Context): Promise<NextResponse> {
  const refusal = await adminRefusal(request)
  if (refusal) return refusal
  const offNas = nasOnlyRefusal('GET /api/admin/uploads/<id>')
  if (offNas) return offNas

  try {
    return NextResponse.json({ upload: await getUploadStore().get(params.id) })
  } catch (error) {
    return uploadErrorResponse(error, 'Lecture d\'un envoi impossible')
  }
}

/** A whole number written in digits only, null otherwise */
function wholeNumber(value: string | null): number | null {
  if (value === null || !/^\d{1,16}$/.test(value)) return null
  const number = Number(value)
  return Number.isSafeInteger(number) ? number : null
}

export async function PUT(request: NextRequest, { params }: Context): Promise<NextResponse> {
  const refusal = await adminRefusal(request)
  if (refusal) return refusal
  const offNas = nasOnlyRefusal('PUT /api/admin/uploads/<id>')
  if (offNas) return offNas

  try {
    const offset = wholeNumber(request.nextUrl.searchParams.get('offset'))
    if (offset === null) throw new UploadError('invalid-offset', 'Le paramètre offset est requis (nombre d\'octets déjà reçus).')
    const declaredLength = wholeNumber(request.headers.get('content-length'))
    return NextResponse.json(await getUploadStore().receiveChunk(params.id, offset, request.body, declaredLength))
  } catch (error) {
    return uploadErrorResponse(error, 'Réception d\'un morceau impossible')
  }
}

export async function DELETE(request: NextRequest, { params }: Context): Promise<NextResponse> {
  const refusal = await adminRefusal(request)
  if (refusal) return refusal
  const offNas = nasOnlyRefusal('DELETE /api/admin/uploads/<id>')
  if (offNas) return offNas

  try {
    await getUploadStore().abort(params.id)
    return NextResponse.json({ success: true })
  } catch (error) {
    return uploadErrorResponse(error, 'Abandon d\'un envoi impossible')
  }
}
