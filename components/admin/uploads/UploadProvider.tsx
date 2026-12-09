'use client'

/**
 * The holder of the uploads for the whole application (TÉLÉVERSEMENT-4),
 * mounted by app/layout.tsx: a file goes on being sent when the
 * administrator goes from the admin to Films, Séries or Ma liste and back
 * (every one of these moves is a client-side navigation, never a full load).
 *
 * Light on purpose, because every page carries it: it holds no upload code.
 * The upload manager (lib/uploads/manager.ts: the queue and the list kept in
 * this browser) is created by the admin page only (useActivateUploads), the
 * one page an administrator alone can open. Until then, and for every other
 * user, there is no manager: useUploads() answers null and nothing is shown.
 *
 * Once there is a manager:
 * - while something is left to send, closing or reloading the page brings
 *   the standard warning of the browser (beforeunload), wherever the
 *   administrator is: the only browser box admitted (DECISIONS.md, « écran
 *   d'envoi »);
 * - when the page is left (pagehide), what is still to send is marked for
 *   the next page, which describes it in the upload panel;
 * - a sign-out, or another account, stops the queue for good;
 * - the indicators (shell of the admin, header of the site) ask for the
 *   panel: the Médiathèque opens it when shown (takePanelRequest).
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import type { ManagerSnapshot, UploadManager } from '@/lib/uploads/manager'
import type { UploadQueue } from '@/lib/uploads/queue'

export interface UploadsContextValue {
  manager: UploadManager
  queue: UploadQueue
  /** The queue (`items`), whether something is left to send, and the files left behind by a reload */
  snapshot: ManagerSnapshot
  /** Asks the Médiathèque to open the panel on « Envoyer depuis cet appareil » */
  requestPanel: () => void
  /** Changes at each request, for the Médiathèque already shown */
  panelRequest: number
  /** True once per request: the Médiathèque opens the panel */
  takePanelRequest: () => boolean
}

interface HostValue {
  /** Null until the admin page created it */
  uploads: UploadsContextValue | null
  /** Creates the manager of the page, once; later calls change nothing */
  activate: (create: () => UploadManager) => void
}

const HostContext = createContext<HostValue | null>(null)

/** The uploads of the page; null before the admin page was opened, for every other user, or outside the provider */
export function useUploads(): UploadsContextValue | null {
  return useContext(HostContext)?.uploads ?? null
}

/** For the admin page only (useActivateUploads): creates the manager of the page */
export function useUploadsActivation(): HostValue['activate'] | null {
  return useContext(HostContext)?.activate ?? null
}

const EMPTY: ManagerSnapshot = { items: [], leftovers: [], unfinished: false }
const noSubscription = () => () => undefined
const emptySnapshot = () => EMPTY

interface UploadProviderProps {
  children: ReactNode
  /** For tests: the manager to use, as if the admin page had created it */
  manager?: UploadManager
}

export function UploadProvider({ children, manager: given }: UploadProviderProps) {
  const [manager, setManager] = useState<UploadManager | null>(given ?? null)
  const current = useRef<UploadManager | null>(given ?? null)
  const { user, loading } = useAuth()
  /** The account the queue belongs to */
  const owner = useRef<string | null>(null)

  const activate = useCallback((create: () => UploadManager) => {
    if (current.current) return
    current.current = create()
    setManager(current.current)
  }, [])

  // The queue belongs to the account that opened the admin: a sign-out, or
  // another account in this browser, stops it (what is kept stays for later)
  useEffect(() => {
    if (given || !manager || loading) return
    const id = user?.id ?? null
    if (id !== null && owner.current === null) owner.current = id
    if (id === null || id !== owner.current) {
      manager.dispose()
      current.current = null
      owner.current = null
      setManager(null)
    }
  }, [given, manager, user, loading])

  // The provider goes away (tests; the root layout stays): nothing goes on in
  // the background. Deferred, because React mounts twice in development
  // (Strict Mode) and the same manager must survive that.
  const disposal = useRef<number | null>(null)
  useEffect(() => {
    if (disposal.current !== null) window.clearTimeout(disposal.current)
    disposal.current = null
    return () => {
      if (given) return
      disposal.current = window.setTimeout(() => {
        current.current?.dispose()
        current.current = null
      }, 0)
    }
  }, [given])

  const snapshot = useSyncExternalStore(
    manager ? manager.subscribe : noSubscription,
    manager ? manager.getSnapshot : emptySnapshot,
    emptySnapshot,
  )

  // Leaving the page: the next page takes over what is still to send
  useEffect(() => {
    if (!manager) return
    const leave = () => manager.close()
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) manager.reopen()
    }
    window.addEventListener('pagehide', leave)
    window.addEventListener('pageshow', back)
    return () => {
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('pageshow', back)
    }
  }, [manager])

  const { unfinished } = snapshot
  useEffect(() => {
    if (!unfinished) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      // Older browsers need a value to show their warning
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unfinished])

  const pending = useRef(false)
  const [panelRequest, setPanelRequest] = useState(0)
  const requestPanel = useCallback(() => {
    pending.current = true
    setPanelRequest((value) => value + 1)
  }, [])
  const takePanelRequest = useCallback(() => {
    const wanted = pending.current
    pending.current = false
    return wanted
  }, [])

  const uploads = useMemo<UploadsContextValue | null>(
    () => (manager ? { manager, queue: manager.queue, snapshot, requestPanel, panelRequest, takePanelRequest } : null),
    [manager, snapshot, requestPanel, panelRequest, takePanelRequest],
  )
  const value = useMemo<HostValue>(() => ({ uploads, activate }), [uploads, activate])

  return <HostContext.Provider value={value}>{children}</HostContext.Provider>
}

/** The clock, refreshed every second while `active` (countdowns of the new tries) */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  return now
}
