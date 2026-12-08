/**
 * What the upload routes share (/api/admin/uploads, TÉLÉVERSEMENT-1).
 */

import { NextResponse } from 'next/server'
import { authErrorResponse, requireAdmin } from '@/lib/api-auth'
import { UploadError } from './store'

/**
 * The refusal requireAdmin decided (401 no valid session, 403 not an
 * administrator, ADMIN-6C), or null for an administrator.
 */
export async function adminRefusal(request: Request): Promise<NextResponse | null> {
  const { user, error, status } = await requireAdmin(request)
  if (error || !user) return authErrorResponse(error || 'Accès refusé', status ?? 403)
  return null
}

/** An upload refusal as is; anything else is logged and answered 500 */
export function uploadErrorResponse(error: unknown, context: string): NextResponse {
  if (error instanceof UploadError) {
    return NextResponse.json(
      { error: error.message, code: error.code, ...(error.received !== undefined ? { received: error.received } : {}) },
      { status: error.status },
    )
  }
  console.error(`[UPLOAD] ${context}:`, error instanceof Error ? error.message : error)
  return NextResponse.json({ error: 'Erreur du serveur pendant l\'envoi.' }, { status: 500 })
}
