'use client'

import { useEffect, useLayoutEffect, type RefObject } from 'react'

/** Smallest size the featured title may take before a long word is cut. */
export const TITLE_MIN_FONT_SIZE = 36

// useLayoutEffect warns when the page is rendered on the server
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

/**
 * Width of the widest word of `words`, laid out in `el`'s own font (same
 * family, stretch, case and size), on one line.
 */
function widestWord(el: HTMLElement, words: string[]): number {
  const probe = document.createElement('span')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText = 'position:absolute;top:0;left:0;visibility:hidden;white-space:nowrap;pointer-events:none'
  el.appendChild(probe)
  let widest = 0
  for (const word of words) {
    probe.textContent = word
    widest = Math.max(widest, probe.getBoundingClientRect().width)
  }
  el.removeChild(probe)
  return widest
}

/**
 * Shrinks the title so that its longest word fits the column: a word is never
 * cut in the middle. The size starts from the stylesheet's (clamp) and stops
 * at TITLE_MIN_FONT_SIZE; only below that does the stylesheet's
 * `overflow-wrap: break-word` cut the word, as a last resort.
 */
export function fitTitle(el: HTMLElement): void {
  el.style.fontSize = ''
  const words = (el.textContent ?? '').split(/\s+/).filter(Boolean)
  const available = el.clientWidth
  if (words.length === 0 || available === 0) return

  const base = parseFloat(getComputedStyle(el).fontSize)
  let widest = widestWord(el, words)
  if (widest <= available) return

  // Text width grows in step with the font size: one guess, then a few
  // one-pixel steps for rounding and hinting
  let size = Math.max(TITLE_MIN_FONT_SIZE, Math.floor((base * available) / widest))
  el.style.fontSize = `${size}px`
  widest = widestWord(el, words)
  while (widest > available && size > TITLE_MIN_FONT_SIZE) {
    size -= 1
    el.style.fontSize = `${size}px`
    widest = widestWord(el, words)
  }
}

/**
 * Keeps `fitTitle` applied to the heading: when the title changes, when the
 * column is resized and once the display font has loaded (it is wider than the
 * fallback font).
 */
export function useFitTitle(ref: RefObject<HTMLElement>, title: string): void {
  useIsomorphicLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    fitTitle(el)

    let cancelled = false
    document.fonts?.ready.then(() => {
      if (!cancelled) fitTitle(el)
    })

    // The column's width, not the heading's: its height changes with the size
    const column = el.parentElement
    let observer: ResizeObserver | null = null
    if (column && typeof ResizeObserver !== 'undefined') {
      let lastWidth = column.clientWidth
      observer = new ResizeObserver(() => {
        if (column.clientWidth === lastWidth) return
        lastWidth = column.clientWidth
        fitTitle(el)
      })
      observer.observe(column)
    }

    return () => {
      cancelled = true
      observer?.disconnect()
    }
  }, [ref, title])
}
