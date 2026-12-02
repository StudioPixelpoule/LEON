// @vitest-environment jsdom
/**
 * usePlaybackPosition: end of playback.
 * Past the completion threshold the player tells the server once that the
 * media is finished; below it (or with an unknown duration) the position is
 * saved as before.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, cleanup } from '@testing-library/react'
import { usePlaybackPosition } from '@/lib/hooks/usePlaybackPosition'

interface SentPosition {
  mediaId: string
  position: number
  duration: number | null
  media_type: string
}

interface Call {
  method: string
  url: string
  body: SentPosition | null
}

interface HookProps {
  mediaId: string
  currentTime: number
  duration: number
}

/** Stand-in for Blob that keeps the JSON payload readable. */
class FakeBlob {
  readonly text: string
  constructor(parts: string[]) {
    this.text = parts.join('')
  }
}

const DURATION = 1000
const SAVE_INTERVAL = 10_000

let calls: Call[] = []
let beacons: SentPosition[] = []
let postStatus = 200
let deleteStatus = 200
let pendingPosts: Array<() => void> = []
let holdPosts = false

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const method = init?.method ?? 'GET'
  const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as SentPosition) : null
  calls.push({ method, url: String(input), body })

  if (method === 'GET') return Response.json({ currentTime: null })
  if (method === 'DELETE') return new Response(null, { status: deleteStatus })
  if (holdPosts) await new Promise<void>((resolve) => pendingPosts.push(resolve))
  return new Response(null, { status: postStatus })
})

function posts(): SentPosition[] {
  return calls.filter((call) => call.method === 'POST').map((call) => call.body as SentPosition)
}

function deletes(): string[] {
  return calls.filter((call) => call.method === 'DELETE').map((call) => call.url)
}

/** Requests that make the server write a watch history line. */
function historyWrites(): number {
  const isCompleted = (sent: SentPosition) => sent.duration !== null && sent.position >= sent.duration * 0.95
  return (
    posts().filter(isCompleted).length +
    beacons.filter(isCompleted).length +
    deletes().filter((url) => url.includes('recordHistory=true')).length
  )
}

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
}

async function tick(): Promise<void> {
  await vi.advanceTimersByTimeAsync(SAVE_INTERVAL)
}

async function mount(currentTime: number, duration = DURATION, mediaId = 'media-1') {
  const hook = renderHook((props: HookProps) => usePlaybackPosition({ ...props, mediaType: 'movie', userId: 'user-a' }), {
    initialProps: { mediaId, currentTime, duration },
  })
  await flush()
  const seek = async (time: number, next: Partial<HookProps> = {}) => {
    hook.rerender({ mediaId, currentTime: time, duration, ...next })
    await flush()
  }
  return { ...hook, seek }
}

