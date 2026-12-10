/**
 * NextEpisodeOverlay - the « next episode » card, shown during the credits.
 *
 * Look (mock-up validated by Lionel, after FRONT-5): a card at the bottom
 * right of the video, with « À SUIVRE DANS 5 » and a « Fermer » pill above
 * it. The card shows the episode's 16:9 still with a round white button in
 * its middle, ringed by the countdown, then the series, « S2 · É2 Titre » and
 * the episode's length.
 *
 * Behaviour:
 * - the whole card is one button: a click, a tap or OK on the remote starts
 *   the next episode at once; « Fermer » cancels and lets this one end
 * - on arrival the selection goes to the card, unless someone is using the
 *   player's controls at that moment
 * - arrows move between the card and « Fermer » (right or up to « Fermer »,
 *   left or down back to the card) instead of seeking the video
 * - every other key (Escape, Back, Space) keeps the player's behaviour
 *
 * When, how long and which episode stay with useNextEpisode: this component
 * only shows the countdown it is given.
 */

'use client'

import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import TmdbImage from '@/components/TmdbImage/TmdbImage'
import { IMAGE_SIZES } from '@/lib/images/image-sizes'
import styles from './SimpleVideoPlayer.module.css'
import type { NextEpisodeInfo } from './types'
import {
  countdownRingProgress,
  formatEpisodeRuntime,
  nextEpisodeAccessibleName,
  nextEpisodeHeading,
} from './utils/nextEpisodeCard'

interface NextEpisodeOverlayProps {
  nextEpisode: NextEpisodeInfo
  /** Name of the series, first line of the card */
  seriesTitle?: string
  /** Length of the next episode in minutes, third line of the card */
  runtimeMinutes?: number
  /** Seconds left before the next episode starts by itself */
  countdown: number
  /** Length of the whole countdown, in seconds (empty ring → full ring) */
  countdownTotal: number
  /** The player's controls are on screen: the card moves up above them */
  controlsVisible: boolean
  onPlayNow: () => void
  onCancel: () => void
}

/** Ring of 64px drawn with a 3px stroke: its circle runs through the middle of the stroke */
const RING_SIZE = 64
const RING_STROKE = 3
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

const ARROW_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])

/** True when the person asked their system for less motion */
function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

const NextEpisodeOverlay = memo(function NextEpisodeOverlay({
  nextEpisode,
  seriesTitle,
  runtimeMinutes,
  countdown,
  countdownTotal,
  controlsVisible,
  onPlayNow,
  onCancel,
}: NextEpisodeOverlayProps) {
  const sectionRef = useRef<HTMLElement>(null)
  const cardRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  // Read once, on arrival: the selection is placed only then
  const controlsVisibleOnArrival = useRef(controlsVisible)
  const [reducedMotion] = useState(prefersReducedMotion)
  // False for the first frame: the ring is drawn empty, then moves
  const [ringStarted, setRingStarted] = useState(false)

  // On arrival, the selection goes to the card, so OK starts the episode.
  // Not while someone is using the controls: they are on screen and the
  // selection is on one of them.
  useEffect(() => {
    const section = sectionRef.current
    const player = section?.parentElement
    const active = document.activeElement
    const usingControls = controlsVisibleOnArrival.current
      && active instanceof HTMLElement
      && active !== document.body
      && Boolean(player?.contains(active))
      && !section?.contains(active)
    if (!usingControls) {
      cardRef.current?.focus({ preventScroll: true })
    }
  }, [])

  // Starts the ring's motion once its empty state has been drawn: a CSS
  // transition needs a value to start from
  useEffect(() => {
    if (reducedMotion) return
    const frame = requestAnimationFrame(() => setRingStarted(true))
    return () => cancelAnimationFrame(frame)
  }, [reducedMotion])

  // Smooth ring: each second it heads, in one linear second, for where it must
  // be at the next tick, so it is full when the countdown reaches zero.
  // Reduced motion: it steps with the countdown, without transition.
  const ringProgress = reducedMotion
    ? countdownRingProgress(countdown, countdownTotal)
    : ringStarted
      ? countdownRingProgress(countdown - 1, countdownTotal)
      : 0

  // Arrows move between the card and « Fermer »; they never move the video
  // (the player's ±10 s shortcuts) while the selection is here. The
  // shortcuts skip a key whose default is prevented (useKeyboardShortcuts):
  // stopping the key is not enough, React and the shortcuts both listen on
  // the document.
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!ARROW_KEYS.has(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    const towardsClose = event.key === 'ArrowRight' || event.key === 'ArrowUp'
    if (towardsClose && event.target === cardRef.current) {
      closeRef.current?.focus({ preventScroll: true })
    } else if (!towardsClose && event.target === closeRef.current) {
      cardRef.current?.focus({ preventScroll: true })
    }
  }

  const runtime = formatEpisodeRuntime(runtimeMinutes)

  return (
    <section
      ref={sectionRef}
      className={`${styles.nextEpisodeOverlay} ${controlsVisible ? styles.nextEpisodeLifted : ''}`}
      aria-label="Épisode suivant"
      onKeyDown={handleKeyDown}
    >
      <div className={styles.nextEpisodeHeader}>
        <p className={styles.nextEpisodeCountdown}>À suivre dans {countdown}</p>
        <button
          ref={closeRef}
          type="button"
          className={styles.nextEpisodeClose}
          onClick={onCancel}
        >
          <X size={18} strokeWidth={1.5} aria-hidden="true" />
          Fermer
        </button>
      </div>

      <button
        ref={cardRef}
        type="button"
        className={styles.nextEpisodeCard}
        onClick={onPlayNow}
        aria-label={nextEpisodeAccessibleName(nextEpisode)}
      >
        <span className={styles.nextEpisodeThumbnail}>
          {nextEpisode.thumbnail && (
            <TmdbImage
              src={nextEpisode.thumbnail}
              kind="still"
              sizes={IMAGE_SIZES.playerNextEpisode}
              alt=""
              fill
              style={{ objectFit: 'cover' }}
            />
          )}
          <span className={styles.nextEpisodeMark} aria-hidden="true">
            <svg
              className={styles.nextEpisodeRing}
              width={RING_SIZE}
              height={RING_SIZE}
              viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
              data-progress={ringProgress.toFixed(2)}
            >
              <circle
                className={styles.nextEpisodeRingTrack}
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                fill="none"
                strokeWidth={RING_STROKE}
              />
              {/* Starts at the top and fills clockwise */}
              <circle
                className={styles.nextEpisodeRingFill}
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                fill="none"
                strokeWidth={RING_STROKE}
                strokeDasharray={RING_LENGTH}
                transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
                style={{ strokeDashoffset: RING_LENGTH * (1 - ringProgress) }}
              />
            </svg>
            {/* « Next episode »: the rust triangle of « Lire », then a bar */}
            <span className={styles.nextEpisodeDisc}>
              <svg width="18" height="16" viewBox="0 0 18 16">
                <path d="M2 1.5l10 6.5-10 6.5z" className={styles.playIcon} />
                <rect x="13" y="1.5" width="2.5" height="13" rx="0.5" className={styles.nextEpisodeBar} />
              </svg>
            </span>
          </span>
        </span>

        <span className={styles.nextEpisodeInfo}>
          {seriesTitle && <span className={styles.nextEpisodeSeries}>{seriesTitle}</span>}
          <span className={styles.nextEpisodeTitle}>{nextEpisodeHeading(nextEpisode)}</span>
          {runtime && <span className={styles.nextEpisodeRuntime}>{runtime}</span>}
        </span>
      </button>
    </section>
  )
})

export default NextEpisodeOverlay
