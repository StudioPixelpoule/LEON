// @vitest-environment jsdom
/**
 * The player's controls while the progress bar is dragged (BARRE-TACTILE): a
 * finger on the bar sends no mouse move, so the 3 s timer must not hide them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useControlsVisibility } from '@/components/SimpleVideoPlayer/hooks/useControlsVisibility'

const videoRef = { current: null }

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useControlsVisibility', () => {
  it('hides the controls 3 s after the video starts playing', () => {
    const { result } = renderHook(() => useControlsVisibility({ videoRef, isPlaying: true, showSettingsMenu: false }))
    expect(result.current.showControls).toBe(true)
    act(() => { vi.advanceTimersByTime(3000) })
    expect(result.current.showControls).toBe(false)
  })

  it('keeps them while the bar is dragged, then hides them 3 s after the release', () => {
    const { result, rerender } = renderHook(
      ({ isDragging }) => useControlsVisibility({ videoRef, isPlaying: true, showSettingsMenu: false, isDragging }),
      { initialProps: { isDragging: false } },
    )
    act(() => { vi.advanceTimersByTime(2000) })

    rerender({ isDragging: true })
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(result.current.showControls).toBe(true)

    // A mouse move during the drag does not start the timer either
    act(() => { result.current.handleMouseMove() })
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(result.current.showControls).toBe(true)

    rerender({ isDragging: false })
    act(() => { vi.advanceTimersByTime(2999) })
    expect(result.current.showControls).toBe(true)
    act(() => { vi.advanceTimersByTime(1) })
    expect(result.current.showControls).toBe(false)
  })

  it('brings hidden controls back when a drag starts', () => {
    const { result, rerender } = renderHook(
      ({ isDragging }) => useControlsVisibility({ videoRef, isPlaying: true, showSettingsMenu: false, isDragging }),
      { initialProps: { isDragging: false } },
    )
    act(() => { vi.advanceTimersByTime(3000) })
    expect(result.current.showControls).toBe(false)

    rerender({ isDragging: true })
    expect(result.current.showControls).toBe(true)
  })
})
