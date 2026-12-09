/**
 * Page not found (404), FRONT-6.
 */

import Link from 'next/link'
import StatusPage from '@/components/StatusPage/StatusPage'
import styles from '@/components/StatusPage/StatusPage.module.css'

export default function NotFound() {
  return (
    // « INTROUVABLE » measures 9.62em in Archivo Expanded (Chrome); 9.9 leaves
    // room for the fallback font shown while Archivo loads
    <StatusPage
      word="Introuvable"
      wordWidthEm={9.9}
      sentence="Cette page n’existe pas, ou plus."
    >
      <Link href="/films" className={styles.pillLight}>
        Retour aux films
      </Link>
    </StatusPage>
  )
}
