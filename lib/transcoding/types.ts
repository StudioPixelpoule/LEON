/**
 * Types et constantes pour le service de transcodage LEON
 */

import path from 'path'

// ─── Configuration ──────────────────────────────────────────────────────────
export const TRANSCODED_DIR = process.env.TRANSCODED_DIR || '/leon/transcoded'
export const MEDIA_DIR = process.env.MEDIA_DIR || '/leon/media/films'
export const SERIES_DIR = process.env.PCLOUD_SERIES_PATH || '/leon/media/series'
export const STATE_FILE = path.join(TRANSCODED_DIR, 'queue-state.json')
export const MAX_CONCURRENT_TRANSCODES = 1
/**
 * Length of one HLS segment (video and every audio track), in seconds.
 * Must be a whole multiple of KEYFRAME_INTERVAL_SECONDS: FFmpeg only cuts a
 * segment on a keyframe, so a forced keyframe has to fall on every boundary.
 * Applies to new conversions only; films converted earlier keep 2-second
 * segments and are served as they are.
 */
export const SEGMENT_DURATION_SECONDS = 6
/**
 * Interval between two forced keyframes (GOP size = fps × this value), in
 * seconds. Kept at 2 so file size, quality and seek precision stay as measured.
 */
export const KEYFRAME_INTERVAL_SECONDS = 2
export const AUTO_SAVE_INTERVAL = 30000
export const VIDEO_EXTENSIONS = ['.mkv', '.mp4', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v']

// ─── Interfaces ─────────────────────────────────────────────────────────────
export interface TranscodeJob {
  id: string
  filepath: string
  filename: string
  outputDir: string
  status: 'pending' | 'transcoding' | 'completed' | 'failed' | 'cancelled'
  progress: number
  startedAt?: string
  completedAt?: string
  error?: string
  priority: number
  estimatedDuration?: number
  currentTime?: number
  speed?: number
  pid?: number
  fileSize?: number
  mtime?: string
  retryCount?: number
}

export interface TranscodeStats {
  totalFiles: number
  completedFiles: number
  pendingFiles: number
  failedFiles: number
  currentJob?: TranscodeJob
  activeJobs?: TranscodeJob[]
  activeCount?: number
  maxConcurrent?: number
  isRunning: boolean
  /** Manual pause by an administrator: the conversion is frozen until resumed. */
  isPaused: boolean
  /**
   * A conversion is frozen, or held back before its start, because somebody is
   * watching. False during a manual pause, which then takes precedence.
   */
  suspendedForPlayback: boolean
  /** Why the conversion is paused: by an administrator, because somebody is watching, or not at all. */
  pauseReason: 'manual' | 'playback' | null
  estimatedTimeRemaining?: number
  diskUsage?: string
  autoStartEnabled: boolean
  watcherActive: boolean
}

/** A conversion that failed for good, kept for the admin to see, dismiss or retry. */
export interface FailedJob {
  id: string
  /** Original file. */
  filepath: string
  filename: string
  /** Readable name, for display. */
  title: string
  /** ISO date of the failure. */
  failedAt: string
  /** Short reason: the last lines FFmpeg printed, or the error message. */
  reason: string
}

export interface QueueState {
  queue: TranscodeJob[]
  completedJobs: TranscodeJob[]
  /** Absent from state files written before this list existed. */
  failedJobs?: FailedJob[]
  interruptedJob?: TranscodeJob
  isRunning: boolean
  isPaused: boolean
  lastSaved: string
  version: number
}

/** Résultat de l'analyse ffprobe des pistes */
export interface StreamInfo {
  audioCount: number
  subtitleCount: number
  audios: Array<{ index: number; language: string; title?: string }>
  subtitles: Array<{ index: number; language: string; title?: string; codec: string }>
}

/** Informations d'une piste audio dans le manifest */
export interface AudioInfoEntry {
  index: number
  language: string
  title: string
  playlist: string
  isDefault: boolean
}

/** Fichier média scanné */
export interface ScannedMediaFile {
  filepath: string
  filename: string
  mtime: Date
  size: number
}

/** Item transcodé retourné par listTranscoded */
export interface TranscodedItem {
  name: string
  folder: string
  transcodedAt: string
  segmentCount: number
  isComplete: boolean
  hasMultiAudio: boolean
  hasSubtitles: boolean
  audioCount: number
  subtitleCount: number
}
