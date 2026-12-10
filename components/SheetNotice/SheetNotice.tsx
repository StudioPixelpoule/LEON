/**
 * The discreet message of an address that names a title LEON no longer has
 * (COURRIELS-2a): « Ce titre n'est plus disponible. », at the bottom of the
 * screen for a few seconds, read out by screen readers, closable.
 */

'use client'

import styles from './SheetNotice.module.css'

interface SheetNoticeProps {
  visible: boolean
  onDismiss: () => void
}

export const SHEET_UNAVAILABLE_MESSAGE = 'Ce titre n’est plus disponible.'

export default function SheetNotice({ visible, onDismiss }: SheetNoticeProps) {
  // The live region stays in the page so that the message is announced when it appears
  return (
    <div className={styles.region} role="status" aria-live="polite">
      {visible && (
        <div className={styles.notice}>
          <span>{SHEET_UNAVAILABLE_MESSAGE}</span>
          <button type="button" className={styles.close} onClick={onDismiss} aria-label="Fermer le message">
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
              <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      )}
    </div>
  )
}
