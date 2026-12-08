/**
 * Admin Transcodage screen (ADMIN-3B): state shown and French wording.
 */

import { describe, it, expect } from 'vitest'
import { titleFromFilename } from '@/lib/admin-overview'
import {
  QUEUE_PREVIEW_SIZE,
  REFRESH_ACTIVE_MS,
  REFRESH_IDLE_MS,
  cleanupMessage,
  currentProgressLabel,
  elapsedLabel,
  endLabel,
  estimatedEnd,
  formatDateTime,
  isLongReason,
  queuePreview,
  recentDetail,
  refreshDelay,
  scanMessage,
  shortReason,
  toTranscodeScreen,
  transcodeHeadline,
  transcodeSummary,
  type QueueLine,
  type TranscodeReading,
} from '@/lib/admin-transcode'

const UTC = 'UTC'
const NOW = Date.parse('2026-12-06T14:00:00Z')

function reading(overrides: Partial<TranscodeReading['stats']> = {}, rest: Partial<TranscodeReading> = {}): TranscodeReading {
  return {
    stats: {
      pendingFiles: 0,
      activeCount: 0,
      currentJob: null,
      isRunning: false,
      isPaused: false,
      pauseReason: null,
      watcherActive: false,
      ...overrides,
    },
    queue: [],
    completed: [],
    failed: [],
    ...rest,
  }
}

const RUNNING_JOB = {
  id: 'job-1',
  filename: 'Dune Deuxième partie (2024).mkv',
  progress: 41.7,
  estimatedDuration: 9960,
  currentTime: 3960,
  speed: 2,
}

function waiting(count: number): TranscodeReading['queue'] {
  return Array.from({ length: count }, (_, index) => ({ id: `q${index + 1}`, filename: `Film ${index + 1}.mkv` }))
}

