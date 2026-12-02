// @vitest-environment jsdom
/**
 * Duration of the video being played: read on the HLS playlist or on the
 * video element, never asked to the server, and reset when the source changes.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook, act, cleanup } from '@testing-library/react'
import {
  UNKNOWN_DURATION,
  mediaElementDuration,
  nextDuration,
  playlistDuration,
} from '@/lib/playback-duration'
import { usePlaybackDuration } from '@/components/SimpleVideoPlayer/hooks/usePlaybackDuration'

describe('playlistDuration', () => {
  it('gives the total duration of a finished playlist', () => {
    expect(playlistDuration({ live: false, totalduration: 5400.04 })).toBe(5400.04)
  })

  it('does not know the duration of a playlist that is still growing', () => {
    expect(playlistDuration({ live: true, totalduration: 120 })).toBe(UNKNOWN_DURATION)
  })

  it('does not know the duration of an empty or broken playlist', () => {
    expect(playlistDuration({ live: false, totalduration: 0 })).toBe(UNKNOWN_DURATION)
    expect(playlistDuration({ live: false, totalduration: NaN })).toBe(UNKNOWN_DURATION)
    expect(playlistDuration({ live: false, totalduration: -3 })).toBe(UNKNOWN_DURATION)
  })
})

describe('mediaElementDuration', () => {
  it('keeps a real duration', () => {
    expect(mediaElementDuration(1325.5)).toBe(1325.5)
  })

  it('is unknown before the metadata (NaN) and for a stream (Infinity)', () => {
    expect(mediaElementDuration(NaN)).toBe(UNKNOWN_DURATION)
    expect(mediaElementDuration(Infinity)).toBe(UNKNOWN_DURATION)
    expect(mediaElementDuration(0)).toBe(UNKNOWN_DURATION)
  })
})

describe('nextDuration: which source wins', () => {
  it('HLS.js playback: the playlist sets the duration', () => {
    expect(nextDuration(UNKNOWN_DURATION, { from: 'playlist', seconds: 5400 })).toBe(5400)
  })

  it('HLS.js playback: the playlist replaces what the video element said', () => {
    expect(nextDuration(5399.9, { from: 'playlist', seconds: 5400 })).toBe(5400)
  })

  it('HLS.js playback: the video element does not replace the playlist', () => {
    expect(nextDuration(5400, { from: 'element', seconds: 5399.9 })).toBe(5400)
  })

  it('direct playback and native HLS: the video element sets the duration', () => {
    expect(nextDuration(UNKNOWN_DURATION, { from: 'element', seconds: 1325.5 })).toBe(1325.5)
  })

  it('stays unknown while no source has a usable duration', () => {
    expect(nextDuration(UNKNOWN_DURATION, { from: 'element', seconds: NaN })).toBe(UNKNOWN_DURATION)
    expect(nextDuration(UNKNOWN_DURATION, { from: 'element', seconds: Infinity })).toBe(UNKNOWN_DURATION)
    expect(nextDuration(UNKNOWN_DURATION, { from: 'playlist', seconds: 0 })).toBe(UNKNOWN_DURATION)
  })

  it('an unusable report never erases a known duration', () => {
    expect(nextDuration(5400, { from: 'playlist', seconds: NaN })).toBe(5400)
    expect(nextDuration(5400, { from: 'element', seconds: Infinity })).toBe(5400)
  })
})

describe('usePlaybackDuration', () => {
  const EPISODE_1 = '/api/hls?path=%2Fseries%2Fs01e01.mkv&playlist=true'
  const EPISODE_2 = '/api/hls?path=%2Fseries%2Fs01e02.mkv&playlist=true'

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('is unknown until a source reports a duration', () => {
    const { result } = renderHook(({ src }) => usePlaybackDuration(src), {
      initialProps: { src: EPISODE_1 },
    })
    expect(result.current.duration).toBe(0)
    expect(result.current.realDurationRef.current).toBe(0)
  })

  it('exposes the reported duration as state and as ref', () => {
    const { result } = renderHook(({ src }) => usePlaybackDuration(src), {
      initialProps: { src: EPISODE_1 },
    })
    act(() => result.current.reportDuration({ from: 'playlist', seconds: 1320 }))
    expect(result.current.duration).toBe(1320)
    expect(result.current.realDurationRef.current).toBe(1320)
  })

  it('never asks the server for the duration', () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const { result, rerender } = renderHook(({ src }) => usePlaybackDuration(src), {
      initialProps: { src: EPISODE_1 },
    })
    act(() => result.current.reportDuration({ from: 'playlist', seconds: 1320 }))
    rerender({ src: EPISODE_2 })
    expect(fetchSpy).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('goes back to zero when the source changes, in every render', () => {
    // What a component rendering this hook can read, render after render
    const seen: Array<{ src: string; duration: number; ref: number }> = []
    const { result, rerender } = renderHook(
      ({ src }) => {
        const value = usePlaybackDuration(src)
        seen.push({ src, duration: value.duration, ref: value.realDurationRef.current })
        return value
      },
      { initialProps: { src: EPISODE_1 } }
    )
    act(() => result.current.reportDuration({ from: 'playlist', seconds: 1320 }))
    expect(result.current.duration).toBe(1320)

    rerender({ src: EPISODE_2 })

    expect(result.current.duration).toBe(0)
    expect(result.current.realDurationRef.current).toBe(0)
    const afterSwitch = seen.filter(entry => entry.src === EPISODE_2)
    expect(afterSwitch.length).toBeGreaterThan(0)
    for (const entry of afterSwitch) {
      expect(entry.duration).toBe(0)
      expect(entry.ref).toBe(0)
    }
  })

  it('takes the duration of the new source, longer or shorter', () => {
    const { result, rerender } = renderHook(({ src }) => usePlaybackDuration(src), {
      initialProps: { src: EPISODE_1 },
    })
    act(() => result.current.reportDuration({ from: 'playlist', seconds: 1320 }))

    rerender({ src: EPISODE_2 })
    act(() => result.current.reportDuration({ from: 'playlist', seconds: 2700 }))
    expect(result.current.duration).toBe(2700)
    expect(result.current.realDurationRef.current).toBe(2700)

    rerender({ src: EPISODE_1 })
    expect(result.current.duration).toBe(0)
    act(() => result.current.reportDuration({ from: 'element', seconds: 1320 }))
    expect(result.current.duration).toBe(1320)
  })

  it('keeps the duration when the component re-renders with the same source', () => {
    const { result, rerender } = renderHook(({ src }) => usePlaybackDuration(src), {
      initialProps: { src: EPISODE_1 },
    })
    act(() => result.current.reportDuration({ from: 'playlist', seconds: 1320 }))
    rerender({ src: EPISODE_1 })
    expect(result.current.duration).toBe(1320)
    expect(result.current.realDurationRef.current).toBe(1320)
  })
})
