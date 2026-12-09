/**
 * Behaviour shared by the film and series sheets (windows over the catalogue):
 *
 * - the page behind does not scroll while the sheet is open;
 * - Escape, and the Back key of TV remotes, close it;
 * - the selection (keyboard Tab, TV remote) stays inside the sheet;
 * - the selection lands on the sheet's first action when it opens, and goes
 *   back to the poster (or button) that opened it when it closes.
 *
 * While the sheet hands the screen to the video player (`active` false), keys
 * and focus belong to the player: nothing is intercepted.
 */

'use client'

import { useEffect, useRef, type RefObject } from 'react'

/** Escape on a keyboard; GoBack / BrowserBack sent by some TV browsers for the remote's Back key */
const BACK_KEYS = new Set(['Escape', 'GoBack', 'BrowserBack'])
/** Back key codes of TV browsers that send no key name: Samsung Tizen (10009), LG webOS (461) */
const BACK_KEY_CODES = new Set([10009, 461])

/** Elements the Tab key can reach. The trailer's iframe is left out: focus inside it would leave LEON's keys. */
const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/** Marks the element a sheet selects first when it opens: its play button (Sheet.tsx) */
const AUTOFOCUS_SELECTOR = '[data-sheet-autofocus]'

function isBackKey(event: KeyboardEvent): boolean {
  return BACK_KEYS.has(event.key) || BACK_KEY_CODES.has(event.keyCode)
}

function focusableIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((element) => element.getClientRects().length > 0)
}

/** The sheet's marked first action, else its first focusable element, else the sheet itself */
function focusFirst(dialog: HTMLElement): void {
  const target = dialog.querySelector<HTMLElement>(AUTOFOCUS_SELECTOR)
    ?? focusableIn(dialog)[0]
    ?? dialog
  target.focus({ preventScroll: true })
}

/**
 * Last element the pointer pressed (a poster, « Plus d'infos », « i »), kept
 * for the rare case where the focus is not on it when the sheet opens: the
 * featured film's YouTube frame can take the focus while the page loads, at
 * the very moment a poster is clicked.
 */
let lastPressed: HTMLElement | null = null
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>(FOCUSABLE) : null
    lastPressed = target
  }, true)
}

/** What opened the sheet: the focused element, unless the focus is nowhere or in a frame */
function findOpener(): HTMLElement | null {
  const focused = document.activeElement
  if (focused instanceof HTMLElement && focused !== document.body && !(focused instanceof HTMLIFrameElement)) {
    return focused
  }
  return lastPressed?.isConnected ? lastPressed : null
}

/**
 * Gives the selection back to what opened the sheet. A poster re-rendered by
 * the page meanwhile (« Continuer le visionnage » refreshes on close) is found
 * again by its accessible name.
 */
function restoreFocus(opener: HTMLElement | null, openerLabel: string | null): void {
  if (opener?.isConnected) {
    opener.focus({ preventScroll: true })
    return
  }
  if (!openerLabel) return
  requestAnimationFrame(() => {
    const twin = Array.from(document.querySelectorAll<HTMLElement>('[aria-label]'))
      .find((element) => element.getAttribute('aria-label') === openerLabel)
    twin?.focus({ preventScroll: true })
  })
}

interface UseSheetDialogOptions {
  /** The sheet's window (role="dialog") */
  dialogRef: RefObject<HTMLElement>
  onClose: () => void
  /** False while the video player covers the sheet */
  active: boolean
  /**
   * Changes when the window's content changes (loading, then the sheet), so
   * that the selection lands on the new content's first action
   */
  contentKey?: string
}

export function useSheetDialog({ dialogRef, onClose, active, contentKey }: UseSheetDialogOptions): void {
  // Latest onClose without subscribing the key listener again on each render
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  // Whole life of the sheet, player included: page frozen, opener remembered
  useEffect(() => {
    const opener = findOpener()
    const openerLabel = opener?.getAttribute('aria-label') ?? null

    const { documentElement: html, body } = document
    const previousOverflow = [html.style.overflow, body.style.overflow] as const
    html.style.overflow = 'hidden'
    body.style.overflow = 'hidden'

    return () => {
      html.style.overflow = previousOverflow[0]
      body.style.overflow = previousOverflow[1]
      restoreFocus(opener, openerLabel)
    }
  }, [])

  // Keys and focus, only while the sheet itself is on screen
  useEffect(() => {
    if (!active) return

    const onKeyDown = (event: KeyboardEvent) => {
      const dialog = dialogRef.current
      if (!dialog) return

      if (isBackKey(event)) {
        event.preventDefault()
        event.stopPropagation()
        onCloseRef.current()
        return
      }

      if (event.key !== 'Tab') return
      const focusable = focusableIn(dialog)
      if (focusable.length === 0) {
        event.preventDefault()
        dialog.focus({ preventScroll: true })
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const current = document.activeElement
      const inside = current instanceof Node && dialog.contains(current)
      if (event.shiftKey && (current === first || !inside || current === dialog)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (current === last || !inside)) {
        event.preventDefault()
        first.focus()
      }
    }

    // The TV remote's arrows (spatial navigation) can move the selection
    // without Tab: anything that lands outside the sheet is brought back
    const onFocusIn = (event: FocusEvent) => {
      const dialog = dialogRef.current
      if (dialog && event.target instanceof Node && !dialog.contains(event.target)) {
        focusFirst(dialog)
      }
    }

    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('focusin', onFocusIn)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('focusin', onFocusIn)
    }
  }, [active, dialogRef])

  // First action selected when the sheet opens, when its content arrives and
  // when the player hands the screen back
  useEffect(() => {
    if (!active) return
    const dialog = dialogRef.current
    if (dialog) focusFirst(dialog)
  }, [active, contentKey, dialogRef])
}
