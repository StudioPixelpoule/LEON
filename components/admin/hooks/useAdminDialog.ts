'use client'

/**
 * Keyboard behaviour shared by the windows and panels of the admin (ADMIN-6D):
 * - Escape closes, except while an action runs (`busy`);
 * - on opening, the focus goes inside: the element asked for, else the
 *   first text field, else the title (aria-labelledby, or the first heading);
 * - on closing, it goes back to the button that opened it (or `returnFocus`),
 *   unless the page already put it somewhere on purpose;
 * - a modal window keeps the focus inside while open (Tab and Shift+Tab
 *   loop over its controls). An in-page panel or confirmation leaves Tab free:
 *   the rest of the page stays usable around it.
 *
 * Spread `dialogProps` on the element of the window. A window opened inside
 * another one (the image choice inside the Fiche) handles its own keys and
 * stops them there, so Escape closes the inner one only.
 */

import { useCallback, useEffect, useRef, type KeyboardEvent, type RefObject } from 'react'

export interface AdminDialogOptions {
  /** Whether the window is shown; for a component mounted only while open, leave it true */
  open?: boolean
  onClose: () => void
  /** An action runs: Escape does nothing */
  busy?: boolean
  /** Keep Tab inside (modal windows); default true */
  trapFocus?: boolean
  /** Move the focus inside on opening and back on closing; default true */
  manageFocus?: boolean
  /** Element to focus on opening, instead of the first field or the title */
  initialFocus?: RefObject<HTMLElement | null>
  /** Element to focus on closing, instead of the one focused when it opened */
  returnFocus?: RefObject<HTMLElement | null>
}

export interface AdminDialogProps<T extends HTMLElement> {
  ref: RefObject<T>
  onKeyDown: (event: KeyboardEvent<T>) => void
}

/** Text-like fields: a checkbox (such as "fichiers d'origine compris") never takes the focus on its own */
const TEXT_FIELDS =
  'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([disabled]), ' +
  'select:not([disabled]), textarea:not([disabled])'

const TABBABLE =
  'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'

/** Controls reachable with Tab inside the element, in document order */
export function tabbableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(TABBABLE))
    .filter((element) => element.tabIndex >= 0 && !element.closest('[hidden], [inert]'))
}

function titleOf(container: HTMLElement): HTMLElement | null {
  const labelledBy = container.getAttribute('aria-labelledby')
  const labelled = labelledBy ? document.getElementById(labelledBy) : null
  if (labelled && container.contains(labelled)) return labelled
  return container.querySelector<HTMLElement>('h1, h2, h3, h4, h5, h6')
}

function focusable(element: HTMLElement): HTMLElement {
  // A title or a frame takes the focus without entering the Tab order
  if (element.tabIndex < 0 && !element.hasAttribute('tabindex')) element.setAttribute('tabindex', '-1')
  return element
}

/** Puts the focus inside the container, on the element the rules above choose */
export function focusInside(container: HTMLElement, preferred?: HTMLElement | null): void {
  const target = preferred
    ?? container.querySelector<HTMLElement>(TEXT_FIELDS)
    ?? titleOf(container)
    ?? container
  focusable(target).focus()
}

export function useAdminDialog<T extends HTMLElement = HTMLDivElement>(options: AdminDialogOptions): AdminDialogProps<T> {
  const open = options.open ?? true
  const ref = useRef<T>(null)
  const latest = useRef(options)
  latest.current = options

  // The opener is read while rendering the opening, before any autoFocus moves the focus
  const opener = useRef<Element | null>(null)
  const wasOpen = useRef(false)
  if (open && !wasOpen.current && typeof document !== 'undefined') opener.current = document.activeElement
  wasOpen.current = open

  useEffect(() => {
    const { manageFocus = true, initialFocus } = latest.current
    const node = ref.current
    if (!open || !manageFocus || !node) return
    if (!node.contains(document.activeElement)) focusInside(node, initialFocus?.current)
    const openedFrom = opener.current

    return () => {
      // The page already moved the focus somewhere on purpose: leave it there
      const active = document.activeElement
      if (active && active !== document.body && !node.contains(active)) return
      const target = latest.current.returnFocus?.current ?? openedFrom
      if (target instanceof HTMLElement && target.isConnected) target.focus()
    }
  }, [open])

  const onKeyDown = useCallback((event: KeyboardEvent<T>) => {
    const { onClose, busy = false, trapFocus = true } = latest.current
    if (event.defaultPrevented) return

    if (event.key === 'Escape') {
      // Handled here, closing or not: a window around this one must not close
      event.stopPropagation()
      if (busy) return
      event.preventDefault()
      onClose()
      return
    }

    if (event.key !== 'Tab' || !trapFocus) return
    const node = ref.current
    if (!node) return
    event.stopPropagation()
    const items = tabbableElements(node)
    if (items.length === 0) {
      event.preventDefault()
      focusable(node).focus()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    const outside = !node.contains(active) || active === node
    if (event.shiftKey && (active === first || outside)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (active === last || (outside && active !== node))) {
      event.preventDefault()
      first.focus()
    }
  }, [])

  return { ref, onKeyDown }
}
