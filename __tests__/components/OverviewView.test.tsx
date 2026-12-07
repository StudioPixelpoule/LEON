// @vitest-environment jsdom
/**
 * Admin dashboard screen (ADMIN-2) and its refresh: four columns, the
 * "À suivre" list, and a refresh every 30 seconds only while the tab is visible.
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, within, act, renderHook } from '@testing-library/react'
import { OverviewView } from '@/components/admin/views/OverviewView'
import { OVERVIEW_REFRESH_MS, OVERVIEW_URL, useAdminOverview } from '@/components/admin/hooks/useAdminOverview'
import type { AdminOverview } from '@/lib/admin-overview'

const TIB = 1024 ** 4

function overview(overrides: Partial<AdminOverview> = {}): AdminOverview {
  return {
    generatedAt: '2026-12-06T14:00:00Z',
    catalog: { films: 522, series: 42, episodes: 2181, pendingConversion: 0 },
    volume: { totalBytes: 7.3 * TIB, usedBytes: 5.7 * TIB, availableBytes: 1.2 * TIB, usedRatio: 0.83 },
    watching: { activeViewers: 0, accounts: 5 },
    transcode: { active: 1, pending: 12, failed: 0, queueSize: 13, current: { title: 'Dune (2021)', progress: 42 } },
    followUps: [{ kind: 'conversion-running', tone: 'neutral', title: 'Dune (2021)', progress: 42 }],
    attentionCount: 0,
    build: { version: 'a1b2c3d', startedAt: '2026-12-06T13:40:00Z' },
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('dashboard screen', () => {
  it('shows the title-sentence, the four columns and the running conversion', () => {
    render(<OverviewView overview={overview()} failed={false} />)

    expect(screen.getByRole('heading', { level: 1, name: 'Tableau de bord' })).toBeTruthy()
    expect(screen.getByText('Tout va bien.')).toBeTruthy()
    expect(screen.getByText('Personne ne regarde en ce moment, et treize films sont en cours de conversion.')).toBeTruthy()

    const column = (name: string) => screen.getByRole('region', { name })
    expect(within(column('Catalogue')).getByText('522 films')).toBeTruthy()
    expect(within(column('Place sur le NAS')).getByText('1,2 To libres')).toBeTruthy()
    expect(within(column('Place sur le NAS')).getByRole('img', { name: 'Volume utilisé à 83\u202f%' })).toBeTruthy()
    expect(within(column('En ce moment')).getByText('0 lecture')).toBeTruthy()
    expect(within(column('Conversion')).getByText('1 en cours')).toBeTruthy()
    expect(within(column('Conversion')).getByText('12 en attente, aucun échec')).toBeTruthy()

    const followUps = column('À suivre')
    expect(within(followUps).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Dune (2021), 42\u202f%Voir la file',
    ])
    expect(within(followUps).getByRole('link', { name: 'Voir la file' }).getAttribute('href')).toBe('/admin?vue=transcodage')
  })

  it('says how many things need attention and links each to its entry', () => {
    render(<OverviewView
      overview={overview({
        followUps: [
          { kind: 'pending-requests', tone: 'signal', count: 2 },
          { kind: 'volume-full', tone: 'signal', usedRatio: 0.93 },
        ],
        attentionCount: 2,
      })}
      failed={false}
    />)

    expect(screen.getByText('Deux choses demandent votre attention.')).toBeTruthy()
    const items = within(screen.getByRole('region', { name: 'À suivre' })).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual([
      '2 demandes de films en attenteOuvrir la médiathèque',
      'Le NAS est plein à 93\u202f%',
    ])
    expect(within(items[0]).getByRole('link').getAttribute('href')).toBe('/admin?vue=mediatheque&onglet=bibliotheque#demandes')
    expect(within(items[1]).queryByRole('link')).toBeNull()
  })

  it('says there is nothing to report when the list is empty', () => {
    render(<OverviewView overview={overview({ followUps: [] })} failed={false} />)
    const items = within(screen.getByRole('region', { name: 'À suivre' })).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual(['Rien à signaler'])
  })

  it('marks a figure it could not read instead of showing zero', () => {
    render(<OverviewView overview={overview({ volume: null })} failed={false} />)
    const volume = screen.getByRole('region', { name: 'Place sur le NAS' })
    expect(within(volume).getByText('—')).toBeTruthy()
    expect(within(volume).getByText('Indisponible pour le moment')).toBeTruthy()
  })

  it('waits for the figures, and says so when they cannot be read', () => {
    const { rerender } = render(<OverviewView overview={null} failed={false} />)
    expect(screen.getByRole('status').textContent).toBe('Chargement des chiffres…')
    rerender(<OverviewView overview={null} failed />)
    expect(screen.getByRole('status').textContent).toBe('Les chiffres sont indisponibles pour le moment.')
  })
})

describe('dashboard refresh', () => {
  function setVisibility(state: 'visible' | 'hidden') {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    document.dispatchEvent(new Event('visibilitychange'))
  }

  function stubFetch() {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(overview())))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('loads at once, then every 30 seconds while the tab is visible', async () => {
    vi.useFakeTimers()
    setVisibility('visible')
    const fetchMock = stubFetch()

    const { result } = renderHook(() => useAdminOverview())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(OVERVIEW_URL, expect.objectContaining({ cache: 'no-store' }))
    await act(async () => { await Promise.resolve() })
    expect(result.current.overview?.catalog?.films).toBe(522)

    await act(async () => { vi.advanceTimersByTime(OVERVIEW_REFRESH_MS - 1) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => { vi.advanceTimersByTime(1) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('requests nothing while the tab is hidden, and refreshes on return', async () => {
    vi.useFakeTimers()
    setVisibility('hidden')
    const fetchMock = stubFetch()

    renderHook(() => useAdminOverview())
    await act(async () => { vi.advanceTimersByTime(OVERVIEW_REFRESH_MS * 3) })
    expect(fetchMock).not.toHaveBeenCalled()

    await act(async () => { setVisibility('visible') })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await act(async () => { setVisibility('hidden') })
    await act(async () => { vi.advanceTimersByTime(OVERVIEW_REFRESH_MS * 2) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps the last figures when a refresh fails', async () => {
    vi.useFakeTimers()
    setVisibility('visible')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(overview())))
      .mockResolvedValueOnce(new Response('error', { status: 500 }))
    vi.stubGlobal('fetch', fetchMock)

    const { result } = renderHook(() => useAdminOverview())
    await act(async () => { await Promise.resolve() })
    await act(async () => { vi.advanceTimersByTime(OVERVIEW_REFRESH_MS) })
    await act(async () => { await Promise.resolve() })

    expect(result.current.failed).toBe(true)
    expect(result.current.overview?.catalog?.films).toBe(522)
  })
})
