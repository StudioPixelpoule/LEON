/**
 * LEON admin: the shell with four entries (components/admin/shell) and the
 * views placed inside it. The entry and sub-tab shown are read from the
 * address (/admin?vue=…&onglet=…, see lib/admin-navigation.ts), so a reload or
 * a link comes back to the same screen. No entry has sub-tabs any more: the
 * former addresses are rewritten to /admin?vue=mediatheque or
 * /admin?vue=personnes.
 *
 * The dashboard (OverviewView) and the shell (queue counter, version) read
 * one route, GET /api/admin/overview, through useAdminOverview. On the
 * Transcodage screen, the queue counter follows the state that screen reads
 * (refreshed more often and after each action), so both always agree. The
 * Médiathèque list shows the catalogue figures of that same route and asks
 * for a new reading after a deletion, a scan, an import or a change of
 * status of a film request. The Personnes screen asks for one after an
 * account was deleted or an invitation cancelled.
 *
 * The uploads of films and episodes (TÉLÉVERSEMENT-2) are not held by the
 * Médiathèque: this page creates the upload manager (useActivateUploads), and
 * UploadProvider holds it for the whole application (app/layout.tsx,
 * TÉLÉVERSEMENT-4). A file goes on being sent when another entry is shown, or
 * when the administrator goes to Films, Séries or Ma liste; the shell and the
 * header of the site show where it stands.
 */

'use client'

import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'

import { adminHref, adminViewFor, resolveAdminLocation, rewrittenAddress } from '@/lib/admin-navigation'
import { AdminShell } from '@/components/admin/shell/AdminShell'
import { useAdminOverview } from '@/components/admin/hooks/useAdminOverview'
import { useActivateUploads } from '@/components/admin/uploads/useActivateUploads'

// Toasts
import { useToast, ToastContainer, ToastContext } from '@/components/admin/Toast/Toast'

// Admin views: one screen per entry. The former screens and sub-tabs were
// removed by ADMIN-6A; their functions are in these four screens.
import { OverviewView } from '@/components/admin/views/OverviewView'
import { LibraryScreen } from '@/components/admin/views/LibraryScreen'
import { TranscodeScreen } from '@/components/admin/views/TranscodeScreen'
import { PeopleScreen } from '@/components/admin/views/PeopleScreen'
import { EmailScreen } from '@/components/admin/views/EmailScreen'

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
  const { location, canonical, anchor } = resolveAdminLocation(searchParams)
  const view = adminViewFor(location)
  const href = adminHref(location)

  const { overview, failed, refresh: refreshOverview } = useAdminOverview()
  const { toasts, addToast, removeToast } = useToast()
  useActivateUploads()
  // Queue counter read by the Transcodage screen, while it is shown
  const [screenQueueSize, setScreenQueueSize] = useState<number | null>(null)

  useEffect(() => {
    if (view !== 'transcode') setScreenQueueSize(null)
  }, [view])

  const queueSize = view === 'transcode' && screenQueueSize !== null
    ? screenQueueSize
    : overview?.transcode?.queueSize ?? null

  // An unknown, incomplete or former address is rewritten to the screen
  // actually shown, keeping its anchor (#demandes)
  useEffect(() => {
    if (!canonical) router.replace(rewrittenAddress(href, window.location.hash, anchor), { scroll: false })
  }, [canonical, href, anchor, router])

  return (
    <ToastContext.Provider value={{ addToast }}>
      <ToastContainer toasts={toasts} removeToast={removeToast} />

      <AdminShell
        location={location}
        queueSize={queueSize}
        build={overview?.build ?? null}
      >
        {view === 'dashboard' && <OverviewView overview={overview} failed={failed} onIncidentsChange={refreshOverview} />}
        {view === 'library' && <LibraryScreen catalog={overview?.catalog ?? null} onCatalogChange={refreshOverview} onRequestsChange={refreshOverview} />}
        {view === 'transcode' && <TranscodeScreen onQueueSizeChange={setScreenQueueSize} />}
        {view === 'people' && <PeopleScreen onPeopleChange={refreshOverview} />}
        {view === 'email' && <EmailScreen />}
      </AdminShell>
    </ToastContext.Provider>
  )
}
