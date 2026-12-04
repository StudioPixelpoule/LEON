/**
 * LEON admin: the shell with four entries (components/admin/shell) and the
 * current views placed inside it as they are. The entry and sub-tab shown are
 * read from the address (/admin?vue=…&onglet=…, see lib/admin-navigation.ts),
 * so a reload or a link comes back to the same screen.
 */

'use client'

import { Suspense, useState, useEffect, useCallback, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'

import type { AdminView, SystemStatus, DashboardStats } from '@/types/admin'
import {
  adminHref,
  adminLocationForView,
  adminViewFor,
  resolveAdminLocation,
} from '@/lib/admin-navigation'
import { AdminShell } from '@/components/admin/shell/AdminShell'

// Toasts
import { useToast, ToastContainer, ToastContext } from '@/components/admin/Toast/Toast'

// Admin views (unchanged; StatsView is no longer reachable from the menu)
import { DashboardView } from '@/components/admin/views/DashboardView'
import { ScanView } from '@/components/admin/views/ScanView'
import { LibraryView } from '@/components/admin/views/LibraryView'
import { PostersView } from '@/components/admin/views/PostersView'
import { CreditsSettingsView } from '@/components/admin/views/CreditsSettingsView'
import { TranscodeView } from '@/components/admin/views/TranscodeView'
import { ActivityView } from '@/components/admin/views/ActivityView'
import { UsersView } from '@/components/admin/views/UsersView'
import { RequestsView } from '@/components/admin/views/RequestsView'

export default function AdminPage() {
  // useSearchParams needs a Suspense boundary for the production build
  return (
    <Suspense fallback={null}>
      <AdminPageContent />
    </Suspense>
  )
}

function AdminPageContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { location, canonical } = resolveAdminLocation(searchParams)
  const view = adminViewFor(location)
  const href = adminHref(location)

  const [status, setStatus] = useState<SystemStatus>({
    transcodingActive: false,
    watcherActive: false,
    autoStartEnabled: false
  })
  const [dashboardStats, setDashboardStats] = useState<DashboardStats | null>(null)
  const [loading, setLoading] = useState(true)

  const { toasts, addToast, removeToast } = useToast()

  // Avoid duplicate requests
  const isLoadingRef = useRef(false)
  const lastLoadRef = useRef(0)

  // An unknown or incomplete address is rewritten to the screen actually shown
  useEffect(() => {
    if (!canonical) router.replace(href, { scroll: false })
  }, [canonical, href, router])

  // In-view links (dashboard quick actions) open the entry that holds the view
  const handleNavigate = useCallback((target: AdminView) => {
    router.push(adminHref(adminLocationForView(target)))
  }, [router])

  // Load the dashboard data, at most once every 2 seconds unless forced
  const loadDashboardData = useCallback(async (force = false) => {
    const now = Date.now()
    if (!force && (isLoadingRef.current || now - lastLoadRef.current < 2000)) {
      return
    }

    isLoadingRef.current = true
    lastLoadRef.current = now

    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 8000)

      const [transcodeRes, statsRes, watchingRes, requestsRes] = await Promise.all([
        fetch('/api/transcode?quick=true', { signal: controller.signal }),
        fetch('/api/stats/dashboard', { signal: controller.signal }),
        fetch('/api/stats/watching', { signal: controller.signal }),
        fetch('/api/media-requests?status=pending', { signal: controller.signal }).catch(() => null)
      ])

      clearTimeout(timeout)

      const transcodeData = await transcodeRes.json()
      const statsData = await statsRes.json()
      const watchingData = await watchingRes.json()
      const requestsData = requestsRes && requestsRes.ok ? await requestsRes.json() : { requests: [] }

      setStatus({
        transcodingActive: transcodeData.stats?.isRunning && !transcodeData.stats?.isPaused,
        watcherActive: transcodeData.watcher?.isWatching || false,
        autoStartEnabled: transcodeData.stats?.autoStartEnabled || false
      })

      setDashboardStats({
        films: statsData.library?.totalMovies || 0,
        series: statsData.library?.totalSeries || 0,
        transcoded: transcodeData.stats?.completedFiles || 0,
        transcodedPercent: statsData.library?.totalMovies > 0
          ? Math.round((transcodeData.stats?.completedFiles || 0) / statsData.library.totalMovies * 100)
          : 0,
        postersToValidate: statsData.posters?.withoutPosters || 0,
        storageGB: statsData.storage?.mediaSizeGB || 0,
        queueSize: transcodeData.stats?.pendingFiles || 0,
        activeViewers: watchingData.activeSessions?.filter((s: { isActive: boolean }) => s.isActive).length || 0,
        pendingRequests: requestsData.requests?.length || 0
      })
    } catch (error) {
      if ((error as Error).name !== 'AbortError') {
        console.error('[ADMIN] Dashboard loading failed:', error)
      }
    } finally {
      setLoading(false)
      isLoadingRef.current = false
    }
  }, [])

  // Adaptive polling, only on the dashboard: 5s while transcoding, 15s otherwise
  useEffect(() => {
    loadDashboardData(true)

    if (view !== 'dashboard') {
      return
    }

    const getInterval = () => status.transcodingActive ? 5000 : 15000
    const interval = setInterval(() => loadDashboardData(), getInterval())

    return () => clearInterval(interval)
  }, [loadDashboardData, status.transcodingActive, view])

  return (
    <ToastContext.Provider value={{ addToast }}>
      <ToastContainer toasts={toasts} removeToast={removeToast} />

      <AdminShell location={location}>
        {view === 'dashboard' && (
          <DashboardView
            status={status}
            stats={dashboardStats}
            loading={loading}
            onNavigate={handleNavigate}
            onRefresh={loadDashboardData}
          />
        )}
        {view === 'scan' && <ScanView />}
        {view === 'library' && <LibraryView />}
        {view === 'posters' && <PostersView />}
        {view === 'credits' && <CreditsSettingsView />}
        {view === 'transcode' && <TranscodeView />}
        {view === 'activity' && <ActivityView />}
        {view === 'users' && <UsersView />}
        {view === 'requests' && <RequestsView />}
      </AdminShell>
    </ToastContext.Provider>
  )
}
