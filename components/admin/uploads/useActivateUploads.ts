'use client'

/**
 * Creates the upload manager of the page (TÉLÉVERSEMENT-4), called by the
 * admin page: the upload code is loaded with the admin only, never with the
 * pages of the other users. The manager then lives in UploadProvider, at the
 * level of the whole application, until the page is left or the
 * administrator signs out.
 *
 * Every request goes through sessionFetch, so that an expired session is
 * renewed as everywhere else in the admin (ADMIN-6C).
 */

import { useEffect } from 'react'
import { sessionFetch } from '@/lib/session-client'
import { forgetDeviceName, rememberDeviceName } from '@/lib/uploads/device-names'
import { createUploadManager, type StorageLike } from '@/lib/uploads/manager'
import { useUploadsActivation } from './UploadProvider'

function browserStorage(): StorageLike | null {
  try {
    return window.localStorage
  } catch {
    // Storage refused (private mode of some browsers): nothing is kept
    return null
  }
}

function newPageId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `page-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function useActivateUploads(): void {
  const activate = useUploadsActivation()
  useEffect(() => {
    activate?.(() => createUploadManager({
      queueDeps: {
        request: (url, init) => sessionFetch(url, init),
        now: () => Date.now(),
        setTimer: (callback, ms) => window.setTimeout(callback, ms),
        clearTimer: (handle) => window.clearTimeout(handle as number),
        onOpened: rememberDeviceName,
        onClosed: forgetDeviceName,
      },
      storage: browserStorage(),
      pageId: newPageId(),
      now: () => Date.now(),
      every: (callback, ms) => {
        const timer = window.setInterval(callback, ms)
        return () => window.clearInterval(timer)
      },
    }))
  }, [activate])
}
