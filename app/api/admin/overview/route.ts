/**
 * API Route: admin dashboard (ADMIN-2)
 * GET /api/admin/overview - every figure of the Tableau de bord, read-only.
 *
 * One figure, one source:
 * - catalogue: films and episodes marked converted, series with at least one
 *   converted episode (what the catalogue pages show), counted by the database;
 * - space on the NAS: fs.statfs on the films folder (the volume itself, never
 *   a walk through folders);
 * - people and playbacks: Supabase Auth accounts, positions updated in the
 *   last 5 minutes (definition of the former /api/stats/watching, removed by ADMIN-6A);
 * - conversion: the in-memory state of the transcoding service, as the
 *   Transcodage screen reads it;
 * - film requests: media_requests still pending;
 * - series safety: the last report of the guards of the ghost series cleanup
 *   (in memory, lib/series-safety.ts), when a guard blocked or left series aside;
 * - error messages seen by members (ALERTES-3): the rows of the incidents
 *   table not settled yet (lib/incidents/admin-list.ts), grouped by title and
 *   kind of problem by lib/admin-incidents.ts.
 * The figures are computed by lib/admin-overview.ts. A source that fails is
 * answered as null rather than failing the whole screen.
 *
 * ⚠️ Admin route - authentication required
 */

import { statfs } from 'fs/promises'
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, authErrorResponse } from '@/lib/api-auth'
import { createSupabaseAdmin } from '@/lib/supabase'
import transcodingService, { MEDIA_DIR } from '@/lib/transcoding-service'
import {
  ACTIVE_PLAYBACK_WINDOW_MS,
  computeOverview,
  type AccountReading,
  type CatalogReading,
  type PositionReading,
  type RequestReading,
  type SeriesSafetyReading,
  type TranscodeReading,
  type VolumeReading,
} from '@/lib/admin-overview'
import { getSeriesSafetyReport } from '@/lib/series-safety'
import { readUnresolvedIncidents } from '@/lib/incidents/admin-list'

export const dynamic = 'force-dynamic'

type Supabase = ReturnType<typeof createSupabaseAdmin>

/** Supabase Auth answers at most this many accounts per page */
const ACCOUNTS_PER_PAGE = 100
/** Same lower bound as the former /api/stats/watching: a position under 30 s is not a playback */
const MIN_PLAYBACK_POSITION_SECONDS = 30

/** Run one reading; a failure is logged and gives null */
async function settle<T>(label: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read()
  } catch (error) {
    console.error(`[ADMIN] Overview: ${label} unavailable:`, error instanceof Error ? error.message : error)
    return null
  }
}

interface CountAnswer {
  count: number | null
  error: { message: string } | null
}

function countOf(label: string, answer: CountAnswer): number {
  if (answer.error) throw new Error(`${label}: ${answer.error.message}`)
  return answer.count ?? 0
}

async function readCatalog(supabase: Supabase): Promise<CatalogReading> {
  const head = { count: 'exact' as const, head: true }
  const [films, pendingFilms, series, episodes, pendingEpisodes] = await Promise.all([
    supabase.from('media').select('id', head).eq('is_transcoded', true),
    supabase.from('media').select('id', head).not('is_transcoded', 'is', true),
    // Inner embedding: only the series that have at least one converted episode
    supabase.from('series').select('id, episodes!inner(id)', head).eq('episodes.is_transcoded', true),
    supabase.from('episodes').select('id', head).eq('is_transcoded', true).not('series_id', 'is', null),
    supabase.from('episodes').select('id', head).not('is_transcoded', 'is', true).not('series_id', 'is', null),
  ])
  return {
    films: countOf('films', films),
    series: countOf('series', series),
    episodes: countOf('episodes', episodes),
    pendingConversion: countOf('pending films', pendingFilms) + countOf('pending episodes', pendingEpisodes),
  }
}

async function readAccounts(supabase: Supabase): Promise<AccountReading[]> {
  const accounts: AccountReading[] = []
  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: ACCOUNTS_PER_PAGE })
    if (error) throw new Error(error.message)
    const users = data?.users ?? []
    accounts.push(...users.map((user) => ({ id: user.id, email: user.email ?? null })))
    if (users.length < ACCOUNTS_PER_PAGE) return accounts
  }
}

async function readRecentPositions(supabase: Supabase, now: number): Promise<PositionReading[]> {
  const since = new Date(now - ACTIVE_PLAYBACK_WINDOW_MS).toISOString()
  const { data, error } = await supabase
    .from('playback_positions')
    .select('user_id, updated_at')
    .gt('position', MIN_PLAYBACK_POSITION_SECONDS)
    .gt('updated_at', since)
  if (error) throw new Error(error.message)
  return (data ?? []).map((row: { user_id: string | null; updated_at: string }) => ({
    userId: row.user_id,
    updatedAt: row.updated_at,
  }))
}

async function readPendingRequests(supabase: Supabase): Promise<RequestReading[]> {
  const { data, error } = await supabase.from('media_requests').select('user_id').eq('status', 'pending')
  if (error) throw new Error(error.message)
  return (data ?? []).map((row: { user_id: string | null }) => ({ userId: row.user_id }))
}

async function readVolume(): Promise<VolumeReading> {
  const stats = await statfs(MEDIA_DIR)
  return {
    totalBytes: stats.blocks * stats.bsize,
    freeBytes: stats.bfree * stats.bsize,
    availableBytes: stats.bavail * stats.bsize,
  }
}

function readSeriesSafety(): SeriesSafetyReading | null {
  const report = getSeriesSafetyReport()
  if (!report) return null
  return {
    refusal: report.refusal?.message ?? null,
    ignoredTitles: report.ignored.map((series) => series.title),
  }
}

async function readTranscode(): Promise<TranscodeReading> {
  const stats = await transcodingService.getStats()
  const activeJobs = stats.activeJobs ?? []
  const current = activeJobs[0] ?? stats.currentJob
  return {
    activeCount: stats.activeCount ?? activeJobs.length,
    pendingCount: stats.pendingFiles,
    failedCount: stats.failedFiles,
    current: current ? { filename: current.filename, progress: current.progress } : null,
  }
}

export async function GET(request: NextRequest) {
  const authResult = await requireAdmin(request)
  if (!authResult.user) {
    return authErrorResponse(authResult.error || 'Non authentifié', authResult.status ?? 401)
  }

  const now = Date.now()
  const supabase = await settle('database client', async () => createSupabaseAdmin())

  const [catalog, accounts, recentPositions, pendingRequests, incidents, volume, transcode] = await Promise.all([
    supabase ? settle('catalogue', () => readCatalog(supabase)) : null,
    supabase ? settle('accounts', () => readAccounts(supabase)) : null,
    supabase ? settle('playbacks', () => readRecentPositions(supabase, now)) : null,
    supabase ? settle('film requests', () => readPendingRequests(supabase)) : null,
    supabase ? settle('incidents', () => readUnresolvedIncidents(supabase)) : null,
    settle('volume', readVolume),
    settle('transcoding state', readTranscode),
  ])

  const overview = computeOverview(
    {
      catalog,
      accounts,
      recentPositions,
      pendingRequests,
      incidents,
      volume,
      transcode,
      seriesSafety: readSeriesSafety(),
      build: {
        version: process.env.NEXT_PUBLIC_BUILD_SHA || 'dev',
        startedAt: new Date(now - process.uptime() * 1000).toISOString(),
      },
    },
    now
  )

  return NextResponse.json(overview, { headers: { 'Cache-Control': 'no-store' } })
}
