/**
 * The real dependencies of the admin's Courriel screen (COURRIELS-2b), and
 * what the routes share: the answer to a failure, and a short cache of the
 * catalogue so that the preview, asked again after each change on the
 * screen, does not read the whole catalogue every time.
 */

import { NextResponse } from 'next/server'
import type { CatalogueSnapshot } from './digest'
import { loadCatalogueSnapshot } from './digest-data'
import { loadDigestRecipients, loadUnsubscribedAccounts } from './recipients'
import { createSupabaseDigestStore, DigestSetupMissing } from './edition-store'
import type { AdminFailure, DigestAdminDeps } from './edition-admin'

/** The catalogue is read again after this long. */
const CATALOGUE_CACHE_MS = 20_000

let cached: { at: number; catalogue: CatalogueSnapshot } | null = null

async function cachedCatalogue(): Promise<CatalogueSnapshot | null> {
  const now = Date.now()
  if (cached && now - cached.at < CATALOGUE_CACHE_MS) return cached.catalogue
  const catalogue = await loadCatalogueSnapshot()
  if (catalogue) cached = { at: now, catalogue }
  return catalogue
}

async function countRecipients(): Promise<number | null> {
  const [recipients, unsubscribed] = await Promise.all([loadDigestRecipients(), loadUnsubscribedAccounts()])
  if (!recipients || !unsubscribed) return null
  return recipients.filter((recipient) => !unsubscribed.has(recipient.userId)).length
}

export function digestAdminDeps(): DigestAdminDeps {
  return { store: createSupabaseDigestStore(), loadCatalogue: cachedCatalogue, countRecipients }
}

/** Forget the cached catalogue (after a save, the screen reads it fresh). */
export function forgetCachedCatalogue(): void {
  cached = null
}

const FAILURES: Record<AdminFailure, { status: number; message: string }> = {
  stale: { status: 409, message: 'Cette semaine est déjà passée. Rechargez l’écran pour voir le prochain résumé.' },
  frozen: { status: 409, message: 'Ce résumé est déjà parti ou en train de partir : il ne peut plus changer.' },
  unavailable: { status: 503, message: 'Le catalogue ne peut pas être lu pour le moment. Réessayez dans quelques minutes.' },
}

export function failureResponse(failure: AdminFailure): NextResponse {
  const { status, message } = FAILURES[failure]
  return NextResponse.json({ success: false, status: failure, message }, { status })
}

export function setupMissingResponse(): NextResponse {
  return NextResponse.json({ success: true, setup: 'missing' }, { status: 200 })
}

export function invalidDraftResponse(): NextResponse {
  return NextResponse.json(
    { success: false, status: 'invalid_request', message: 'Demande invalide : vérifiez le petit mot (500 caractères au plus).' },
    { status: 400 }
  )
}

/** The answer to an error thrown by the store: setup missing, or a failure logged without detail. */
export function storeErrorResponse(error: unknown, route: string): NextResponse {
  if (error instanceof DigestSetupMissing) return setupMissingResponse()
  console.error(`[API] ${route}: ${error instanceof Error ? `${error.name}: ${error.message}` : 'unknown'}`)
  return NextResponse.json({ success: false, status: 'error', message: 'Une erreur est survenue. Réessayez dans un instant.' }, { status: 500 })
}