describe('state shown', () => {
  it('a running conversion: title without extension, whole progress, estimated end, pause and stop', () => {
    const screen = toTranscodeScreen(reading({ isRunning: true, activeCount: 1, currentJob: RUNNING_JOB, pendingFiles: 2 }, { queue: waiting(2) }), NOW)

    expect(screen.status).toBe('running')
    expect(screen.current).toEqual({
      title: 'Dune Deuxième partie (2024)',
      progress: 41,
      // (9960 - 3960) / 2 = 3000 s
      endsAt: NOW + 3_000_000,
    })
    expect(screen.queueSize).toBe(3)
    expect(screen).toMatchObject({ canStart: false, canPause: true, canResume: false, canStop: true })
  })

  it('a manual pause: frozen conversion, no estimated end, resume and stop', () => {
    const screen = toTranscodeScreen(reading({
      isRunning: true, isPaused: true, pauseReason: 'manual', activeCount: 1, currentJob: RUNNING_JOB,
    }), NOW)

    expect(screen.status).toBe('paused-manual')
    expect(screen.current?.endsAt).toBeNull()
    expect(screen).toMatchObject({ canStart: false, canPause: false, canResume: true, canStop: true })
  })

  it('a pause for a playback: the administrator can still pause it for good', () => {
    const screen = toTranscodeScreen(reading({
      isRunning: true, pauseReason: 'playback', activeCount: 1, currentJob: RUNNING_JOB,
    }), NOW)

    expect(screen.status).toBe('paused-playback')
    expect(screen.current?.endsAt).toBeNull()
    expect(screen).toMatchObject({ canPause: true, canResume: false, canStop: true })
  })

  it('a pause for a playback before any conversion starts', () => {
    const screen = toTranscodeScreen(reading({ isRunning: true, pauseReason: 'playback', pendingFiles: 3 }, { queue: waiting(3) }), NOW)
    expect(screen.status).toBe('paused-playback')
    expect(screen.current).toBeNull()
    expect(screen).toMatchObject({ canPause: true, canStop: false, canStart: false })
  })

  it('a manual pause with nothing converting still offers to resume', () => {
    const screen = toTranscodeScreen(reading({ isRunning: true, isPaused: true, pauseReason: 'manual', pendingFiles: 4 }, { queue: waiting(4) }), NOW)
    expect(screen.status).toBe('paused-manual')
    expect(screen).toMatchObject({ canResume: true, canPause: false, canStop: false, canStart: false })
  })

  it('a stopped service with films waiting offers to start; an empty one offers nothing', () => {
    expect(toTranscodeScreen(reading({ pendingFiles: 2 }, { queue: waiting(2) }), NOW))
      .toMatchObject({ status: 'idle', canStart: true, canPause: false, canResume: false, canStop: false })
    expect(toTranscodeScreen(reading(), NOW))
      .toMatchObject({ status: 'idle', canStart: false, canPause: false, canResume: false, canStop: false, queueSize: 0 })
  })

  it('counts every film waiting, even beyond the 50 the route lists', () => {
    const screen = toTranscodeScreen(reading({ pendingFiles: 60 }, { queue: waiting(50) }), NOW)
    expect(screen.pendingCount).toBe(60)
    expect(screen.queue).toHaveLength(50)
    expect(screen.queue[0]).toEqual({ id: 'q1', rank: 1, title: 'Film 1' })
    expect(screen.queueSize).toBe(60)
  })

  it('failures: most recent first, readable title from the service or from the file name', () => {
    const screen = toTranscodeScreen(reading({}, {
      failed: [
        { id: 'f1', filename: 'Old.mkv', title: 'Old', failedAt: '2026-12-01T10:00:00Z', reason: 'x' },
        { id: 'f2', filename: 'films/New one.mp4', failedAt: '2026-12-05T10:00:00Z', reason: 'y' },
      ],
    }), NOW)
    expect(screen.failures.map((failure) => [failure.id, failure.title])).toEqual([['f2', 'New one'], ['f1', 'Old']])
  })

  it('finished lately: five most recent, with the time it took', () => {
    const completed = Array.from({ length: 7 }, (_, index) => ({
      id: `c${index}`,
      filename: `Done ${index}.mkv`,
      startedAt: `2026-12-0${index + 1}T03:00:00Z`,
      completedAt: `2026-12-0${index + 1}T07:25:00Z`,
    }))
    completed.push({ id: 'no-date', filename: 'No date.mkv', startedAt: '2026-12-06T01:00:00Z', completedAt: undefined as unknown as string })
    const screen = toTranscodeScreen(reading({}, { completed }), NOW)
    expect(screen.recent.map((line) => line.id)).toEqual(['c6', 'c5', 'c4', 'c3', 'c2'])
    expect(screen.recent[0]).toEqual({ id: 'c6', title: 'Done 6', completedAt: '2026-12-07T07:25:00Z', elapsedMs: 4 * 3_600_000 + 25 * 60_000 })
  })

  it('a finished job without its start has no duration', () => {
    const screen = toTranscodeScreen(reading({}, { completed: [{ id: 'c', filename: 'A.mkv', completedAt: '2026-12-06T10:00:00Z' }] }), NOW)
    expect(screen.recent[0].elapsedMs).toBeNull()
  })

  // ADMIN-6D: the route gives the catalogue title of a finished conversion
  it('shows the catalogue title of a finished conversion, the file name without it', () => {
    const screen = toTranscodeScreen(reading({}, {
      completed: [
        { id: 'film', filename: 'Dune.Part.Two.2024.mkv', title: 'Dune : Deuxième partie', completedAt: '2026-12-06T10:00:00Z' },
        { id: 'episode', filename: 'Kaamelott.S01E03.mkv', title: 'Kaamelott (S1E3)', completedAt: '2026-12-06T09:00:00Z' },
        { id: 'blank', filename: 'Heat.1995.mkv', title: '  ', completedAt: '2026-12-06T08:00:00Z' },
        { id: 'none', filename: 'Ronin.1998.mkv', completedAt: '2026-12-06T07:00:00Z' },
      ],
    }), NOW)
    expect(screen.recent.map((line) => line.title)).toEqual([
      'Dune : Deuxième partie',
      'Kaamelott (S1E3)',
      titleFromFilename('Heat.1995.mkv'),
      titleFromFilename('Ronin.1998.mkv'),
    ])
  })

  it('folder watching: from the watcher, else from the stats', () => {
    expect(toTranscodeScreen(reading({ watcherActive: false }, { watcher: { isWatching: true } }), NOW).watcherActive).toBe(true)
    expect(toTranscodeScreen(reading({ watcherActive: true }, { watcher: null }), NOW).watcherActive).toBe(true)
    expect(toTranscodeScreen(reading(), NOW).watcherActive).toBe(false)
  })

  it('tolerates an answer without lists', () => {
    const screen = toTranscodeScreen({ stats: { pendingFiles: 0, isRunning: false, isPaused: false } }, NOW)
    expect(screen).toMatchObject({ status: 'idle', queue: [], failures: [], recent: [], queueSize: 0 })
  })
})

