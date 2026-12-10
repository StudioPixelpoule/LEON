// @vitest-environment jsdom
/**
 * Behaviour of the player's next-episode card (NextEpisodeOverlay): what it
 * shows, where the selection goes on arrival, the arrows between the card and
 * « Fermer », and the keys it leaves to the player.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, fireEvent, screen } from '@testing-library/react'
import NextEpisodeOverlay from '@/components/SimpleVideoPlayer/NextEpisodeOverlay'

const EPISODE = { id: 'ep-2', title: 'Le Gepan', seasonNumber: 2, episodeNumber: 2 }
const CARD_NAME = 'Lire l\'épisode suivant : S2 É2, Le Gepan'

interface Options {
  controlsVisible?: boolean
  focusControl?: boolean
  onPlayNow?: () => void
  onCancel?: () => void
}

/**
 * The player as the card sees it: a root holding a control button, the card
 * coming in later (as when the credits start).
 */
function renderInPlayer({ controlsVisible = false, focusControl = false, onPlayNow = () => {}, onCancel = () => {} }: Options = {}) {
  const props = {
    nextEpisode: EPISODE,
    seriesTitle: 'OVNI(s)',
    runtimeMinutes: 22,
    countdown: 5,
    countdownTotal: 5,
    controlsVisible,
    onPlayNow,
    onCancel,
  }
  const { rerender } = render(
    <div data-testid="player">
      <button type="button">Pause</button>
    </div>,
  )
  if (focusControl) screen.getByRole('button', { name: 'Pause' }).focus()
  rerender(
    <div data-testid="player">
      <button type="button">Pause</button>
      <NextEpisodeOverlay {...props} />
    </div>,
  )
}

afterEach(() => {
  cleanup()
})

describe('NextEpisodeOverlay', () => {
  it('shows the countdown, « Fermer », the series, the episode line and its length', () => {
    renderInPlayer()
    expect(screen.getByText('À suivre dans 5')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Fermer' })).toBeTruthy()
    const card = screen.getByRole('button', { name: CARD_NAME })
    expect(card.textContent).toContain('OVNI(s)')
    expect(card.textContent).toContain('S2 · É2 Le Gepan')
    expect(card.textContent).toContain('22 min')
    // The ring starts empty
    expect(card.querySelector('svg[data-progress]')?.getAttribute('data-progress')).toBe('0.00')
  })

  it('on arrival, the selection goes to the card', () => {
    renderInPlayer()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: CARD_NAME }))
  })

  it('it does not take the selection from someone using the controls', () => {
    renderInPlayer({ controlsVisible: true, focusControl: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Pause' }))
  })

  it('a control left selected while the controls are hidden does not count', () => {
    renderInPlayer({ controlsVisible: false, focusControl: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: CARD_NAME }))
  })

  it('right or up goes to « Fermer », left or down back to the card; no seeking', () => {
    const playerKeys = vi.fn()
    document.addEventListener('keydown', playerKeys)
    try {
      renderInPlayer()
      const card = screen.getByRole('button', { name: CARD_NAME })
      const close = screen.getByRole('button', { name: 'Fermer' })

      fireEvent.keyDown(card, { key: 'ArrowRight' })
      expect(document.activeElement).toBe(close)
      fireEvent.keyDown(close, { key: 'ArrowLeft' })
      expect(document.activeElement).toBe(card)
      fireEvent.keyDown(card, { key: 'ArrowUp' })
      expect(document.activeElement).toBe(close)
      fireEvent.keyDown(close, { key: 'ArrowDown' })
      expect(document.activeElement).toBe(card)
      // Towards nothing: the selection stays
      fireEvent.keyDown(card, { key: 'ArrowLeft' })
      expect(document.activeElement).toBe(card)

      // The player's shortcuts (±10 s on the arrows) never saw these keys
      expect(playerKeys).not.toHaveBeenCalled()

      // Escape still reaches the player
      fireEvent.keyDown(card, { key: 'Escape' })
      expect(playerKeys).toHaveBeenCalledTimes(1)
    } finally {
      document.removeEventListener('keydown', playerKeys)
    }
  })

  it('the card starts the next episode, « Fermer » cancels', () => {
    const onPlayNow = vi.fn()
    const onCancel = vi.fn()
    renderInPlayer({ onPlayNow, onCancel })

    fireEvent.click(screen.getByRole('button', { name: CARD_NAME }))
    expect(onPlayNow).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('no length, no line for it; no still, the card still shows', () => {
    render(
      <NextEpisodeOverlay
        nextEpisode={{ id: 'ep-3', title: '', seasonNumber: 1, episodeNumber: 3 }}
        countdown={3}
        countdownTotal={5}
        controlsVisible={false}
        onPlayNow={() => {}}
        onCancel={() => {}}
      />,
    )
    const card = screen.getByRole('button', { name: 'Lire l\'épisode suivant : S1 É3' })
    expect(card.textContent).toBe('S1 · É3')
    expect(card.querySelector('img')).toBeNull()
  })
})
