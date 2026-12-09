/**
 * The card shared by the sign-in and password pages (FRONT-6): page black,
 * one card in the middle with the LEON name and its rust square, the page
 * title, then the page's own content and, under it, its secondary link.
 */

import type { ReactNode } from 'react'
import styles from './login.module.css'

interface AuthCardProps {
  title: string
  children: ReactNode
  /** Secondary link under the card's content (« Mot de passe oublié ? »...) */
  footer?: ReactNode
}

export default function AuthCard({ title, children, footer }: AuthCardProps) {
  return (
    <div className={styles.container}>
      <main className={styles.card}>
        <div className={styles.logo}>
          LEON
          <span className={styles.logoMark} aria-hidden="true" />
        </div>

        <h1 className={styles.title}>{title}</h1>

        {children}

        {footer && <div className={styles.footer}>{footer}</div>}
      </main>
    </div>
  )
}
