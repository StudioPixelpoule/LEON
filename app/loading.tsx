/**
 * Shown while a page of the site loads (FRONT-6): a small white ring turning
 * on the page's black, nothing else. No text that blinks.
 */

import styles from './loading.module.css'

export default function Loading() {
  return (
    <div className={styles.page} role="status" aria-label="Chargement">
      <span className={styles.spinner} aria-hidden="true" />
    </div>
  )
}
