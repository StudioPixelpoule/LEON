// @vitest-environment jsdom
/**
 * Admin dashboard screen (ADMIN-2) and its refresh: four columns, the
 * "À suivre" list, the error messages seen by members (ALERTES-3), and a
 * refresh every 30 seconds only while the tab is visible.
 */

import type { ReactElement, ReactNode } from 'react'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render as renderBare, screen, cleanup, within, act, renderHook, fireEvent, waitFor } from '@testing-library/react'
import { OverviewView } from '@/components/admin/views/OverviewView'
import { RESOLVE_INCIDENTS_URL } from '@/components/admin/views/OverviewIncidents'
import { ToastContext } from '@/components/admin/Toast/Toast'
import { OVERVIEW_REFRESH_MS, OVERVIEW_URL, useAdminOverview } from '@/components/admin/hooks/useAdminOverview'
import type { AdminOverview } from '@/lib/admin-overview'
import type { IncidentGroup } from '@/lib/admin-incidents'

const addToast = vi.fn(() => 'toast')

/** The dashboard lives in the admin page, which provides the toasts */
function render(ui: ReactElement) {
  return renderBare(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ToastContext.Provider value={{ addToast }}>{children}</ToastContext.Provider>
    ),
  })
}

const TIB = 1024 ** 4

