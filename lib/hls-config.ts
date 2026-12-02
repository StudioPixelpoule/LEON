/**
 * HLS.js settings for LEON.
 *
 * Every media is fully transcoded before it is offered: one set of settings
 * for playback, and a variant used to start again after an error.
 */

import type Hls from 'hls.js'
import type { LoadPolicy } from 'hls.js'

type HlsConfig = ConstructorParameters<typeof Hls>[0]

/** Longest wait for the first byte of an answer. */
const FIRST_BYTE_TIMEOUT_MS = 15000
/** Longest wait for a complete answer. */
const LOAD_TIMEOUT_MS = 30000

/**
 * HLS.js never retries a failed request by itself: each failure is reported
 * to the player, which decides what to do with lib/playback-retry.ts. One
 * place decides, instead of two retry mechanisms stacked on each other.
 */
const LOAD_ONCE: LoadPolicy = {
  default: {
    maxTimeToFirstByteMs: FIRST_BYTE_TIMEOUT_MS,
    maxLoadTimeMs: LOAD_TIMEOUT_MS,
    timeoutRetry: null,
    errorRetry: null,
  },
}

/** Settings for playback. */
export const HLS_PLAYBACK_CONFIG: Partial<HlsConfig> = {
  debug: false,
  enableWorker: true,

  // Start
  startPosition: -1,
  startLevel: -1,
  startFragPrefetch: true,

  // Buffer
  maxBufferLength: 30,
  maxMaxBufferLength: 60,
  maxBufferSize: 90 * 1000 * 1000,
  backBufferLength: 45,

  // Tolerance to small gaps
  maxBufferHole: 0.3,
  nudgeOffset: 0.1,
  nudgeMaxRetry: 15,

  // Audio stability
  maxAudioFramesDrift: 1,
  appendErrorMaxRetry: 8,
  stretchShortVideoTrack: true,
  forceKeyFrameOnDiscontinuity: true,

  // Loading: timeouts only, retries are decided by the player
  manifestLoadPolicy: LOAD_ONCE,
  playlistLoadPolicy: LOAD_ONCE,
  fragLoadPolicy: LOAD_ONCE,

  // Bitrate estimate
  abrEwmaDefaultEstimate: 8000000,
  abrBandWidthFactor: 0.95,
  abrBandWidthUpFactor: 0.7,

  progressive: true,
  lowLatencyMode: false,
}

/**
 * Settings to start again after an error: same as playback, from a given
 * position, and more tolerant to gaps and append errors.
 */
export function getRecoveryConfig(startPosition: number): Partial<HlsConfig> {
  return {
    ...HLS_PLAYBACK_CONFIG,
    startPosition: startPosition > 5 ? startPosition : -1,
    maxBufferHole: 1.0,
    appendErrorMaxRetry: 12,
  }
}
