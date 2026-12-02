// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import {
  ActiveJobsDisplay,
  PLAYBACK_SUSPENSION_LABEL,
  transcodeStatusLabel,
} from '@/components/admin/components/TranscodeStats'
import type { TranscodeStats } from '@/components/admin/hooks/useTranscodeQueue'

const baseStats: TranscodeStats = {
  totalFiles: 2,
  completedFiles: 0,
  pendingFiles: 1,
  failedFiles: 0,
  isRunning: true,
  isPaused: false,
  activeJobs: [{ id: 'job', filename: 'film.mkv', progress: 40, speed: 1.2 }],
  activeCount: 1,
  maxConcurrent: 1,
}

afterEach(cleanup)

describe('transcoding screen: suspension while somebody is watching', () => {
  it('says so in the status line', () => {
    expect(PLAYBACK_SUSPENSION_LABEL).toBe('En pause : quelqu’un regarde')
    expect(transcodeStatusLabel({ ...baseStats, suspendedForPlayback: true })).toBe(PLAYBACK_SUSPENSION_LABEL)
  })

  it('keeps the other states as they were', () => {
    expect(transcodeStatusLabel(null)).toBe('Arrêté')
    expect(transcodeStatusLabel({ ...baseStats, isRunning: false })).toBe('Arrêté')
    expect(transcodeStatusLabel({ ...baseStats, isPaused: true, suspendedForPlayback: false })).toBe('Pause')
    expect(transcodeStatusLabel({ ...baseStats, suspendedForPlayback: false })).toBe('Actif')
    expect(transcodeStatusLabel(baseStats)).toBe('Actif')
  })

  it('shows the mention on the conversion in progress', () => {
    render(<ActiveJobsDisplay stats={{ ...baseStats, suspendedForPlayback: true }} />)
    expect(screen.getByText(new RegExp(PLAYBACK_SUSPENSION_LABEL))).toBeTruthy()
  })

  it('shows no mention while the conversion runs', () => {
    render(<ActiveJobsDisplay stats={baseStats} />)
    expect(screen.queryByText(new RegExp(PLAYBACK_SUSPENSION_LABEL))).toBeNull()
  })
})
