/**
 * PosterRow - a titled row of posters that scrolls sideways.
 * Shared by every row of Films and Séries (MovieRow, ContinueWatchingRow):
 * the cards are its children. Scrolling works with the mouse (arrows on
 * hover), the finger, the trackpad, and the keyboard or TV remote (moving the
 * focus from card to card scrolls the row).
 */

'use client'

import { useState, useRef, useEffect, useCallback, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import styles from './PosterRow.module.css'

type PosterRowProps = {
  title: string
  /** Number of cards: the arrows are re-evaluated when it changes */
  itemCount: number
  children: ReactNode
}

export default function PosterRow({ title, itemCount, children }: PosterRowProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(false)

  const checkScrollability = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    setCanScrollLeft(el.scrollLeft > 20)
    setCanScrollRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 20)
  }, [])

  useEffect(() => {
    checkScrollability()
    const el = scrollRef.current
    if (!el) return
    el.addEventListener('scroll', checkScrollability)
    window.addEventListener('resize', checkScrollability)
    return () => {
      el.removeEventListener('scroll', checkScrollability)
      window.removeEventListener('resize', checkScrollability)
    }
  }, [checkScrollability, itemCount])

  const scroll = (direction: 'left' | 'right') => {
    const el = scrollRef.current
    if (!el) return
    // About three quarters of the visible width
    const scrollAmount = el.clientWidth * 0.75
    el.scrollBy({
      left: direction === 'left' ? -scrollAmount : scrollAmount,
      behavior: 'smooth'
    })
  }

  return (
    <section className={styles.row}>
      <h2 className={styles.title}>{title}</h2>

      <div className={styles.scrollContainer}>
        <button
          type="button"
          className={`${styles.navArrow} ${styles.navLeft} ${canScrollLeft ? styles.visible : ''}`}
          onClick={() => scroll('left')}
          aria-label="Précédent"
        >
          <ChevronLeft size={24} strokeWidth={1.5} aria-hidden="true" />
        </button>

        <div className={styles.scroll} ref={scrollRef}>
          {children}
        </div>

        <button
          type="button"
          className={`${styles.navArrow} ${styles.navRight} ${canScrollRight ? styles.visible : ''}`}
          onClick={() => scroll('right')}
          aria-label="Suivant"
        >
          <ChevronRight size={24} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
    </section>
  )
}

/** Same footprint as a row, empty cards, until a lazy row comes into view. */
export function PosterRowPlaceholder({ title }: { title: string }) {
  return (
    <div className={styles.row} aria-hidden="true">
      <div className={styles.title}>{title}</div>
      <div className={styles.scrollContainer}>
        <div className={`${styles.scroll} ${styles.placeholderScroll}`}>
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className={styles.placeholderCard} />
          ))}
        </div>
      </div>
    </div>
  )
}
