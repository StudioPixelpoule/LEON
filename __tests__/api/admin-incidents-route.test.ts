/**
 * The incidents of the dashboard (ALERTES-3), through the two routes on an
 * incidents table kept in memory: GET /api/admin/overview groups the rows not
 * settled yet, POST /api/admin/incidents/resolve settles a whole group up to
 * the newest row shown, and a new incident of that group brings it back.
 * Both routes refuse anybody but an administrator.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const DUNE_ID = '11111111-1111-4111-8111-111111111111'
const HEAT_ID = '44444444-4444-4444-8444-444444444444'

interface Row {
  id: number
  kind: string
  title_key: string
  title_label: string | null
  media_id: string | null
  series_id: string | null
  user_id: string | null
  detail: string | null
  occurred_at: string
  resolved_at: string | null
  [column: string]: unknown
}

const state = vi.hoisted(() => ({
  auth: 'admin' as 'admin' | 'anonymous' | 'user',
  incidents: [] as Row[],
  nextId: 1,
  failIncidents: false,
  updates: [] as Array<{ table: string; values: Record<string, unknown>; filters: string[] }>,
}))

type Filter = (row: Row) => boolean

/** A small query on the incidents table: the filters the routes use, applied for real */
function incidentsQuery() {
  const filters: Filter[] = []
  const described: string[] = []
  let update: Record<string, unknown> | null = null
  let order: { column: string; ascending: boolean } | null = null
  let limit = Infinity
  const builder = {
    select: () => builder,
    is: (column: string, value: null) => { described.push(`${column} is ${value}`); filters.push((row) => row[column] === value); return builder },
    eq: (column: string, value: unknown) => { described.push(`${column}=${String(value)}`); filters.push((row) => row[column] === value); return builder },
    lt: (column: string, value: number) => { described.push(`${column}<${value}`); filters.push((row) => (row[column] as number) < value); return builder },
    lte: (column: string, value: number) => { described.push(`${column}<=${value}`); filters.push((row) => (row[column] as number) <= value); return builder },
    order: (column: string, options: { ascending: boolean }) => { order = { column, ascending: options.ascending }; return builder },
    limit: (count: number) => { limit = count; return builder },
    update: (values: Record<string, unknown>) => { update = values; return builder },
    then: <T>(resolve: (value: unknown) => T) => {
      if (state.failIncidents) return Promise.resolve({ data: null, error: { code: '42P01', message: 'relation does not exist' } }).then(resolve)
      let rows = state.incidents.filter((row) => filters.every((filter) => filter(row)))
      if (update) {
        state.updates.push({ table: 'incidents', values: update, filters: described })
        for (const row of rows) Object.assign(row, update)
        return Promise.resolve({ data: rows.map((row) => ({ id: row.id })), error: null }).then(resolve)
      }
      if (order) {
        const { column, ascending } = order
        rows = [...rows].sort((a, b) => ((a[column] as number) - (b[column] as number)) * (ascending ? 1 : -1))
      }
      return Promise.resolve({ data: rows.slice(0, limit).map((row) => ({ ...row })), error: null }).then(resolve)
    },
  }
  return builder
}

/** Every other table of the dashboard: empty */
function emptyQuery() {
  const builder: Record<string, unknown> = {}
  for (const name of ['select', 'eq', 'not', 'gt', 'is', 'order', 'limit']) builder[name] = () => builder
  builder.then = <T>(resolve: (value: unknown) => T) => Promise.resolve({ data: [], count: 0, error: null }).then(resolve)
  return builder
}

vi.mock('@/lib/supabase', () => ({
  createSupabaseAdmin: () => ({
    auth: { admin: { listUsers: async () => ({ data: { users: [] }, error: null }) } },
    from: (table: string) => (table === 'incidents' ? incidentsQuery() : emptyQuery()),
  }),
}))

vi.mock('@/lib/api-auth', () => ({
  requireAdmin: async () => {
    if (state.auth === 'anonymous') return { user: null, error: 'Non authentifié - Token manquant', status: 401 }
    if (state.auth === 'user') return { user: null, error: 'Accès réservé aux administrateurs', status: 403 }
    return { user: { id: 'admin-id', email: 'admin@example.test' }, error: null }
  },
  authErrorResponse: (message: string, status = 401) => Response.json({ error: message, authenticated: false }, { status }),
}))

vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>()
  const statfs = async () => { throw new Error('ENOENT') }
  return { ...actual, default: { ...actual, statfs }, statfs }
})

vi.mock('@/lib/transcoding-service', () => ({
  MEDIA_DIR: '/leon/media/films',
  default: { getStats: async () => ({ pendingFiles: 0, failedFiles: 0, activeCount: 0, activeJobs: [] }) },
}))

import { GET } from '@/app/api/admin/overview/route'
import { POST } from '@/app/api/admin/incidents/resolve/route'

function note(overrides: Partial<Row> = {}): Row {
  const row: Row = {
    id: state.nextId++,
    kind: 'playback_start',
    title_key: `film:${DUNE_ID}`,
    title_label: 'Dune',
    media_id: DUNE_ID,
    series_id: null,
    user_id: 'marie',
    detail: null,
    occurred_at: new Date(Date.UTC(2026, 11, 16, 19, state.nextId)).toISOString(),
    resolved_at: null,
    ...overrides,
  }
  state.incidents.push(row)
  return row
}

interface Group {
  kind: string
  titleKey: string
  titleLabel: string | null
  count: number
  members: number
  lastId: number
  lastDetail: string | null
}

async function readGroups(): Promise<{ status: number; groups: Group[] | null; attentionCount: number }> {
  const response = await GET(new NextRequest('http://localhost:3000/api/admin/overview'))
  const body = await response.json()
  return { status: response.status, groups: body.incidents?.groups ?? null, attentionCount: body.attentionCount }
}