describe('usePlaybackPosition: end of playback', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    calls = []
    beacons = []
    pendingPosts = []
    holdPosts = false
    postStatus = 200
    deleteStatus = 200
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('Blob', FakeBlob)
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      value: vi.fn((_url: string, blob: FakeBlob) => {
        beacons.push(JSON.parse(blob.text) as SentPosition)
        return true
      }),
    })
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('announces the end once when playback crosses the threshold, without waiting for the interval', async () => {
    const player = await mount(100)
    await player.seek(960)

    expect(posts()).toEqual([{ mediaId: 'media-1', position: 960, duration: DURATION, media_type: 'movie' }])

    await player.seek(970)
    await tick()
    await player.seek(985)
    await tick()

    expect(posts()).toHaveLength(1)
    expect(historyWrites()).toBe(1)
  })

  it('sends nothing more when leaving the player after the announcement', async () => {
    const player = await mount(100)
    await player.seek(960)
    player.unmount()

    expect(beacons).toEqual([])
    expect(historyWrites()).toBe(1)
  })

  it('announces the end on leaving when the announcement did not get through', async () => {
    postStatus = 400
    const player = await mount(100)
    await player.seek(960)
    expect(posts()).toHaveLength(1)

    player.unmount()

    expect(beacons).toEqual([{ mediaId: 'media-1', position: 960, duration: DURATION, media_type: 'movie' }])
  })

  it('does not send a second announcement on leaving while the first one is on its way', async () => {
    holdPosts = true
    const player = await mount(100)
    await player.seek(960)
    player.unmount()

    expect(posts()).toHaveLength(1)
    expect(beacons).toEqual([])
    pendingPosts.forEach((resolve) => resolve())
  })

  it('tries again at the next interval after a failed announcement, not on every time update', async () => {
    postStatus = 400
    const player = await mount(100)
    await player.seek(960)
    await player.seek(961)
    await player.seek(962)
    expect(posts()).toHaveLength(1)

    postStatus = 200
    await tick()
    expect(posts()).toHaveLength(2)

    await tick()
    expect(posts()).toHaveLength(2)
  })

  it('records one history line across threshold, ended event and leaving', async () => {
    const player = await mount(100)
    await player.seek(960)
    await player.seek(1000)
    await player.result.current.markAsFinished()
    await flush()
    player.unmount()

    expect(historyWrites()).toBe(1)
    expect(deletes()).toEqual([])
    expect(beacons).toEqual([])
  })

  it('records one history line when the next episode starts after the threshold', async () => {
    const player = await mount(100)
    await player.seek(960)
    await player.result.current.markAsFinished()
    await player.seek(0, { mediaId: 'media-2', duration: DURATION })

    expect(historyWrites()).toBe(1)
    expect(deletes()).toEqual([])
  })

  it('records one history line when the next episode starts during credits under the threshold', async () => {
    const player = await mount(100)
    await player.seek(930)
    await player.result.current.markAsFinished()
    await flush()

    expect(deletes()).toEqual(['/api/playback-position?mediaId=media-1&recordHistory=true&mediaType=movie'])

    // The old episode keeps playing a little, then the player is closed
    await player.seek(940)
    await tick()
    await player.seek(960)
    await tick()
    player.unmount()

    expect(posts()).toEqual([])
    expect(beacons).toEqual([])
    expect(historyWrites()).toBe(1)
  })

  it('announces the end when the video ends before the threshold was noticed', async () => {
    const player = await mount(20, 25)
    await player.seek(25)
    expect(posts()).toEqual([])

    await player.result.current.markAsFinished()

    expect(posts()).toEqual([{ mediaId: 'media-1', position: 25, duration: 25, media_type: 'movie' }])
    expect(deletes()).toEqual([])
  })

  it('resumes normal saving after going back under the threshold, without a second history line', async () => {
    const player = await mount(100)
    await player.seek(960)
    await player.seek(500)
    await tick()

    expect(posts()).toHaveLength(2)
    expect(posts()[1]).toEqual({ mediaId: 'media-1', position: 500, duration: DURATION, media_type: 'movie' })

    // Crossing again only clears the position: the viewing is already in the history
    await player.seek(970)
    expect(posts()[2]).toEqual({ mediaId: 'media-1', position: 0, duration: null, media_type: 'movie' })
    expect(historyWrites()).toBe(1)

    player.unmount()
    expect(beacons).toEqual([])
  })

  it('saves the position on leaving after going back under the threshold', async () => {
    const player = await mount(100)
    await player.seek(960)
    await player.seek(500)
    player.unmount()

    expect(beacons).toEqual([{ mediaId: 'media-1', position: 500, duration: DURATION, media_type: 'movie' }])
  })

  it('clears the position on leaving past the threshold when the history line already exists', async () => {
    const player = await mount(100)
    await player.seek(960)
    await player.seek(500)
    postStatus = 400
    await player.seek(970)
    player.unmount()

    expect(beacons).toEqual([{ mediaId: 'media-1', position: 0, duration: null, media_type: 'movie' }])
    expect(historyWrites()).toBe(1)
  })

  it('changes nothing below the threshold', async () => {
    const player = await mount(100)
    await tick()
    expect(posts()).toEqual([{ mediaId: 'media-1', position: 100, duration: DURATION, media_type: 'movie' }])

    await player.seek(940)
    await tick()
    expect(posts()[1]).toEqual({ mediaId: 'media-1', position: 940, duration: DURATION, media_type: 'movie' })

    player.unmount()
    expect(beacons).toEqual([{ mediaId: 'media-1', position: 940, duration: DURATION, media_type: 'movie' }])
    expect(historyWrites()).toBe(0)
  })

  it('saves nothing before 30 seconds', async () => {
    const player = await mount(10)
    await tick()
    player.unmount()

    expect(posts()).toEqual([])
    expect(beacons).toEqual([])
  })

  it('never announces the end when the duration is unknown', async () => {
    const player = await mount(100, 0)
    await player.seek(5000)
    await tick()

    expect(posts()).toEqual([{ mediaId: 'media-1', position: 5000, duration: null, media_type: 'movie' }])

    await player.seek(5020)
    player.unmount()
    expect(beacons).toEqual([{ mediaId: 'media-1', position: 5020, duration: null, media_type: 'movie' }])
    expect(deletes()).toEqual([])
  })

  it('does not announce the next media as finished from the time of the previous one', async () => {
    const player = await mount(100)
    await player.seek(960)
    expect(posts()).toHaveLength(1)

    // Media switch: for one render the time is still the one of the previous media
    await player.seek(960, { mediaId: 'media-2' })
    await player.seek(0, { mediaId: 'media-2' })
    await tick()

    expect(posts()).toHaveLength(1)
    expect(posts().every((sent) => sent.mediaId === 'media-1')).toBe(true)

    // The new media gets its own announcement
    await player.seek(960, { mediaId: 'media-2' })
    expect(posts()[1]).toEqual({ mediaId: 'media-2', position: 960, duration: DURATION, media_type: 'movie' })
  })
})
