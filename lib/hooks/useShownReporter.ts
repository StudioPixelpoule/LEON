/**
 * One reporter of shown error messages for a component (ALERTES-2): the same
 * message shown again in a row by this component is reported once. See
 * lib/incidents/shown.ts.
 */

'use client'

import { useRef } from 'react'
import { createShownReporter, type ShownReporter } from '@/lib/incidents/shown'

export function useShownReporter(): ShownReporter {
  const reporter = useRef<ShownReporter | null>(null)
  if (reporter.current === null) reporter.current = createShownReporter()
  return reporter.current
}
