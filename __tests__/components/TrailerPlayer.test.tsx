// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import { createRef, type ImgHTMLAttributes } from 'react'
import TrailerPlayer, { type TrailerPlayerRef } from '@/components/TrailerPlayer/TrailerPlayer'

vi.mock('next/image', () => ({
  default: ({ alt }: ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt} />
  ),
}))

interface FakePlayerOptions {
  events: { onReady: () => void }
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

  constructor(_elementId: string, private options: FakePlayerOptions) {
    FakePlayer.last = this
  }

  becomeReady() {
    this.mute = vi.fn()
    this.unMute = vi.fn()
    this.setVolume = vi.fn()
    this.options.events.onReady()
  }
}

function renderTrailer() {
  const ref = createRef<TrailerPlayerRef>()
  const onMuteChange = vi.fn()
  render(<TrailerPlayer ref={ref} youtubeKey="abc123" backdropUrl="/backdrop.jpg" onMuteChange={onMuteChange} />)
  const player = FakePlayer.last
  if (!player || !ref.current) throw new Error('The trailer player was not created')
  return { ref, onMuteChange, player }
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
