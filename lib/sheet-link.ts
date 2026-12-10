/**
 * Addresses that open a sheet over the catalogue (COURRIELS-2a):
 * /films?fiche=<id> for a film, /series?fiche=<id> for a series. Used by the
 * links of the emails and read by the Films and Séries pages.
 *
 * Pure module: no React, safe on server and client.
 */

/** Name of the query parameter that names the sheet to open. */
export const SHEET_PARAM = 'fiche'

export type SheetKind = 'film' | 'series'

/** Catalogue ids are UUIDs: anything longer or with other characters is not one. */
const SHEET_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/

export function isSheetId(value: unknown): value is string {
  return typeof value === 'string' && SHEET_ID_PATTERN.test(value)
}

/** Path of the page that opens this sheet, such as /films?fiche=<id>. */
export function sheetPath(kind: SheetKind, id: string): string {
  const page = kind === 'film' ? '/films' : '/series'
  return `${page}?${SHEET_PARAM}=${encodeURIComponent(id)}`
}

/**
 * The sheet an address asks for. undefined when it asks for none; null when
 * it asks for one with an id that cannot exist (shown as unavailable).
 */
export function requestedSheetId(search: string): string | null | undefined {
  const params = new URLSearchParams(search)
  if (!params.has(SHEET_PARAM)) return undefined
  const value = (params.get(SHEET_PARAM) ?? '').trim()
  return isSheetId(value) ? value : null
}

/** The same address without the sheet parameter (other parameters and the fragment kept). */
export function withoutSheetParam(href: string): string {
  const url = new URL(href)
  url.searchParams.delete(SHEET_PARAM)
  return `${url.pathname}${url.search}${url.hash}`
}
