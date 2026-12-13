// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import { createRef, type ImgHTMLAttributes } from 'react'
import { readFileSync } from 'fs'
import path from 'path'
import TrailerPlayer, {
  type TrailerPlayerRef,
  TRAILER_REVEAL_DELAY_MS,
  TRAILER_STALL_GRACE_MS,
  TRAILER_END_LEAD_S,
} from '@/components/TrailerPlayer/TrailerPlayer'

vi.mock('next/image', () => ({
  default: ({ alt }: ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt} />
  ),
}))

interface FakePlayerOptions {
  events: { onReady: () => void; onStateChange: (event: { data: number }) => void }
}

/**
 * Stand-in for YT.Player, faithful on the one point that matters here: the
 * object exists as soon as it is created, but mute / unMute / setVolume are
 * only there once the iframe has loaded (onReady).
 */
class FakePlayer {
  static last: FakePlayer | null = null
  destroy = vi.fn()
  mute?: () => void
  unMute?: () => void
  setVolume?: (volume: number) => void
  unloadModule?: (module: string) => void
  getDuration?: () => number
  getCurrentTime?: () => number
  // Set to false to stand for a YouTube API that dropped unloadModule
  static withUnloadModule = true

  constructor(elementId: string, private options: FakePlayerOptions) {
    FakePlayer.last = this
    // Like YouTube: the placeholder div is replaced by the player's iframe
    const placeholder = document.getElementById(elementId)
    const frame = document.createElement('iframe')
    placeholder?.replaceWith(frame)
  }

  becomeReady() {
    this.mute = vi.fn()
    this.unMute = vi.fn()
    this.setVolume = vi.fn()
    if (FakePlayer.withUnloadModule) this.unloadModule = vi.fn()
    this.options.events.onReady()
  }

  changeState(data: number) {
    this.options.events.onStateChange({ data })
  }
}

function renderTrailer() {
  const ref = createRef<TrailerPlayerRef>()
  const onMuteChange = vi.fn()
  const onEnded = vi.fn()
  const view = render(
    <TrailerPlayer ref={ref} youtubeKey="abc123" backdropUrl="/backdrop.jpg" onMuteChange={onMuteChange} onEnded={onEnded} />
  )
  const player = FakePlayer.last
  if (!player || !ref.current) throw new Error('The trailer player was not created')
  return { ref, onMuteChange, onEnded, player, view }
}

