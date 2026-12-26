// @vitest-environment jsdom
/**
 * The player's progress bar under a pointer (BARRE-TACTILE): the same gesture
 * with a finger, a mouse or a pen. The bar and the times follow the pointer,
 * the video seeks once, on release; a conversion in progress holds the seek
 * back; a cancelled gesture leaves the video where it was.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react'
import type { ComponentProps } from 'react'
import PlayerControls from '@/components/SimpleVideoPlayer/PlayerControls'

type Props = ComponentProps<typeof PlayerControls>

/** Bar drawn from x = 100 to x = 300: 1 px is 0.5 % of the video */
const BAR = { left: 100, width: 200 }
/** 1000 s video: 1 px of the bar is 5 s */
const DURATION = 1000

/** Stands for the <video>: counts every write to currentTime */
function fakeVideo(start = 0) {
  const seeks: number[] = []
  let time = start
  const video = {
    duration: DURATION,
    get currentTime() { return time },
    set currentTime(value: number) { time = value; seeks.push(value) },
  }
  return { video: video as unknown as HTMLVideoElement, seeks }
}

function setup(overrides: Partial<Props> = {}) {
  const { video, seeks } = fakeVideo()
  const setIsDragging = vi.fn()
  const setSeekWarning = vi.fn()
  const props: Props = {
    showControls: true,
    currentTime: 0,
    duration: DURATION,
    buffered: 0,
    isPreTranscoded: false,
    maxSeekableTime: Infinity,
    src: '/api/hls?path=film.mkv&playlist=true',
    videoRef: { current: video },
    realDurationRef: { current: DURATION },
    setIsDragging,
    setSeekWarning,
    isPlaying: true,
    onPlayPause: () => {},
    onSkip: () => {},
    volume: 1,
    isMuted: false,
    onVolumeToggle: () => {},
    onVolumeChange: () => {},
    mediaType: 'movie',
    audioTracks: [],
    selectedAudio: 0,
    selectedSubtitle: null,
    isFullscreen: false,
    onShowEpisodes: () => {},
    subtitleTracks: [],
    subtitleOffset: 0,
    onAudioChange: () => {},
    onSubtitleChange: () => {},
    onSubtitleOffsetChange: () => {},
    onSubtitleOffsetReset: () => {},
    isDownloadingSubtitles: false,
    onDownloadSubtitles: async () => {},
    showSettingsMenu: false,
    onToggleSettings: () => {},
    settingsMenuRef: { current: null },
    onFullscreen: () => {},
    ...overrides,
  }
  const view = render(<PlayerControls {...props} />)
  const bar = screen.getByRole('slider', { name: 'Position de lecture' })
  bar.getBoundingClientRect = () => ({
    left: BAR.left, width: BAR.width, right: BAR.left + BAR.width,
    top: 0, bottom: 24, height: 24, x: BAR.left, y: 0, toJSON: () => ({}),
  })
  // jsdom has no pointer capture
  const capture = vi.fn()
  const release = vi.fn()
  const captured = new Set<number>()
  bar.setPointerCapture = (id: number) => { captured.add(id); capture(id) }
  bar.releasePointerCapture = (id: number) => { captured.delete(id); release(id) }
  bar.hasPointerCapture = (id: number) => captured.has(id)

  const rerender = (next: Partial<Props>) => view.rerender(<PlayerControls {...props} {...next} />)
  return { bar, seeks, setIsDragging, setSeekWarning, capture, release, rerender }
}

