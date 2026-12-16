/**
 * Opens the sheet an address names (COURRIELS-2a): /films?fiche=<id> or
 * /series?fiche=<id>, the links of LEON's emails.
 *
 * - Once the catalogue is loaded, the title is looked for among the titles of
 *   the page, and its sheet opens over the catalogue (the same window as a
 *   click on its poster).
 * - Unknown, removed or malformed id: the page stays as it is, a discreet
 *   message says the title is no longer available, and the parameter leaves
 *   the address.
 * - The message is reported as a sheet incident (ALERTES-2), with the film
 *   when the id is one; a series is named by its id in the detail.
 * - Closing the sheet takes the parameter out of the address, in place: no
 *   new step in the history, so Back still leaves the page.
 *
 * The address is read in the browser (window.location), once, when the page
 * mounts: no useSearchParams, so the pages need no Suspense boundary.
 */

'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { requestedSheetId, sheetPath, withoutSheetParam, SHEET_PARAM, type SheetKind } from '@/lib/sheet-link'
import { reportIncident } from '@/lib/incidents/report'

/** How long the « no longer available » message stays on screen */
export const SHEET_NOTICE_MS = 6000

interface UseLinkedSheetOptions<T> {
  /** What the page's sheets are: films or series */
  sheetKind: SheetKind
  /** True once the page's catalogue has loaded (and holds titles) */
  ready: boolean
  /** The titles of the page */
  items: readonly T[]
  idOf: (item: T) => string
  /** Opens the sheet of this title */
  open: (item: T) => void
}

interface LinkedSheet {
  /** True while the « Ce titre n'est plus disponible. » message shows */
  unavailable: boolean
  dismissNotice: () => void
  /** Call when a sheet closes: takes ?fiche= out of the address, without a new history step */
  clearSheetParam: () => void
}

function clearParamInPlace(): void {
  if (typeof window === 'undefined') return
  const params = new URLSearchParams(window.location.search)
  if (!params.has(SHEET_PARAM)) return
  // Same history entry, Next.js's own state kept: Back still leaves the page
  window.history.replaceState(window.history.state, '', withoutSheetParam(window.location.href))
}

export function useLinkedSheet<T>({ sheetKind, ready, items, idOf, open }: UseLinkedSheetOptions<T>): LinkedSheet {
  // undefined: the address asks for no sheet; null: it asks for one that cannot exist
  const requested = useRef<string | null | undefined>(undefined)
  const handled = useRef(false)
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    requested.current = requestedSheetId(window.location.search)
  }, [])

  useEffect(() => {
    if (!ready || handled.current) return
    handled.current = true

    const id = requested.current
    if (id === undefined) return

    const item = id === null ? undefined : items.find((candidate) => String(idOf(candidate)) === id)
    if (item !== undefined) {
      open(item)
      return
    }
    console.warn('[SHEET] linked sheet: title not in the catalogue')
    clearParamInPlace()
    setUnavailable(true)
    // Shown once per page: the address is read once
    reportIncident({
      kind: 'sheet',
      ...(sheetKind === 'film' && id !== null ? { mediaId: id } : {}),
      detail: id === null
        ? `${sheetPath(sheetKind, '…')} : identifiant invalide dans l’adresse`
        : `${sheetPath(sheetKind, id)} : ${sheetKind === 'film' ? 'film absent' : 'série absente'} du catalogue`,
    })
  }, [sheetKind, ready, items, idOf, open])

  useEffect(() => {
    if (!unavailable) return
    const timer = window.setTimeout(() => setUnavailable(false), SHEET_NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [unavailable])

  const dismissNotice = useCallback(() => setUnavailable(false), [])

  return { unavailable, dismissNotice, clearSheetParam: clearParamInPlace }
}
