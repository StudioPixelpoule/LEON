// @vitest-environment jsdom
/**
 * Keyboard behaviour shared by the admin windows (useAdminDialog, ADMIN-6D):
 * Escape closes except while an action runs, the focus goes inside on
 * opening and back to the opener on closing, and a modal window keeps the
 * focus inside while open.
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { useRef, useState, type ReactNode } from 'react'
import { useAdminDialog } from '@/components/admin/hooks/useAdminDialog'

interface WindowProps {
  name?: string
  onClose: () => void
  busy?: boolean
  trapFocus?: boolean
  withField?: boolean
  children?: ReactNode
}

function Window({ name = 'Fenêtre', onClose, busy, trapFocus, withField = true, children }: WindowProps) {
  const dialog = useAdminDialog<HTMLDivElement>({ onClose, busy, trapFocus })
  const titleId = `${name}-title`
  return (
    <div role="dialog" aria-labelledby={titleId} ref={dialog.ref} onKeyDown={dialog.onKeyDown}>
      <button type="button" onClick={onClose}>Fermer {name}</button>
      <h2 id={titleId}>{name}</h2>
      <input type="checkbox" aria-label={`Case ${name}`} />
      {withField && <input aria-label={`Champ ${name}`} />}
      {children}
      <button type="button">Dernier {name}</button>
    </div>
  )
}

function Page(props: Omit<WindowProps, 'onClose'> & { onClosed?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Ouvrir</button>
      <button type="button">Ailleurs</button>
      {open && <Window {...props} onClose={() => { setOpen(false); props.onClosed?.() }} />}
    </>
  )
}

/** Clicks as a browser does: the button takes the focus, then the click */
function press(button: HTMLElement) {
  button.focus()
  fireEvent.click(button)
}

function key(name: string, options: { shiftKey?: boolean } = {}): boolean {
  return fireEvent.keyDown(document.activeElement as Element, { key: name, ...options })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('useAdminDialog', () => {
  it('puts the focus on the first text field on opening, never on a checkbox', () => {
    render(<Page />)
    press(screen.getByRole('button', { name: 'Ouvrir' }))
    expect(document.activeElement).toBe(screen.getByLabelText('Champ Fenêtre'))
  })

  it('puts the focus on the title when the window has no text field', () => {
    render(<Page withField={false} />)
    press(screen.getByRole('button', { name: 'Ouvrir' }))
    const title = screen.getByRole('heading', { name: 'Fenêtre' })
    expect(document.activeElement).toBe(title)
    // Reachable by the focus, out of the Tab order
    expect(title.getAttribute('tabindex')).toBe('-1')
  })

  it('closes on Escape and gives the focus back to the button that opened it', () => {
    render(<Page />)
    const opener = screen.getByRole('button', { name: 'Ouvrir' })
    press(opener)
    expect(key('Escape')).toBe(false)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('gives the focus back as well when closed by one of its buttons', () => {
    render(<Page />)
    const opener = screen.getByRole('button', { name: 'Ouvrir' })
    press(opener)
    press(screen.getByRole('button', { name: 'Fermer Fenêtre' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('does not close on Escape while an action runs', () => {
    render(<Page busy />)
    press(screen.getByRole('button', { name: 'Ouvrir' }))
    key('Escape')
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('keeps the focus inside: Tab after the last control goes to the first, Shift+Tab before the first to the last', () => {
    render(<Page />)
    press(screen.getByRole('button', { name: 'Ouvrir' }))
    const first = screen.getByRole('button', { name: 'Fermer Fenêtre' })
    const last = screen.getByRole('button', { name: 'Dernier Fenêtre' })

    last.focus()
    expect(key('Tab')).toBe(false)
    expect(document.activeElement).toBe(first)

    expect(key('Tab', { shiftKey: true })).toBe(false)
    expect(document.activeElement).toBe(last)

    // In between, the browser moves the focus as usual
    screen.getByLabelText('Champ Fenêtre').focus()
    expect(key('Tab')).toBe(true)
  })

  it('leaves Tab free in an in-page panel', () => {
    render(<Page trapFocus={false} />)
    press(screen.getByRole('button', { name: 'Ouvrir' }))
    screen.getByRole('button', { name: 'Dernier Fenêtre' }).focus()
    expect(key('Tab')).toBe(true)
  })

  it('closes only the inner window of two, and gives the focus back inside the outer one', () => {
    function Outer() {
      const [inner, setInner] = useState(false)
      const [open, setOpen] = useState(true)
      if (!open) return <p>Fermée</p>
      return (
        <Window name="Fiche" onClose={() => setOpen(false)}>
          <button type="button" onClick={() => setInner(true)}>Choisir</button>
          {inner && <Window name="Image" onClose={() => setInner(false)} withField={false} />}
        </Window>
      )
    }
    render(<Outer />)
    const choose = screen.getByRole('button', { name: 'Choisir' })
    press(choose)
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Image' }))

    // Tab stays in the inner window
    screen.getByRole('button', { name: 'Dernier Image' }).focus()
    key('Tab')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Fermer Image' }))

    key('Escape')
    expect(screen.queryByRole('heading', { name: 'Image' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Fiche' })).toBeTruthy()
    expect(document.activeElement).toBe(choose)
  })

  it('leaves the focus where the page put it on closing', () => {
    function MovesFocus() {
      const [open, setOpen] = useState(false)
      const elsewhere = useRef<HTMLButtonElement>(null)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Ouvrir</button>
          <button type="button" ref={elsewhere}>Ailleurs</button>
          {open && <Window onClose={() => { setOpen(false); elsewhere.current?.focus() }} />}
        </>
      )
    }
    render(<MovesFocus />)
    press(screen.getByRole('button', { name: 'Ouvrir' }))
    key('Escape')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ailleurs' }))
  })

  it('opens and closes a panel shown by its parent, back to the given button', () => {
    function Panel() {
      const [open, setOpen] = useState(false)
      const toggle = useRef<HTMLButtonElement>(null)
      const panel = useAdminDialog<HTMLElement>({ open, onClose: () => setOpen(false), trapFocus: false, returnFocus: toggle })
      return (
        <>
          <button type="button" ref={toggle} onClick={() => setOpen(true)}>Ajouter</button>
          {open && (
            <section aria-label="Panneau" ref={panel.ref} onKeyDown={panel.onKeyDown}>
              <input aria-label="Chemin" />
            </section>
          )}
        </>
      )
    }
    render(<Panel />)
    const toggle = screen.getByRole('button', { name: 'Ajouter' })
    // A click that does not focus the button (Safari): the given button still gets it back
    fireEvent.click(toggle)
    expect(document.activeElement).toBe(screen.getByLabelText('Chemin'))
    key('Escape')
    expect(screen.queryByRole('region', { name: 'Panneau' })).toBeNull()
    expect(document.activeElement).toBe(toggle)
  })
})
