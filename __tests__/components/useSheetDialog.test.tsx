// @vitest-environment jsdom
/**
 * FRONT-4: behaviour of the film and series sheets (useSheetDialog).
 * Escape and the TV remote's Back key close the sheet, the page behind is
 * frozen, the first action is selected, Tab stays inside, and the selection
 * goes back to what opened the sheet. Idle while the player covers the sheet.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { useRef, useState } from 'react'
import { useSheetDialog } from '@/components/Sheet/useSheetDialog'

function Sheet({ onClose, active = true }: { onClose: () => void; active?: boolean }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useSheetDialog({ dialogRef, onClose, active })
  return (
    <div ref={dialogRef} role="dialog" tabIndex={-1}>
      <button type="button">Fermer</button>
      <button type="button" data-sheet-autofocus="">Lire</button>
      <button type="button">Ma liste</button>
    </div>
  )
}

/** A page with a poster that opens the sheet, like the catalogue */
function Page({ onClose = () => {}, active = true }: { onClose?: () => void; active?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <div role="button" tabIndex={0} aria-label="Lire Dune" onClick={() => setOpen(true)} />
      <a href="#behind">Derrière</a>
      <iframe title="Bande-annonce à la une" />
      {open && <Sheet active={active} onClose={() => { onClose(); setOpen(false) }} />}
    </>
  )
}

function openFromPoster() {
  const poster = document.querySelector<HTMLElement>('[aria-label="Lire Dune"]')!
  poster.focus()
  fireEvent.click(poster)
  return poster
}

const button = (name: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => b.textContent === name)!

describe('useSheetDialog', () => {
  beforeEach(() => {
    // jsdom lays nothing out: every element counts as shown
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    document.body.style.overflow = ''
    document.documentElement.style.overflow = ''
  })

  it('selects the play button, freezes the page, and gives both back on close', () => {
    render(<Page />)
    const poster = openFromPoster()

    expect(document.activeElement).toBe(button('Lire'))
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.documentElement.style.overflow).toBe('hidden')

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(poster)
    expect(document.body.style.overflow).toBe('')
    expect(document.documentElement.style.overflow).toBe('')
  })

  it('gives the selection back to the poster pressed, even if the featured trailer took the focus meanwhile', () => {
    render(<Page />)
    const poster = document.querySelector<HTMLElement>('[aria-label="Lire Dune"]')!
    fireEvent.pointerDown(poster)
    // The YouTube frame of the featured film grabs the focus as the page loads
    document.querySelector('iframe')!.focus()
    fireEvent.click(poster)

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(document.activeElement).toBe(poster)
  })

  it.each([
    ['GoBack', 0],
    ['BrowserBack', 0],
    ['Unidentified', 10009], // Samsung Tizen
    ['Unidentified', 461], // LG webOS
  ])('closes on the TV remote Back key (%s, %i)', (key, keyCode) => {
    const onClose = vi.fn()
    render(<Page onClose={onClose} />)
    openFromPoster()

    fireEvent.keyDown(document, { key, keyCode })

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps Tab and Shift+Tab inside the sheet', () => {
    render(<Page />)
    openFromPoster()

    button('Ma liste').focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(button('Fermer'))

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(button('Ma liste'))
  })

  it('brings back a selection moved outside the sheet (TV remote arrows)', () => {
    render(<Page />)
    openFromPoster()

    document.querySelector<HTMLElement>('a[href="#behind"]')!.focus()

    expect(document.activeElement).toBe(button('Lire'))
  })

  it('leaves keys and focus to the player while it covers the sheet', () => {
    const onClose = vi.fn()
    render(<Page onClose={onClose} active={false} />)
    openFromPoster()

    fireEvent.keyDown(document, { key: 'Escape' })
    document.querySelector<HTMLElement>('a[href="#behind"]')!.focus()

    expect(onClose).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.querySelector('a[href="#behind"]'))
    // The page stays frozen under the player
    expect(document.body.style.overflow).toBe('hidden')
  })
})