describe('estimated end', () => {
  it('needs a speed, a duration and a position short of the end', () => {
    expect(estimatedEnd({ id: 'a', filename: 'a', speed: 0, estimatedDuration: 100, currentTime: 10 }, NOW)).toBeNull()
    expect(estimatedEnd({ id: 'a', filename: 'a', speed: 2, estimatedDuration: 100, currentTime: 0 }, NOW)).toBeNull()
    expect(estimatedEnd({ id: 'a', filename: 'a', speed: 2, estimatedDuration: 100, currentTime: 100 }, NOW)).toBeNull()
    expect(estimatedEnd({ id: 'a', filename: 'a', speed: 2, estimatedDuration: 100, currentTime: 50 }, NOW)).toBe(NOW + 25_000)
  })

  it('says the hour, "demain" or the date', () => {
    expect(endLabel(Date.parse('2026-12-06T19:17:00Z'), NOW, UTC)).toBe('fin vers 19 h 17')
    expect(endLabel(Date.parse('2026-12-07T03:05:00Z'), NOW, UTC)).toBe('fin vers demain, 3 h 05')
    expect(endLabel(Date.parse('2026-12-09T03:05:00Z'), NOW, UTC)).toBe('fin vers le 9 décembre, 3 h 05')
  })

  it('goes after the percentage when known', () => {
    expect(currentProgressLabel({ title: 'A', progress: 42, endsAt: Date.parse('2026-12-06T19:17:00Z') }, NOW, UTC))
      .toBe('42 %, fin vers 19 h 17')
    expect(currentProgressLabel({ title: 'A', progress: 42, endsAt: null }, NOW, UTC)).toBe('42 %')
  })
})

describe('title-sentence', () => {
  it('one wording per state', () => {
    expect(transcodeHeadline('running')).toBe('Une conversion en cours.')
    expect(transcodeHeadline('paused-manual')).toBe('Conversion en pause.')
    expect(transcodeHeadline('paused-playback')).toBe('En pause : quelqu\'un regarde un film.')
    expect(transcodeHeadline('idle')).toBe('Aucune conversion en cours.')
  })

  it('films waiting and failures, with their plurals', () => {
    expect(transcodeSummary(12, 0)).toBe('Douze films attendent leur tour, aucun échec.')
    expect(transcodeSummary(1, 1)).toBe('Un film attend son tour, un échec.')
    expect(transcodeSummary(0, 3)).toBe("Aucun film n'attend son tour, trois échecs.")
    expect(transcodeSummary(42, 21)).toBe('42 films attendent leur tour, 21 échecs.')
  })
})