describe('TrailerPlayer before the YouTube player is ready', () => {
  beforeEach(() => {
    FakePlayer.last = null
    vi.stubGlobal('YT', { Player: FakePlayer })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('does not throw when asked to mute while the player is still loading', () => {
    // What the films page does when a movie is opened: the hero trailer is
    // told to mute, whether or not its player has finished loading
    const { ref, onMuteChange, player } = renderTrailer()
    expect(player.mute).toBeUndefined()

    expect(() => act(() => ref.current?.mute())).not.toThrow()
    // Nothing changed: the trailer starts muted
    expect(onMuteChange).not.toHaveBeenCalled()
    expect(ref.current?.isMuted()).toBe(true)
  })

  it('does not throw when the sound button is used while the player is still loading', () => {
    const { ref, onMuteChange } = renderTrailer()

    expect(() => act(() => ref.current?.toggleMute())).not.toThrow()
    expect(onMuteChange).not.toHaveBeenCalled()
    expect(ref.current?.isMuted()).toBe(true)
  })

  it('mutes and unmutes normally once the player is ready', () => {
    const { ref, onMuteChange, player } = renderTrailer()
    act(() => player.becomeReady())

    act(() => ref.current?.toggleMute())
    expect(player.unMute).toHaveBeenCalledTimes(1)
    expect(player.setVolume).toHaveBeenCalledWith(50)
    expect(onMuteChange).toHaveBeenLastCalledWith(false)
    expect(ref.current?.isMuted()).toBe(false)

    act(() => ref.current?.mute())
    expect(player.mute).toHaveBeenCalledTimes(1)
    expect(onMuteChange).toHaveBeenLastCalledWith(true)
    expect(ref.current?.isMuted()).toBe(true)
  })

  it('is not usable any more once it has been destroyed', () => {
    const { ref, player } = renderTrailer()
    act(() => player.becomeReady())
    const handle = ref.current

    cleanup()

    expect(player.destroy).toHaveBeenCalledTimes(1)
    expect(() => handle?.mute()).not.toThrow()
    expect(player.mute).not.toHaveBeenCalled()
  })
})

// FRONT-2: automatic YouTube captions printed a dark band of text under the
// featured film's buttons; the trailer is a muted backdrop and shows none.
describe('TrailerPlayer captions', () => {
  beforeEach(() => {
    FakePlayer.last = null
    FakePlayer.withUnloadModule = true
    vi.stubGlobal('YT', { Player: FakePlayer })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('unloads the captions each time playback starts', () => {
    const { player } = renderTrailer()
    act(() => player.becomeReady())

    act(() => player.changeState(1))
    expect(player.unloadModule).toHaveBeenCalledWith('captions')
    expect(player.unloadModule).toHaveBeenCalledWith('cc')
  })

  it('leaves the player alone on other states', () => {
    const { player } = renderTrailer()
    act(() => player.becomeReady())

    act(() => player.changeState(3))
    expect(player.unloadModule).not.toHaveBeenCalled()
  })

  it('keeps playing when YouTube no longer offers unloadModule', () => {
    FakePlayer.withUnloadModule = false
    const { player } = renderTrailer()
    act(() => player.becomeReady())

    expect(() => act(() => player.changeState(1))).not.toThrow()
  })
})

// DECISIONS.md 2026-12-12: nothing of YouTube's own may show on a trailer
describe('TrailerPlayer hides everything YouTube draws', () => {
  beforeEach(() => {
    FakePlayer.last = null
    FakePlayer.withUnloadModule = true
    vi.stubGlobal('YT', { Player: FakePlayer })
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const PLAYING = 1
  const ENDED = 0
  const PAUSED = 2
  const BUFFERING = 3

  function backdropShown(view: ReturnType<typeof render>): boolean {
    return view.getByTestId('trailer-backdrop').getAttribute('data-shown') === 'true'
  }

  it('lays a transparent layer over the video, after it in the page', () => {
    const { view } = renderTrailer()
    const player = view.getByTestId('trailer-player')
    const shield = view.getByTestId('trailer-shield')
    expect(shield.getAttribute('aria-hidden')).toBe('true')
    expect(player.compareDocumentPosition(shield) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('keeps the YouTube frame out of the Tab order and away from the pointer', () => {
    const { view, player } = renderTrailer()
    act(() => player.becomeReady())
    const frame = view.container.querySelector('iframe')
    expect(frame).not.toBeNull()
    expect(frame?.getAttribute('tabindex')).toBe('-1')
    expect(frame?.getAttribute('aria-hidden')).toBe('true')
    expect(view.getByTestId('trailer-player').hasAttribute('inert')).toBe(true)

    // The styles: the frame takes no pointer event, the layer over it takes them all
    const css = readFileSync(path.resolve(__dirname, '../../components/TrailerPlayer/TrailerPlayer.module.css'), 'utf8')
    const block = (selector: string) => css.slice(css.indexOf(selector + ' {'), css.indexOf('}', css.indexOf(selector + ' {')))
    expect(block('.player :global(iframe)')).toContain('pointer-events: none')
    expect(block('.player')).toContain('pointer-events: none')
    expect(block('.shield')).toContain('pointer-events: auto')
    expect(block('.container')).toContain('overflow: hidden')
  })

  it('keeps the picture while the player is only ready, not playing', () => {
    const { view, player } = renderTrailer()
    act(() => player.becomeReady())
    act(() => { vi.advanceTimersByTime(5000) })
    expect(backdropShown(view)).toBe(true)
  })

  it('shows the video only a moment after it really starts', () => {
    const { view, player } = renderTrailer()
    act(() => player.becomeReady())
    act(() => player.changeState(PLAYING))
    expect(backdropShown(view)).toBe(true)

    act(() => { vi.advanceTimersByTime(TRAILER_REVEAL_DELAY_MS) })
    expect(backdropShown(view)).toBe(false)
  })

  it('waits about one second of real playback, not more', () => {
    expect(TRAILER_REVEAL_DELAY_MS).toBeGreaterThanOrEqual(500)
    expect(TRAILER_REVEAL_DELAY_MS).toBeLessThanOrEqual(1000)
    const { view, player } = renderTrailer()
    act(() => player.becomeReady())
    act(() => player.changeState(PLAYING))
    act(() => { vi.advanceTimersByTime(TRAILER_REVEAL_DELAY_MS - 1) })
    expect(backdropShown(view)).toBe(true)
    act(() => { vi.advanceTimersByTime(1) })
    expect(backdropShown(view)).toBe(false)
  })

  it('waits the same short time on a touch screen (phone, tablet)', () => {
    // Lionel's choice, 2026-12-13: no device detection, one short wait everywhere
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: /coarse|hover: none/.test(query),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true })
    try {
      const { view, player } = renderTrailer()
      act(() => player.becomeReady())
      act(() => player.changeState(PLAYING))
      act(() => { vi.advanceTimersByTime(TRAILER_REVEAL_DELAY_MS) })
      expect(backdropShown(view)).toBe(false)
    } finally {
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true })
    }
  })

  it('brings the picture back at once when the video pauses', () => {
    const { view, player } = renderTrailer()
    act(() => player.becomeReady())
    act(() => player.changeState(PLAYING))
    act(() => { vi.advanceTimersByTime(TRAILER_REVEAL_DELAY_MS) })

    act(() => player.changeState(PAUSED))
    expect(backdropShown(view)).toBe(true)
  })

  it('lets a short stall through, and covers a longer one', () => {
    const { view, player } = renderTrailer()
    act(() => player.becomeReady())
    act(() => player.changeState(PLAYING))
    act(() => { vi.advanceTimersByTime(TRAILER_REVEAL_DELAY_MS) })

    act(() => player.changeState(BUFFERING))
    act(() => { vi.advanceTimersByTime(TRAILER_STALL_GRACE_MS - 100) })
    act(() => player.changeState(PLAYING))
    act(() => { vi.advanceTimersByTime(TRAILER_STALL_GRACE_MS) })
    expect(backdropShown(view)).toBe(false)

    act(() => player.changeState(BUFFERING))
    act(() => { vi.advanceTimersByTime(TRAILER_STALL_GRACE_MS) })
    expect(backdropShown(view)).toBe(true)
  })

  it('brings the picture back before the end, and still reports the end', () => {
    const { view, player, onEnded } = renderTrailer()
    act(() => player.becomeReady())
    let now = 10
    player.getDuration = () => 60
    player.getCurrentTime = () => now
    act(() => player.changeState(PLAYING))
    act(() => { vi.advanceTimersByTime(TRAILER_REVEAL_DELAY_MS) })
    expect(backdropShown(view)).toBe(false)

    now = 60 - TRAILER_END_LEAD_S + 0.5
    act(() => { vi.advanceTimersByTime(1000) })
    expect(backdropShown(view)).toBe(true)
    expect(onEnded).not.toHaveBeenCalled()

    act(() => player.changeState(ENDED))
    expect(backdropShown(view)).toBe(true)
    expect(onEnded).toHaveBeenCalledTimes(1)
  })

  it('covers the video again at the end when the time could not be read', () => {
    const { view, player, onEnded } = renderTrailer()
    act(() => player.becomeReady())
    act(() => player.changeState(PLAYING))
    act(() => { vi.advanceTimersByTime(TRAILER_REVEAL_DELAY_MS) })

    act(() => player.changeState(ENDED))
    expect(backdropShown(view)).toBe(true)
    expect(onEnded).toHaveBeenCalledTimes(1)
  })
})