function overview(overrides: Partial<AdminOverview> = {}): AdminOverview {
  return {
    generatedAt: '2026-12-06T14:00:00Z',
    catalog: { films: 522, series: 42, episodes: 2181, pendingConversion: 0 },
    volume: { totalBytes: 7.3 * TIB, usedBytes: 5.7 * TIB, availableBytes: 1.2 * TIB, usedRatio: 0.83 },
    watching: { activeViewers: 0, accounts: 5 },
    transcode: { active: 1, pending: 12, failed: 0, queueSize: 13, current: { title: 'Dune (2021)', progress: 42 } },
    followUps: [{ kind: 'conversion-running', tone: 'neutral', title: 'Dune (2021)', progress: 42 }],
    incidents: { groups: [], complete: true },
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
  addToast.mockClear()
  window.location.hash = ''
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
    expect(within(items[0]).getByRole('link').getAttribute('href')).toBe('/admin?vue=mediatheque#demandes')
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

const DUNE_ID = '11111111-1111-4111-8111-111111111111'
const SERIES_ID = '33333333-3333-4333-8333-333333333333'

function group(overrides: Partial<IncidentGroup> = {}): IncidentGroup {
  return {
    kind: 'playback_start',
    titleKey: `film:${DUNE_ID}`,
    titleLabel: 'Dune',
    sheet: { kind: 'film', id: DUNE_ID },
    count: 3,
    members: 2,
    // 14:32 in Toronto
    lastAt: '2026-12-16T19:32:10.123456+00:00',
    lastDetail: 'manifestLoadError 404',
    lastId: 42,
    ...overrides,
  }
}

describe('error messages seen by members', () => {
  function incidentsRegion() {
    return screen.getByRole('region', { name: 'Messages d’erreur vus par les membres' })
  }

  it('shows one line per title and problem, in the words of the email, with the figures and the detail', () => {
    render(<OverviewView
      overview={overview({
        incidents: {
          groups: [
            group(),
            group({
              kind: 'subtitles', titleKey: 'episode:22222222-2222-4222-8222-222222222222', titleLabel: 'Kaamelott (S1E3)',
              sheet: { kind: 'series', id: SERIES_ID }, count: 1, members: 1, lastAt: '2026-12-15T14:05:00+00:00', lastDetail: null, lastId: 7,
            }),
            group({ kind: 'page', titleKey: '', titleLabel: null, sheet: null, count: 2, members: 0, lastDetail: null, lastId: 5 }),
          ],
          complete: true,
        },
        attentionCount: 3,
      })}
      failed={false}
    />)

    expect(screen.getByText('Trois choses demandent votre attention.')).toBeTruthy()
    const items = within(incidentsRegion()).getAllByRole('listitem')
    expect(items).toHaveLength(3)

    expect(within(items[0]).getByText('Dune : la lecture ne démarre pas')).toBeTruthy()
    expect(within(items[0]).getByText('3 fois, 2 membres, la dernière le 16 décembre 2026 à 14 h 32 (heure de Toronto)')).toBeTruthy()
    expect(within(items[0]).getByText('manifestLoadError 404')).toBeTruthy()
    expect(within(items[0]).getByRole('link', { name: 'Voir la fiche' }).getAttribute('href')).toBe(`/films?fiche=${DUNE_ID}`)
    expect(within(items[0]).getByRole('button', { name: 'Marquer « Dune : la lecture ne démarre pas » comme réglé' }).textContent).toBe('Réglé')

    expect(within(items[1]).getByText('Kaamelott (S1E3) : les sous-titres ne s’affichent pas')).toBeTruthy()
    expect(within(items[1]).getByText('1 fois, 1 membre, le 15 décembre 2026 à 09 h 05 (heure de Toronto)')).toBeTruthy()
    expect(within(items[1]).getByRole('link', { name: 'Voir la fiche' }).getAttribute('href')).toBe(`/series?fiche=${SERIES_ID}`)

    expect(within(items[2]).getByText('Une page ne s’affiche pas')).toBeTruthy()
    expect(within(items[2]).getByText(/^2 fois, aucun membre identifié, la dernière/)).toBeTruthy()
    expect(within(items[2]).queryByRole('link')).toBeNull()
  })

  it('says so soberly when there is nothing to settle, or when the list cannot be read', () => {
    const { rerender } = render(<OverviewView overview={overview()} failed={false} />)
    expect(within(incidentsRegion()).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Aucun message d’erreur à régler'])
    rerender(<OverviewView overview={overview({ incidents: null })} failed={false} />)
    expect(within(incidentsRegion()).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Indisponible pour le moment'])
  })

  it('gives lower bounds when there were too many incidents to read them all', () => {
    render(<OverviewView overview={overview({ incidents: { groups: [group()], complete: false } })} failed={false} />)
    expect(within(incidentsRegion()).getByText(/^au moins 3 fois, au moins 2 membres, la dernière le/)).toBeTruthy()
  })

  it('« Réglé » settles the group up to its newest incident, hides the line and asks for new figures', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, resolved: 3 })))
    vi.stubGlobal('fetch', fetchMock)
    const onIncidentsChange = vi.fn()
    const shown = overview({ incidents: { groups: [group(), group({ kind: 'audio_track', lastId: 40 })], complete: true } })
    const { rerender } = render(<OverviewView overview={shown} failed={false} onIncidentsChange={onIncidentsChange} />)

    fireEvent.click(screen.getByRole('button', { name: 'Marquer « Dune : la lecture ne démarre pas » comme réglé' }))

    await waitFor(() => expect(onIncidentsChange).toHaveBeenCalledTimes(1))
    expect(fetchMock).toHaveBeenCalledWith(RESOLVE_INCIDENTS_URL, expect.objectContaining({ method: 'POST' }))
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toEqual({ kind: 'playback_start', titleKey: `film:${DUNE_ID}`, throughId: 42 })

    const items = () => within(incidentsRegion()).getAllByRole('listitem')
    expect(items().map((item) => item.textContent)).toEqual([expect.stringContaining('la piste de langue choisie ne fonctionne pas')])
    expect(screen.getByRole('status').textContent).toBe('« Dune : la lecture ne démarre pas » est marqué comme réglé.')
    expect(document.activeElement?.id).toBe('overview-incidents')

    // The figures read before the new reading still hold the group: it stays hidden
    rerender(<OverviewView overview={shown} failed={false} onIncidentsChange={onIncidentsChange} />)
    expect(items()).toHaveLength(1)

    // A new incident of that group after « Réglé »: the line is back
    rerender(<OverviewView
      overview={overview({ incidents: { groups: [group({ count: 1, members: 1, lastId: 43 })], complete: true } })}
      failed={false}
      onIncidentsChange={onIncidentsChange}
    />)
    expect(items()).toHaveLength(1)
    expect(within(items()[0]).getByText('Dune : la lecture ne démarre pas')).toBeTruthy()
  })

  it('keeps the line and says so when « Réglé » fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Erreur' }), { status: 500 })))
    const onIncidentsChange = vi.fn()
    render(<OverviewView overview={overview({ incidents: { groups: [group()], complete: true } })} failed={false} onIncidentsChange={onIncidentsChange} />)

    fireEvent.click(screen.getByRole('button', { name: /comme réglé$/ }))

    await waitFor(() => expect(addToast).toHaveBeenCalledWith('error', 'Action impossible', expect.any(String)))
    expect(within(incidentsRegion()).getAllByRole('listitem')).toHaveLength(1)
    expect(onIncidentsChange).not.toHaveBeenCalled()
  })

  it('takes the focus when opened from an incident email (#incidents)', async () => {
    window.location.hash = '#incidents'
    render(<OverviewView overview={overview({ incidents: { groups: [group()], complete: true } })} failed={false} />)
    await waitFor(() => expect(document.activeElement?.id).toBe('overview-incidents'))
    expect(incidentsRegion().id).toBe('incidents')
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
