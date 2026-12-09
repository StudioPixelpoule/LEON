'use client'

/**
 * The upload manager of the admin (TÉLÉVERSEMENT-2), held by the admin page
 * and not by the Médiathèque: a file goes on being sent when another entry
 * of the admin is shown. One queue (lib/uploads/queue.ts) per page, on
 * sessionFetch, so that an expired session is renewed as everywhere else in
 * the admin (ADMIN-6C).
 *
 * - While something is left to send, closing or reloading the page brings
 *   the standard warning of the browser (beforeunload): the only browser box
 *   admitted in the admin (DECISIONS.md, « écran d'envoi »).
 * - The name of the file on the device is kept in this browser for each
 *   upload opened, so that after a reload the file chosen again is checked
 *   against it, even when it arrives on the NAS under another name.
 * - The indicator of the shell asks for the panel: the Médiathèque opens it
 *   when shown (takePanelRequest).
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { sessionFetch } from '@/lib/session-client'
import { createUploadQueue, hasUnfinished, type QueueSnapshot, type UploadQueue } from '@/lib/uploads/queue'

/** localStorage key: upload id → name of the file on the device */
export const DEVICE_NAMES_KEY = 'leon:upload-device-names'

function readNames(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(DEVICE_NAMES_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    // Storage refused or damaged: the name on the NAS is checked instead
    return {}
  }
}

function writeNames(names: Record<string, string>): void {
  try {
    if (Object.keys(names).length === 0) window.localStorage.removeItem(DEVICE_NAMES_KEY)
    else window.localStorage.setItem(DEVICE_NAMES_KEY, JSON.stringify(names))
  } catch {
    // Same as above
  }
}

/** Name of the file on the device for an upload opened in this browser, null when unknown */
export function deviceNameOf(uploadId: string): string | null {
  if (typeof window === 'undefined') return null
  const name = readNames()[uploadId]
  return typeof name === 'string' ? name : null
}

/** Forgets the device name of an upload over or abandoned */
export function forgetDeviceName(uploadId: string): void {
  if (typeof window === 'undefined') return
  const names = readNames()
  if (!(uploadId in names)) return
  delete names[uploadId]
  writeNames(names)
}

export interface UploadsContextValue {
  queue: UploadQueue
  snapshot: QueueSnapshot
  /** Asks the Médiathèque to open the panel on « Envoyer depuis cet appareil » */
  requestPanel: () => void
  /** Changes at each request, for the Médiathèque already shown */
  panelRequest: number
  /** True once per request: the Médiathèque opens the panel */
  takePanelRequest: () => boolean
}

const UploadsContext = createContext<UploadsContextValue | null>(null)

/** The upload manager of the page; null outside the admin page (screens tested alone) */
export function useUploads(): UploadsContextValue | null {
  return useContext(UploadsContext)
}

interface UploadProviderProps {
  children: ReactNode
  /** For tests: the queue to use instead of one on sessionFetch */
  queue?: UploadQueue
}

export function UploadProvider({ children, queue: given }: UploadProviderProps) {
  const [queue] = useState<UploadQueue>(() => given ?? createUploadQueue({
    request: (url, init) => sessionFetch(url, init),
    now: () => Date.now(),
    setTimer: (callback, ms) => window.setTimeout(callback, ms),
    clearTimer: (handle) => window.clearTimeout(handle as number),
    onOpened: (uploadId, deviceFileName) => {
      const names = readNames()
      names[uploadId] = deviceFileName
      writeNames(names)
    },
    onClosed: forgetDeviceName,
  }))

  // The page is left: nothing goes on in the background, what the server holds
  // can be resumed. Deferred, because React mounts twice in development (Strict
  // Mode) and the same queue must survive that.
  const disposal = useRef<number | null>(null)
  useEffect(() => {
    if (disposal.current !== null) window.clearTimeout(disposal.current)
    disposal.current = null
    return () => {
      if (!given) disposal.current = window.setTimeout(() => queue.dispose(), 0)
    }
  }, [queue, given])

  const snapshot = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot)
  const unfinished = hasUnfinished(snapshot.items)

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

  const value = useMemo<UploadsContextValue>(
    () => ({ queue, snapshot, requestPanel, panelRequest, takePanelRequest }),
    [queue, snapshot, requestPanel, panelRequest, takePanelRequest],
  )

  return <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>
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