/** A pointer event of the bar; jsdom's PointerEvent may ignore some fields */
function pointer(
  bar: HTMLElement,
  type: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel',
  clientX: number,
  { pointerType = 'touch', pointerId = 1, button = 0 } = {},
) {
  const event = new MouseEvent(type.toLowerCase(), { bubbles: true, cancelable: true, clientX, button })
  Object.defineProperties(event, {
    pointerId: { value: pointerId },
    pointerType: { value: pointerType },
  })
  fireEvent(bar, event)
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('PlayerControls: scrubbing the progress bar', () => {
  for (const pointerType of ['touch', 'mouse', 'pen']) {
    it(`${pointerType}: the bar and the times follow the pointer, one seek on release`, () => {
      const { bar, seeks, setIsDragging, capture, release } = setup()

      pointer(bar, 'pointerDown', 120, { pointerType })
      expect(capture).toHaveBeenCalledWith(1)
      expect(setIsDragging).toHaveBeenLastCalledWith(true)
      expect(bar.className).toContain('dragging')
      expect(bar.getAttribute('aria-valuenow')).toBe('100')

      pointer(bar, 'pointerMove', 160, { pointerType })
      pointer(bar, 'pointerMove', 200, { pointerType })
      pointer(bar, 'pointerMove', 250, { pointerType })
      // 250 px is 75 % of the bar: 750 s, 12:30
      expect(bar.getAttribute('aria-valuenow')).toBe('750')
      expect(bar.getAttribute('aria-valuetext')).toBe('12:30 sur 16:40')
      expect(screen.getByText('12:30')).toBeTruthy()
      expect(bar.querySelector<HTMLElement>('[class*="progressThumb"]')?.style.left).toBe('75%')
      // Nothing sent to the video while the pointer is down
      expect(seeks).toEqual([])

      pointer(bar, 'pointerUp', 250, { pointerType })
      expect(seeks).toEqual([750])
      expect(setIsDragging).toHaveBeenLastCalledWith(false)
      expect(release).toHaveBeenCalledWith(1)
      expect(bar.className).not.toContain('dragging')
    })
  }

  it('a press and release without moving seeks once, and the click that follows does nothing', () => {
    const { bar, seeks } = setup()

    pointer(bar, 'pointerDown', 200, { pointerType: 'mouse' })
    pointer(bar, 'pointerUp', 200, { pointerType: 'mouse' })
    // Browsers then send the compatibility mouse events and the click
    fireEvent.mouseDown(bar, { clientX: 200 })
    fireEvent.mouseUp(bar, { clientX: 200 })
    fireEvent.click(bar, { clientX: 200 })

    expect(seeks).toEqual([500])
  })

  it('keeps the released position on screen until the video reports its time', () => {
    const { bar, rerender } = setup()

    pointer(bar, 'pointerDown', 120)
    pointer(bar, 'pointerUp', 200)
    // The video has not reported yet: no jump back to 0
    expect(bar.getAttribute('aria-valuenow')).toBe('500')

    rerender({ currentTime: 501 })
    expect(bar.getAttribute('aria-valuenow')).toBe('501')
  })

  it('ignores the video\'s own time while the pointer is down', () => {
    const { bar, rerender } = setup()

    pointer(bar, 'pointerDown', 200)
    rerender({ currentTime: 3 })
    expect(bar.getAttribute('aria-valuenow')).toBe('500')
  })

  it('pointercancel ends the drag without any seek', () => {
    const { bar, seeks, setIsDragging, setSeekWarning } = setup({ currentTime: 40 })

    pointer(bar, 'pointerDown', 120)
    pointer(bar, 'pointerMove', 280)
    pointer(bar, 'pointerCancel', 280)

    expect(seeks).toEqual([])
    expect(setIsDragging).toHaveBeenLastCalledWith(false)
    expect(setSeekWarning).not.toHaveBeenCalled()
    expect(bar.className).not.toContain('dragging')
    // Back to where the video is
    expect(bar.getAttribute('aria-valuenow')).toBe('40')

    // A late release of the cancelled pointer does nothing either
    pointer(bar, 'pointerUp', 280)
    expect(seeks).toEqual([])
  })

  it('a conversion in progress: the bar stops at what is available, one seek, the message', () => {
    vi.useFakeTimers()
    const { bar, seeks, setSeekWarning } = setup({ maxSeekableTime: 300 })

    pointer(bar, 'pointerDown', 120)
    pointer(bar, 'pointerMove', 280)
    // 280 px asks for 900 s; 300 s are converted: held 5 s before
    expect(bar.getAttribute('aria-valuenow')).toBe('295')
    expect(seeks).toEqual([])

    pointer(bar, 'pointerUp', 280)
    expect(seeks).toEqual([295])
    expect(setSeekWarning).toHaveBeenLastCalledWith('Transcodage en cours... Disponible jusqu\'à 5:00')

    act(() => { vi.advanceTimersByTime(3000) })
    expect(setSeekWarning).toHaveBeenLastCalledWith(null)
  })

  it('a conversion in progress: a release inside what is available seeks there, no message', () => {
    const { bar, seeks, setSeekWarning } = setup({ maxSeekableTime: 300 })

    pointer(bar, 'pointerDown', 280)
    pointer(bar, 'pointerMove', 140)
    pointer(bar, 'pointerUp', 140)

    expect(seeks).toEqual([200])
    expect(setSeekWarning).toHaveBeenLastCalledWith(null)
  })

  it('a pre-transcoded file is never held back', () => {
    const { bar, seeks, setSeekWarning } = setup({ maxSeekableTime: 300, isPreTranscoded: true })

    pointer(bar, 'pointerDown', 120)
    pointer(bar, 'pointerUp', 280)

    expect(seeks).toEqual([900])
    expect(setSeekWarning).toHaveBeenLastCalledWith(null)
  })

  it('uses the real duration, not the one the video element reports', () => {
    // An HLS stream being converted reports a short duration
    const { bar, seeks } = setup({ realDurationRef: { current: 2000 }, duration: 2000 })

    pointer(bar, 'pointerDown', 200)
    pointer(bar, 'pointerUp', 200)

    expect(seeks).toEqual([1000])
  })

  it('a second finger and the mouse\'s other buttons do not move the video', () => {
    const { bar, seeks } = setup()

    pointer(bar, 'pointerDown', 200, { pointerType: 'mouse', button: 2 })
    pointer(bar, 'pointerUp', 200, { pointerType: 'mouse', button: 2 })
    expect(seeks).toEqual([])

    pointer(bar, 'pointerDown', 120, { pointerId: 1 })
    pointer(bar, 'pointerDown', 280, { pointerId: 2 })
    pointer(bar, 'pointerMove', 280, { pointerId: 2 })
    pointer(bar, 'pointerUp', 280, { pointerId: 2 })
    expect(seeks).toEqual([])
    expect(bar.getAttribute('aria-valuenow')).toBe('100')

    pointer(bar, 'pointerUp', 160, { pointerId: 1 })
    expect(seeks).toEqual([300])
  })

  it('stays a slider the keyboard can select', () => {
    const { bar } = setup({ currentTime: 125 })

    expect(bar.getAttribute('tabindex')).toBe('0')
    expect(bar.getAttribute('aria-valuemin')).toBe('0')
    expect(bar.getAttribute('aria-valuemax')).toBe('1000')
    expect(bar.getAttribute('aria-valuenow')).toBe('125')
    expect(bar.getAttribute('aria-valuetext')).toBe('2:05 sur 16:40')
  })
})
