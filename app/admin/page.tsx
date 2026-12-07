/**
 * LEON admin: the shell with four entries (components/admin/shell) and the
 * views placed inside it. The entry and sub-tab shown are read from the
 * address (/admin?vue=…&onglet=…, see lib/admin-navigation.ts), so a reload or
 * a link comes back to the same screen.
 *
 * The dashboard (OverviewView) and the shell (queue counter, version) read
 * one route, GET /api/admin/overview, through useAdminOverview. On the
 * Transcodage screen, the queue counter follows the state that screen reads
 * (refreshed more often and after each action), so both always agree. The
 * Médiathèque list shows the catalogue figures of that same route and asks
 * for a new reading after a deletion, a scan, an import or a change of
 * status of a film request.
 */

'use client'

import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'

import { adminHref, adminViewFor, resolveAdminLocation } from '@/lib/admin-navigation'
import { AdminShell } from '@/components/admin/shell/AdminShell'
import { useAdminOverview } from '@/components/admin/hooks/useAdminOverview'

// Toasts
import { useToast, ToastContainer, ToastContext } from '@/components/admin/Toast/Toast'

// Admin views (the former DashboardView, StatsView, TranscodeView and LibraryView are no longer reachable; removed by ADMIN-6)
import { OverviewView } from '@/components/admin/views/OverviewView'
import { ScanView } from '@/components/admin/views/ScanView'
import { LibraryScreen } from '@/components/admin/views/LibraryScreen'
import { PostersView } from '@/components/admin/views/PostersView'
import { CreditsSettingsView } from '@/components/admin/views/CreditsSettingsView'
import { TranscodeScreen } from '@/components/admin/views/TranscodeScreen'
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

  const { overview, failed, refresh: refreshOverview } = useAdminOverview()
  const { toasts, addToast, removeToast } = useToast()
  // Queue counter read by the Transcodage screen, while it is shown
  const [screenQueueSize, setScreenQueueSize] = useState<number | null>(null)

  useEffect(() => {
    if (view !== 'transcode') setScreenQueueSize(null)
  }, [view])

  const queueSize = view === 'transcode' && screenQueueSize !== null
    ? screenQueueSize
    : overview?.transcode?.queueSize ?? null

  // An unknown or incomplete address is rewritten to the screen actually shown
  useEffect(() => {
    if (!canonical) router.replace(href, { scroll: false })
  }, [canonical, href, router])

  return (
    <ToastContext.Provider value={{ addToast }}>
      <ToastContainer toasts={toasts} removeToast={removeToast} />

      <AdminShell
        location={location}
        queueSize={queueSize}
        build={overview?.build ?? null}
      >
        {view === 'dashboard' && <OverviewView overview={overview} failed={failed} />}
        {view === 'scan' && <ScanView />}
        {view === 'library' && <LibraryScreen catalog={overview?.catalog ?? null} onCatalogChange={refreshOverview} onRequestsChange={refreshOverview} />}
        {view === 'posters' && <PostersView />}
        {view === 'credits' && <CreditsSettingsView />}
        {view === 'transcode' && <TranscodeScreen onQueueSizeChange={setScreenQueueSize} />}
        {view === 'activity' && <ActivityView />}
        {view === 'users' && <UsersView />}
        {view === 'requests' && <RequestsView />}
      </AdminShell>
    </ToastContext.Provider>
  )
}
