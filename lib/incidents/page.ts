/**
 * What the pages report when they show an error message (ALERTES-2): a
 * catalogue, a list or a series that does not load, a page that fails.
 *
 * Pure module: no React, no browser API.
 */

import { requestedSheetId } from '@/lib/sheet-link'
import { isCatalogueId } from './kinds'
import type { IncidentReport } from './report'

/** Why a load failed: the status of the answer when one came, and the cause in words. */
export interface LoadFailure {
  /** HTTP status of the answer, null when none came */
  status: number | null
  /** « /api/series/list : réponse 500 » */
  detail: string
}

/**
 * A failed load of `route`. `status` is the status of the answer when one
 * came (it may be a 200 whose content is not usable), `error` what was
 * thrown.
 */
export function describeLoadFailure(route: string, status: number | null, error: unknown): LoadFailure {
  if (status !== null && (status < 200 || status >= 300)) {
    return { status, detail: `${route} : réponse ${status}` }
  }
  const reason = error instanceof Error ? error.message : String(error)
  return { status, detail: status === null ? `${route} : ${reason}` : `${route} : réponse ${status}, ${reason}` }
}

interface PageLocation {
  pathname: string
  search: string
}

interface PageError {
  name?: string
  message?: string
  digest?: string
}

/**
 * The report of a page that failed while rendering (app/error.tsx,
 * app/global-error.tsx). The title, when the address names a film's sheet.
 */
export function pageErrorReport(location: PageLocation, error: PageError): IncidentReport {
  const sheet = location.pathname === '/films' ? requestedSheetId(location.search) : undefined
  const what = [error.name, error.message].filter(Boolean).join(': ') || 'erreur sans message'
  const digest = error.digest ? ` (digest ${error.digest})` : ''
  return {
    kind: 'page',
    ...(isCatalogueId(sheet) ? { mediaId: sheet } : {}),
    detail: `${location.pathname} : ${what}${digest}`,
  }
}
