// @vitest-environment jsdom
/**
 * Admin Transcodage screen (ADMIN-3B): buttons by state, confirmations inside
 * the page, failure actions, queue cut to six and refresh cadence. The routes
 * are answered by a stubbed fetch: no real conversion is ever touched.
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, within, act, fireEvent, waitFor, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { ToastContext } from '@/components/admin/Toast/Toast'
import { TranscodeScreen } from '@/components/admin/views/TranscodeScreen'
import { TRANSCODE_STATE_URL, useTranscodeScreen } from '@/components/admin/hooks/useTranscodeScreen'
import { REFRESH_ACTIVE_MS, REFRESH_IDLE_MS, type TranscodeReading } from '@/lib/admin-transcode'

const RUNNING_JOB = {
  id: 'job-1',
  filename: 'Zootopie 2 (2025).mkv',
  progress: 42,
  estimatedDuration: 6000,
  currentTime: 2000,
  speed: 2,
}

function waiting(count: number): NonNullable<TranscodeReading['queue']> {
  return Array.from({ length: count }, (_, index) => ({ id: `q${index + 1}`, filename: `Film ${index + 1}.mkv` }))
}

function state(stats: Partial<TranscodeReading['stats']> = {}, rest: Partial<TranscodeReading> = {}): TranscodeReading {
  return {
    stats: { pendingFiles: 0, activeCount: 0, currentJob: null, isRunning: false, isPaused: false, pauseReason: null, ...stats },
    queue: [],
    completed: [],
    failed: [],
    watcher: { isWatching: true },
    ...rest,
  }
}

const RUNNING = state({ isRunning: true, activeCount: 1, currentJob: RUNNING_JOB, pendingFiles: 12 }, { queue: waiting(12) })

interface Call {
  url: string
  method: string
  body: Record<string, unknown> | null
}

/** Stubs fetch: GET answers `reading()`, POST answers `post()` (success by default) */
function stubRoutes(reading: () => TranscodeReading, post: (call: Call) => Promise<Response> | Response = () => Response.json({ success: true })) {
  const calls: Call[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    }
    calls.push(call)
    if (call.method === 'GET') return Response.json(reading())
    return post(call)
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, posts: () => calls.filter((call) => call.method === 'POST'), gets: () => calls.filter((call) => call.method === 'GET') }
}

function renderScreen(onQueueSizeChange?: (size: number) => void) {
  const addToast = vi.fn(() => 'toast')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ToastContext.Provider value={{ addToast }}>{children}</ToastContext.Provider>
  )
  render(<TranscodeScreen onQueueSizeChange={onQueueSizeChange} />, { wrapper })
  return { addToast }
}