describe('queue cut to six', () => {
  const lines = (count: number): QueueLine[] =>
    Array.from({ length: count }, (_, index) => ({ id: `q${index + 1}`, rank: index + 1, title: `Film ${index + 1}` }))

  it('shows the first six, says how many and offers the others', () => {
    const preview = queuePreview(lines(12), 12, false)
    expect(preview.lines).toHaveLength(QUEUE_PREVIEW_SIZE)
    expect(preview.lines.at(-1)?.rank).toBe(6)
    expect(preview.shownLabel).toBe('6 films affichés sur 12.')
    expect(preview.moreLabel).toBe('Afficher les 6 autres')
  })

  it('expanded, shows them all', () => {
    expect(queuePreview(lines(12), 12, true)).toEqual({ lines: lines(12), shownLabel: null, moreLabel: null })
  })

  it('one more: "Afficher l\'autre"', () => {
    expect(queuePreview(lines(7), 7, false).moreLabel).toBe("Afficher l'autre")
  })

  it('six or fewer: nothing to add', () => {
    expect(queuePreview(lines(6), 6, false)).toEqual({ lines: lines(6), shownLabel: null, moreLabel: null })
    expect(queuePreview([], 0, false)).toEqual({ lines: [], shownLabel: null, moreLabel: null })
  })

  it('beyond what the route lists, still says the true total', () => {
    const preview = queuePreview(lines(50), 60, true)
    expect(preview.lines).toHaveLength(50)
    expect(preview.shownLabel).toBe('50 films affichés sur 60.')
    expect(preview.moreLabel).toBeNull()
  })
})

describe('dates and durations', () => {
  it('date and hour', () => {
    expect(formatDateTime('2026-12-04T07:17:00Z', UTC)).toBe('4 décembre, 7 h 17')
    expect(formatDateTime('not a date', UTC)).toBe('')
  })

  it('time taken', () => {
    expect(elapsedLabel(4 * 3_600_000 + 25 * 60_000)).toBe('en 4 h 25')
    expect(elapsedLabel(3_600_000 + 5 * 60_000)).toBe('en 1 h 05')
    expect(elapsedLabel(52 * 60_000)).toBe('en 52 min')
    expect(elapsedLabel(20_000)).toBe("en moins d'une minute")
  })

  it('finished line', () => {
    const line = { id: 'c', title: 'Dune', completedAt: '2026-12-04T07:17:00Z', elapsedMs: 4 * 3_600_000 + 25 * 60_000 }
    expect(recentDetail(line, UTC)).toBe('4 décembre, 7 h 17, en 4 h 25')
    expect(recentDetail({ ...line, elapsedMs: null }, UTC)).toBe('4 décembre, 7 h 17')
  })
})

describe('failure reasons', () => {
  it('folds a long or multi-line reason, keeps a short one whole', () => {
    expect(isLongReason('Conversion failed')).toBe(false)
    expect(isLongReason('line 1\nline 2')).toBe(true)
    expect(isLongReason('x'.repeat(121))).toBe(true)
    expect(shortReason('first line\nsecond line')).toBe('first line')
    expect(shortReason('x'.repeat(200))).toHaveLength(120)
    expect(shortReason('x'.repeat(200)).endsWith('…')).toBe(true)
  })
})

describe('refresh and messages', () => {
  it('every 5 seconds while a conversion exists, every 30 otherwise', () => {
    const running = toTranscodeScreen(reading({ isRunning: true, activeCount: 1, currentJob: RUNNING_JOB }), NOW)
    expect(refreshDelay(running)).toBe(REFRESH_ACTIVE_MS)
    expect(refreshDelay(toTranscodeScreen(reading(), NOW))).toBe(REFRESH_IDLE_MS)
    expect(refreshDelay(null)).toBe(REFRESH_IDLE_MS)
  })

  it('scan and cleanup results', () => {
    expect(scanMessage(0)).toBe('Aucun nouveau film à convertir')
    expect(scanMessage(1)).toBe('1 film ajouté à la file')
    expect(scanMessage(3)).toBe('3 films ajoutés à la file')
    expect(cleanupMessage(0)).toBe('Aucune conversion incomplète')
    expect(cleanupMessage(2)).toBe('2 conversions incomplètes supprimées')
  })
})
