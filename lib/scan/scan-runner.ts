/**
 * Starting a series scan, shared by the admin route (/api/scan-series) and
 * by server-side triggers (file watcher enrichment).
 *
 * The scan state is a process-wide singleton: the "already running" check and
 * the state reset happen in the same synchronous step, so two callers can
 * never start two scans at once.
 */

import { getScanState, resetScanState, failScan } from './scan-state'
import { runScan } from './series-scanner'

/**
 * Claim the scan slot: returns false if a scan is already running,
 * otherwise resets the state for a new scan and returns true.
 */
export function beginScan(): boolean {
  if (getScanState().isRunning) return false
  resetScanState()
  return true
}

/**
 * Run the scan without waiting for it. Call only after beginScan() returned true.
 * A failure is logged and recorded in the scan state, never rethrown.
 */
export function launchBackgroundScan(): void {
  runScan().catch(err => {
    console.error('[SCAN] Erreur scan background:', err)
    failScan(err instanceof Error ? err.message : 'Erreur inconnue')
  })
}

/**
 * Start a background scan unless one is already running.
 * Returns true if a scan was started.
 */
export function startBackgroundScan(): boolean {
  if (!beginScan()) return false
  launchBackgroundScan()
  return true
}