function resolve(body: unknown) {
  return POST(new NextRequest('http://localhost:3000/api/admin/incidents/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }))
}

describe('incidents of the dashboard', () => {
  beforeEach(() => {
    state.auth = 'admin'
    state.incidents = []
    state.nextId = 1
    state.failIncidents = false
    state.updates = []
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('groups the rows not settled yet by title and problem, with the times, the members and the newest', async () => {
    note({ user_id: 'marie' })
    note({ user_id: 'paul' })
    const newest = note({ user_id: 'marie', detail: 'manifestLoadError 404' })
    note({ kind: 'subtitles' })
    note({ kind: 'page', title_key: '', title_label: null, media_id: null })
    note({ kind: 'page', title_key: '', title_label: null, media_id: null, user_id: 'paul' })
    note({ resolved_at: '2026-12-15T10:00:00Z' })

    const { status, groups, attentionCount } = await readGroups()
    expect(status).toBe(200)
    expect(groups).toHaveLength(3)
    const dune = groups!.find((group) => group.kind === 'playback_start')!
    expect(dune).toMatchObject({ titleLabel: 'Dune', count: 3, members: 2, lastId: newest.id, lastDetail: 'manifestLoadError 404' })
    const pages = groups!.find((group) => group.kind === 'page')!
    expect(pages).toMatchObject({ titleKey: '', titleLabel: null, count: 2, members: 2 })
    // Each group is one thing that asks for attention
    expect(attentionCount).toBe(3)
  })

  it('settles every row of the group, and only that group', async () => {
    note()
    note({ user_id: 'paul' })
    const last = note()
    note({ kind: 'subtitles' })
    note({ title_key: `film:${HEAT_ID}`, title_label: 'Heat', media_id: HEAT_ID })

    const response = await resolve({ kind: 'playback_start', titleKey: `film:${DUNE_ID}`, throughId: last.id })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true, resolved: 3 })

    const settled = state.incidents.filter((row) => row.resolved_at !== null)
    expect(settled).toHaveLength(3)
    expect(settled.every((row) => row.kind === 'playback_start' && row.title_key === `film:${DUNE_ID}`)).toBe(true)
    expect(state.updates[0].filters).toEqual(['resolved_at is null', 'kind=playback_start', `title_key=film:${DUNE_ID}`, `id<=${last.id}`])

    const { groups } = await readGroups()
    expect(groups!.map((group) => group.titleLabel ?? group.kind).sort()).toEqual(['Dune', 'Heat'])
    expect(groups!.find((group) => group.titleLabel === 'Dune')!.kind).toBe('subtitles')
  })

  it('brings the line back when the same problem happens again after « Réglé »', async () => {
    const shown = note()
    await resolve({ kind: 'playback_start', titleKey: `film:${DUNE_ID}`, throughId: shown.id })
    expect((await readGroups()).groups).toEqual([])

    const again = note({ user_id: 'paul', detail: 'fragLoadError' })
    const { groups } = await readGroups()
    expect(groups).toHaveLength(1)
    expect(groups![0]).toMatchObject({ kind: 'playback_start', count: 1, members: 1, lastId: again.id, lastDetail: 'fragLoadError' })
  })

  it('leaves unsettled an incident noted after the list was read', async () => {
    const shown = note()
    const later = note()
    await resolve({ kind: 'playback_start', titleKey: `film:${DUNE_ID}`, throughId: shown.id })
    expect(state.incidents.find((row) => row.id === later.id)!.resolved_at).toBeNull()
    expect((await readGroups()).groups![0]).toMatchObject({ count: 1, lastId: later.id })
  })

  it('settles the incidents without a title by kind', async () => {
    note({ kind: 'page', title_key: '', title_label: null, media_id: null })
    const last = note({ kind: 'page', title_key: '', title_label: null, media_id: null })
    note({ kind: 'sheet', title_key: '', title_label: null, media_id: null })
    const response = await resolve({ kind: 'page', titleKey: '', throughId: last.id })
    expect(await response.json()).toEqual({ success: true, resolved: 2 })
    expect((await readGroups()).groups!.map((group) => group.kind)).toEqual(['sheet'])
  })

  it('answers « nothing to settle » when another tab already did it', async () => {
    const last = note()
    await resolve({ kind: 'playback_start', titleKey: `film:${DUNE_ID}`, throughId: last.id })
    const again = await resolve({ kind: 'playback_start', titleKey: `film:${DUNE_ID}`, throughId: last.id })
    expect(await again.json()).toEqual({ success: true, resolved: 0 })
  })

  it('says the incidents are unavailable rather than « nothing » when the table cannot be read', async () => {
    state.failIncidents = true
    const { status, groups } = await readGroups()
    expect(status).toBe(200)
    expect(groups).toBeNull()
  })

  it('refuses a body that names no group', async () => {
    note()
    for (const body of ['not json', {}, { kind: 'page', titleKey: 'everything', throughId: 9 }, { kind: 'page', titleKey: '', throughId: -1 }]) {
      const response = await resolve(body)
      expect(response.status).toBe(400)
    }
    expect(state.updates).toEqual([])
  })

  it('refuses a member who is not an administrator, and anybody without a session', async () => {
    const last = note()
    state.auth = 'user'
    expect((await resolve({ kind: 'playback_start', titleKey: `film:${DUNE_ID}`, throughId: last.id })).status).toBe(403)
    expect((await readGroups()).status).toBe(403)
    state.auth = 'anonymous'
    expect((await resolve({ kind: 'playback_start', titleKey: `film:${DUNE_ID}`, throughId: last.id })).status).toBe(401)
    expect(state.updates).toEqual([])
    expect(state.incidents[0].resolved_at).toBeNull()
  })
})
