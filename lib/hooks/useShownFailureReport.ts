/**
 * Reports a load-failure message of a page or a sheet when it shows
 * (ALERTES-2): once, and once only while the same message shows again in a
 * row (« Réessayer » that fails the same way). A refusal for an expired
 * session is not reported: the member is sent to sign in.
 */

'use client'

import { useEffect } from 'react'
import { useShownReporter } from './useShownReporter'
import { isSessionRefusal } from '@/lib/incidents/shown'
import type { LoadFailure } from '@/lib/incidents/page'
import type { IncidentKind } from '@/lib/incidents/kinds'

interface ShownFailure {
  /** True while the message is on screen */
  shown: boolean
  /** The message the member reads */
  message: string
  /** Why the load failed; null when it did not */
  failure: LoadFailure | null
  kind: Extract<IncidentKind, 'page' | 'sheet'>
  /** Words put before the cause: « Films », « Série « Kaamelott » (id) » */
  context: string
}

export function useShownFailureReport({ shown, message, failure, kind, context }: ShownFailure): void {
  const reportShown = useShownReporter()

  useEffect(() => {
    if (!shown || !failure || isSessionRefusal(failure.status)) return
    reportShown(message, { kind, detail: `${context} : ${failure.detail}` })
  }, [shown, message, failure, kind, context, reportShown])
}
