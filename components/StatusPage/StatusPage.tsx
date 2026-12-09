/**
 * StatusPage - the page shown when there is nothing to show: page not found
 * (app/not-found.tsx) and page error (app/error.tsx), FRONT-6. One large word
 * in Archivo Expanded, one sober sentence, then the page's pills.
 *
 * No hook: usable from a server component (not-found) as from a client one
 * (error). The word is sized by the stylesheet alone, never cut: see
 * StatusPage.module.css.
 */

import type { CSSProperties, ReactNode } from 'react'
import styles from './StatusPage.module.css'

interface StatusPageProps {
  /** The large word, written in capitals (« INTROUVABLE ») */
  word: string
  /**
   * Width of the word set in Archivo Expanded, in em (measured in a browser:
   * width in px divided by font size in px). The stylesheet uses it to make
   * the word as large as the screen allows without ever cutting it.
   */
  wordWidthEm: number
  sentence: string
  /** The page's pills (« Retour aux films », « Réessayer ») */
  children: ReactNode
}

export default function StatusPage({ word, wordWidthEm, sentence, children }: StatusPageProps) {
  const wordStyle = { '--status-word-em': wordWidthEm } as CSSProperties

  return (
    <main className={styles.page}>
      <h1 className={styles.word} style={wordStyle}>
        {word}
      </h1>
      <p className={styles.sentence}>{sentence}</p>
      <div className={styles.actions}>{children}</div>
    </main>
  )
}
