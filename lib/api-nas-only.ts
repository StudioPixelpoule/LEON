/**
 * The guard of the routes only LEON on the NAS may run (lib/nas-only.ts).
 *
 * Called at the top of each of those routes, right after the access check
 * and before anything else (body read, file, database, service):
 *
 *   const offNas = nasOnlyRefusal('POST /api/admin/catch-up')
 *   if (offNas) return offNas
 *
 * On the NAS it answers null and the route goes on unchanged.
 */

import { NextResponse } from 'next/server'
import {
  NAS_ONLY_CODE,
  NAS_ONLY_MESSAGE,
  NAS_ONLY_STATUS,
  nasActionsAllowed,
} from '@/lib/nas-only'

type Environment = Readonly<Record<string, string | undefined>>

/** The refusal outside the NAS, null on the NAS. `action` names the route in the log. */
export function nasOnlyRefusal(action: string, env: Environment = process.env): NextResponse | null {
  if (nasActionsAllowed(env)) return null
  console.warn(`[API] Refused outside the NAS: ${action}`)
  return NextResponse.json(
    { success: false, error: NAS_ONLY_MESSAGE, code: NAS_ONLY_CODE },
    { status: NAS_ONLY_STATUS },
  )
}