function currentBlock() {
  return screen.getByRole('region', { name: 'Conversion en cours' })
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('buttons by state', () => {
  it('running: title, progress, pause and stop, queue cut to six, menu counter', async () => {
    stubRoutes(() => RUNNING)
    const onQueueSizeChange = vi.fn()
    renderScreen(onQueueSizeChange)

    expect(await screen.findByText('Une conversion en cours.')).toBeTruthy()
    expect(screen.getByText('Douze films attendent leur tour, aucun échec.')).toBeTruthy()

    const block = currentBlock()
    expect(within(block).getByText('Zootopie 2 (2025)')).toBeTruthy()
    expect(within(block).getByText(/^42 %, fin vers /)).toBeTruthy()
    expect(within(block).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('42')
    expect(within(block).getByText('Se met en pause dès que quelqu\'un regarde un film.')).toBeTruthy()
    expect(within(block).getAllByRole('button').map((button) => button.textContent)).toEqual(['Mettre en pause', 'Arrêter'])

    const queue = screen.getByRole('region', { name: "File d'attente" })
    expect(within(queue).getAllByRole('listitem')).toHaveLength(6)
    expect(within(queue).getByText('6 films affichés sur 12.')).toBeTruthy()
    // The first film has no "Passer en premier"
    const [first, second] = within(queue).getAllByRole('listitem')
    expect(within(first).queryByRole('button', { name: 'Passer en premier' })).toBeNull()
    expect(within(second).getByRole('button', { name: 'Passer en premier' })).toBeTruthy()

    fireEvent.click(within(queue).getByRole('button', { name: 'Afficher les 6 autres' }))
    expect(within(queue).getAllByRole('listitem')).toHaveLength(12)
    expect(within(queue).queryByText('6 films affichés sur 12.')).toBeNull()

    expect(onQueueSizeChange).toHaveBeenLastCalledWith(13)
    // No failures, no finished conversions: those sections are absent
    expect(screen.queryByRole('region', { name: 'Échecs' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Terminés récemment' })).toBeNull()
  })

  it('manual pause: resume and stop, no estimated end', async () => {
    stubRoutes(() => state({ isRunning: true, isPaused: true, pauseReason: 'manual', activeCount: 1, currentJob: RUNNING_JOB }))
    renderScreen()

    expect(await screen.findByText('Conversion en pause.')).toBeTruthy()
    const block = currentBlock()
    expect(within(block).getByText('42 %')).toBeTruthy()
    expect(within(block).getByText('Reprendra où elle en était.')).toBeTruthy()
    expect(within(block).getAllByRole('button').map((button) => button.textContent)).toEqual(['Reprendre', 'Arrêter'])
  })

  it('pause for a playback: says so, and still offers a manual pause', async () => {
    stubRoutes(() => state({ isRunning: true, pauseReason: 'playback', activeCount: 1, currentJob: RUNNING_JOB }))
    renderScreen()

    expect(await screen.findByText("En pause : quelqu'un regarde un film.")).toBeTruthy()
    expect(within(currentBlock()).getAllByRole('button').map((button) => button.textContent)).toEqual(['Mettre en pause', 'Arrêter'])
  })

  it('stopped with films waiting: no conversion, a start button', async () => {
    const { posts } = stubRoutes(() => state({ pendingFiles: 2 }, { queue: waiting(2) }))
    const { addToast } = renderScreen()

    expect(await screen.findByText('Aucune conversion en cours.')).toBeTruthy()
    const block = currentBlock()
    expect(within(block).getByText('Aucune conversion en cours')).toBeTruthy()
    fireEvent.click(within(block).getByRole('button', { name: 'Démarrer' }))

    await waitFor(() => expect(posts()).toEqual([{ url: '/api/transcode', method: 'POST', body: { action: 'start' } }]))
    await waitFor(() => expect(addToast).toHaveBeenCalledWith('success', 'Conversion démarrée', undefined))
  })

  it('nothing at all: empty queue, no control', async () => {
    stubRoutes(() => state())
    renderScreen()

    expect(await screen.findByText("Aucun film n'attend son tour, aucun échec.")).toBeTruthy()
    expect(within(currentBlock()).queryAllByRole('button')).toHaveLength(0)
    expect(within(screen.getByRole('region', { name: "File d'attente" })).getByText('File vide')).toBeTruthy()
  })
})

describe('confirmations inside the page', () => {
  it('"Arrêter" asks first, says the conversion starts over, and cancels without a request', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const { posts } = stubRoutes(() => RUNNING)
    renderScreen()

    fireEvent.click(await within(await screen.findByRole('region', { name: 'Conversion en cours' })).findByRole('button', { name: 'Arrêter' }))
    const question = screen.getByRole('group', { name: /Arrêter la conversion de Zootopie 2 \(2025\)/ })
    expect(question.textContent).toContain('Elle repartira de zéro au prochain démarrage.')
    expect(document.activeElement?.textContent).toBe('Arrêter la conversion')

    fireEvent.click(within(question).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('group', { name: /Arrêter la conversion/ })).toBeNull()
    expect(posts()).toHaveLength(0)
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('"Arrêter la conversion" stops it, tells so and reads the state again', async () => {
    const { posts, gets } = stubRoutes(() => RUNNING)
    const { addToast } = renderScreen()

    fireEvent.click(within(await screen.findByRole('region', { name: 'Conversion en cours' })).getByRole('button', { name: 'Arrêter' }))
    const readsBefore = gets().length
    fireEvent.click(screen.getByRole('button', { name: 'Arrêter la conversion' }))

    await waitFor(() => expect(posts()).toEqual([{ url: '/api/transcode', method: 'POST', body: { action: 'stop' } }]))
    await waitFor(() => expect(addToast).toHaveBeenCalledWith('warning', 'Conversion arrêtée', 'Elle repartira de zéro au prochain démarrage.'))
    await waitFor(() => expect(gets().length).toBeGreaterThan(readsBefore))
  })

  it('the cleanup asks first, then sends cleanup-incomplete', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const { posts } = stubRoutes(() => state(), () => Response.json({ success: true, cleaned: ['a', 'b'], kept: [] }))
    const { addToast } = renderScreen()

    const rarely = await screen.findByRole('region', { name: 'Rarement utile' })
    // The search for new files moved to the Médiathèque ("Rechercher les fichiers oubliés")
    expect(within(rarely).queryByRole('button', { name: /Rechercher de nouveaux fichiers/ })).toBeNull()
    fireEvent.click(within(rarely).getByRole('button', { name: 'Nettoyer les conversions incomplètes' }))
    expect(posts()).toHaveLength(0)
    const question = within(rarely).getByRole('group', { name: /Supprimer les conversions restées inachevées/ })

    fireEvent.click(within(question).getByRole('button', { name: 'Nettoyer' }))
    await waitFor(() => expect(posts()).toEqual([{ url: '/api/transcode', method: 'POST', body: { action: 'cleanup-incomplete' } }]))
    await waitFor(() => expect(addToast).toHaveBeenCalledWith('success', 'Nettoyage terminé', '2 conversions incomplètes supprimées'))
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('the folder watching button says what it will do', async () => {
    const { posts } = stubRoutes(() => state())
    renderScreen()

    fireEvent.click(await screen.findByRole('button', { name: 'Désactiver la surveillance des dossiers' }))
    await waitFor(() => expect(posts()).toEqual([{ url: '/api/transcode', method: 'POST', body: { action: 'stop-watcher' } }]))
  })
})

describe('failures', () => {
  const FAILED = state({}, {
    failed: [
      { id: 'f1', filename: 'Old.mkv', title: 'Old', failedAt: '2026-12-01T10:00:00Z', reason: 'Conversion failed' },
      { id: 'f2', filename: 'New.mkv', title: 'New', failedAt: '2026-12-05T10:00:00Z', reason: `Error while decoding stream\n${'x'.repeat(150)}` },
    ],
  })

  it('lists them with the signal pixel, folds a long reason', async () => {
    stubRoutes(() => FAILED)
    renderScreen()

    expect(await screen.findByText("Aucun film n'attend son tour, deux échecs.")).toBeTruthy()
    const failures = screen.getByRole('region', { name: 'Échecs' })
    const rows = within(failures).getAllByRole('listitem')
    expect(within(rows[0]).getByText('New')).toBeTruthy()
    expect(within(rows[0]).getByText('Error while decoding stream')).toBeTruthy()
    expect(within(rows[1]).getByText('Conversion failed')).toBeTruthy()
    expect(within(rows[1]).queryByRole('button', { name: 'Lire la suite' })).toBeNull()

    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Lire la suite' }))
    expect(within(rows[0]).getByText(/x{150}/)).toBeTruthy()
    expect(within(rows[0]).getByRole('button', { name: 'Replier' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('"Réessayer" and "Effacer" act on that failure only; "Tout effacer" on all', async () => {
    const { posts } = stubRoutes(() => FAILED)
    const { addToast } = renderScreen()

    const failures = await screen.findByRole('region', { name: 'Échecs' })
    const [newRow, oldRow] = within(failures).getAllByRole('listitem')

    fireEvent.click(within(newRow).getByRole('button', { name: 'Réessayer' }))
    await waitFor(() => expect(addToast).toHaveBeenCalledWith('success', 'Remis en file', 'New'))
    fireEvent.click(within(oldRow).getByRole('button', { name: 'Effacer' }))
    await waitFor(() => expect(addToast).toHaveBeenCalledWith('info', 'Échec effacé', 'Old'))
    fireEvent.click(within(failures).getByRole('button', { name: 'Tout effacer' }))
    await waitFor(() => expect(addToast).toHaveBeenCalledWith('info', 'Échecs effacés', undefined))

    expect(posts().map((call) => [call.url, call.body])).toEqual([
      ['/api/admin/transcode-queue', { action: 'retry-failed', jobId: 'f2' }],
      ['/api/admin/transcode-queue', { action: 'dismiss-failed', jobId: 'f1' }],
      ['/api/admin/transcode-queue', { action: 'dismiss-failed' }],
    ])
  })

  it('a refused action says so', async () => {
    stubRoutes(() => FAILED, () => Response.json({ success: false, message: 'Échec non trouvé' }))
    const { addToast } = renderScreen()

    const failures = await screen.findByRole('region', { name: 'Échecs' })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fireEvent.click(within(within(failures).getAllByRole('listitem')[0]).getByRole('button', { name: 'Réessayer' }))
    await waitFor(() => expect(addToast).toHaveBeenCalledWith('error', 'Impossible de remettre ce film en file', 'Réessayez dans un instant.'))
  })

  it('outside the NAS, every action says why instead of « Réessayez »', async () => {
    const NAS_ONLY = { success: false, error: 'Cette action ne fonctionne que sur le LEON du NAS.', code: 'nas-only' }
    stubRoutes(() => ({ ...FAILED, stats: { ...FAILED.stats, pendingFiles: 2 }, queue: waiting(2) }), () => Response.json(NAS_ONLY, { status: 503 }))
    const { addToast } = renderScreen()
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    // Démarrer (/api/transcode), and Réessayer of a failure (/api/admin/transcode-queue)
    fireEvent.click(await screen.findByRole('button', { name: 'Démarrer' }))
    await waitFor(() => expect(addToast).toHaveBeenCalledWith('error', expect.any(String), NAS_ONLY.error))
    const failures = screen.getByRole('region', { name: 'Échecs' })
    fireEvent.click(within(within(failures).getAllByRole('listitem')[0]).getByRole('button', { name: 'Réessayer' }))
    await waitFor(() => expect(addToast).toHaveBeenCalledWith('error', 'Impossible de remettre ce film en file', NAS_ONLY.error))
    expect(addToast).not.toHaveBeenCalledWith('error', expect.any(String), 'Réessayez dans un instant.')
  })
})

describe('feedback while acting', () => {
  it('the button stays disabled until the route answers', async () => {
    let answer: (response: Response) => void = () => {}
    stubRoutes(() => RUNNING, () => new Promise<Response>((resolve) => { answer = resolve }))
    renderScreen()

    const pause = within(await screen.findByRole('region', { name: 'Conversion en cours' })).getByRole('button', { name: 'Mettre en pause' })
    fireEvent.click(pause)
    await waitFor(() => expect((pause as HTMLButtonElement).disabled).toBe(true))
    expect((within(currentBlock()).getByRole('button', { name: 'Arrêter' }) as HTMLButtonElement).disabled).toBe(true)

    await act(async () => answer(Response.json({ success: true })))
    await waitFor(() => expect((pause as HTMLButtonElement).disabled).toBe(false))
  })

  it('queue actions: move to the top and remove', async () => {
    const { posts } = stubRoutes(() => RUNNING)
    renderScreen()

    const queue = await screen.findByRole('region', { name: "File d'attente" })
    const rows = within(queue).getAllByRole('listitem')
    fireEvent.click(within(rows[2]).getByRole('button', { name: 'Passer en premier' }))
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Retirer' }))
    await waitFor(() => expect(posts().map((call) => call.body)).toEqual([
      { action: 'move-to-top', jobId: 'q3' },
      { action: 'remove', jobId: 'q1' },
    ]))
  })

  it('shows the films finished lately', async () => {
    stubRoutes(() => state({}, {
      completed: [{ id: 'c1', filename: 'Dune Deuxième partie.mkv', startedAt: '2026-12-04T02:52:00Z', completedAt: '2026-12-04T07:17:00Z' }],
    }))
    renderScreen()

    const recent = await screen.findByRole('region', { name: 'Terminés récemment' })
    const row = within(recent).getByRole('listitem')
    expect(within(row).getByText('Dune Deuxième partie')).toBeTruthy()
    expect(within(row).getByText(/, en 4 h 25$/)).toBeTruthy()
  })
})

describe('refresh', () => {
  function setVisibility(value: 'visible' | 'hidden') {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value })
    document.dispatchEvent(new Event('visibilitychange'))
  }

  it('every 5 seconds while a conversion exists, 30 otherwise, nothing while hidden', async () => {
    vi.useFakeTimers()
    setVisibility('visible')
    let current: TranscodeReading = RUNNING
    const { gets } = stubRoutes(() => current)
    const { unmount } = renderHook(() => useTranscodeScreen())

    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(gets()).toHaveLength(1)
    expect(gets()[0].url).toBe(TRANSCODE_STATE_URL)

    await act(async () => { await vi.advanceTimersByTimeAsync(REFRESH_ACTIVE_MS) })
    expect(gets()).toHaveLength(2)

    // No conversion any more: next read only after 30 seconds
    current = state()
    await act(async () => { await vi.advanceTimersByTimeAsync(REFRESH_ACTIVE_MS) })
    expect(gets()).toHaveLength(3)
    await act(async () => { await vi.advanceTimersByTimeAsync(REFRESH_IDLE_MS - 1) })
    expect(gets()).toHaveLength(3)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(gets()).toHaveLength(4)

    act(() => setVisibility('hidden'))
    await act(async () => { await vi.advanceTimersByTimeAsync(REFRESH_IDLE_MS * 3) })
    expect(gets()).toHaveLength(4)

    // Back on the tab: read at once
    act(() => setVisibility('visible'))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(gets()).toHaveLength(5)

    unmount()
  })
})
