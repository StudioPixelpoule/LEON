/**
 * usePlaybackDuration - duration of the video being played.
 *
 * One value, kept both as state (rendering) and as a ref (event handlers and
 * components that read it directly). It belongs to one source: when `src`
 * changes it is back to zero before anything else can read it.
 */

import { useState, useRef, useCallback, useEffect, type MutableRefObject } from 'react'
import { UNKNOWN_DURATION, nextDuration, type DurationReport } from '@/lib/playback-duration'

interface UsePlaybackDurationReturn {
  /** Seconds, 0 while unknown */
  duration: number
  /** Same value, readable outside of rendering */
  realDurationRef: MutableRefObject<number>
  /** Give a duration read on the playlist or on the video element */
  reportDuration: (report: DurationReport) => void
}

export function usePlaybackDuration(src: string): UsePlaybackDurationReturn {
  const [durationState, setDurationState] = useState<number>(UNKNOWN_DURATION)
  const realDurationRef = useRef<number>(UNKNOWN_DURATION)
  const durationSrcRef = useRef<string>(src)

  // New source: reset while rendering, so that neither this render nor any
  // hook called after this one sees the duration of the previous video.
  const sourceChanged = durationSrcRef.current !== src
  if (sourceChanged) {
    durationSrcRef.current = src
    realDurationRef.current = UNKNOWN_DURATION
    setDurationState(UNKNOWN_DURATION)
  }

  // Same reset once the new source is committed. By then the listeners of the
  // previous video are gone: nothing can bring its duration back afterwards.
  useEffect(() => {
    realDurationRef.current = UNKNOWN_DURATION
    setDurationState(UNKNOWN_DURATION)
  }, [src])

  const reportDuration = useCallback((report: DurationReport) => {
    const next = nextDuration(realDurationRef.current, report)
    if (next !== realDurationRef.current) {
      realDurationRef.current = next
      setDurationState(next)
    }
  }, [])

  return {
    duration: sourceChanged ? UNKNOWN_DURATION : durationState,
    realDurationRef,
    reportDuration,
  }
}
