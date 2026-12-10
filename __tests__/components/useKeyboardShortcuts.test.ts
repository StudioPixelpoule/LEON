// @vitest-environment jsdom
/**
 * The player's keyboard shortcuts (useKeyboardShortcuts): the arrows seek
 * ±10 s, unless an element of the player already used the key (the
 * next-episode card moving its selection), as on the page where React and
 * the shortcuts both listen on the document. No key is lost when the player
 * renders while the key is being handled.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook, cleanup, act } from '@testing-library/react'
import { useKeyboardShortcuts } from '@/components/SimpleVideoPlayer/hooks/useKeyboardShortcuts'

type Options = Parameters<typeof useKeyboardShortcuts>[0]

const videoRef = { current: document.createElement('video') }

/** The player's options, with new functions at each call, as at each render */
function optionsWith(actions: Partial<Options> = {}): Options {
  return {
    videoRef,
    onPlayPause: () => {},
    onSkip: () => {},
    onFullscreen: () => {},
    onToggleMute: () => {},
    onCloseSettings: () => {},
    showSettingsMenu: false,
    ...actions,
  }
}

function setup() {
  const onSkip = vi.fn()
  const onPlayPause = vi.fn()
  renderHook(() => useKeyboardShortcuts(optionsWith({ onPlayPause, onSkip })))
  return { onSkip, onPlayPause }
}

/** A key pressed on the page; `used` marks it as already used by an element */
function press(key: string, { used = false } = {}): void {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  if (used) event.preventDefault()
  document.body.dispatchEvent(event)
}

afterEach(() => {
  cleanup()
})

describe('useKeyboardShortcuts', () => {
  it('the arrows seek 10 s forwards and backwards, space plays or pauses', () => {
    const { onSkip, onPlayPause } = setup()
    press('ArrowRight')
    press('ArrowLeft')
    press(' ')
    expect(onSkip.mock.calls).toEqual([[10], [-10]])
    expect(onPlayPause).toHaveBeenCalledTimes(1)
  })

  it('a key an element already used is not a shortcut', () => {
    const { onSkip, onPlayPause } = setup()
    press('ArrowRight', { used: true })
    press('ArrowLeft', { used: true })
    press(' ', { used: true })
    expect(onSkip).not.toHaveBeenCalled()
    expect(onPlayPause).not.toHaveBeenCalled()
  })

  it('Escape closes the settings menu when it is open', () => {
    const onCloseSettings = vi.fn()
    const { rerender } = renderHook((options: Options) => useKeyboardShortcuts(options), {
      initialProps: optionsWith({ onCloseSettings }),
    })
    press('Escape')
    expect(onCloseSettings).not.toHaveBeenCalled()
    rerender(optionsWith({ onCloseSettings, showSettingsMenu: true }))
    press('Escape')
    expect(onCloseSettings).toHaveBeenCalledTimes(1)
  })

  it('one listener for the player\'s life, using the latest actions', () => {
    const add = vi.spyOn(document, 'addEventListener')
    try {
      const first = vi.fn()
      const latest = vi.fn()
      const { rerender } = renderHook((options: Options) => useKeyboardShortcuts(options), {
        initialProps: optionsWith({ onSkip: first }),
      })
      rerender(optionsWith({ onSkip: vi.fn() }))
      rerender(optionsWith({ onSkip: latest }))
      expect(add.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(1)
      press('ArrowRight')
      expect(first).not.toHaveBeenCalled()
      expect(latest).toHaveBeenCalledWith(10)
    } finally {
      add.mockRestore()
    }
  })

  it('a key that renders the player while it is handled still reaches its shortcut', () => {
    const onSkip = vi.fn()
    let render: (() => void) | undefined
    // Another listener of the player, run before the shortcuts: it renders the
    // player during the key, as showing the controls again does
    const renderDuringKey = () => render?.()
    document.addEventListener('keydown', renderDuringKey)
    try {
      const { rerender } = renderHook((options: Options) => useKeyboardShortcuts(options), {
        initialProps: optionsWith({ onSkip }),
      })
      render = () => act(() => rerender(optionsWith({ onSkip })))
      press('ArrowRight')
      press('ArrowLeft')
      expect(onSkip.mock.calls).toEqual([[10], [-10]])
    } finally {
      document.removeEventListener('keydown', renderDuringKey)
    }
  })
})
