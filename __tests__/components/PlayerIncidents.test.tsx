// @vitest-environment jsdom
/**
 * The player's error messages are reported (ALERTES-2): each message shown
 * sends exactly one report to /api/incidents, with the right kind and the
 * title played; an expired session, an offline browser and the same message
 * shown again send nothing more. The track list that does not load now says
 * so, and is reported.
 *
 * HLS.js is replaced by a fake that the tests drive; nothing leaves the test.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react'
import SimpleVideoPlayer from '@/components/SimpleVideoPlayer/SimpleVideoPlayer'
import { TRACK_LIST_NOTICE } from '@/components/SimpleVideoPlayer/utils/playerNotices'
import { INCIDENTS_URL, resetIncidentReports } from '@/lib/incidents/report'
import { PLAYBACK_ERROR_MESSAGES } from '@/lib/playback-retry'

const FILM_ID = '11111111-1111-4111-8111-111111111111'
const EPISODE_ID = '22222222-2222-4222-8222-222222222222'
const HLS_SRC = '/api/hls?path=%2Fmedia%2Fdune.mkv&playlist=true'
const MP4_SRC = '/api/stream?path=%2Fmedia%2Fdune.mp4'

type Handler = (event: string, data: unknown) => void

// --- Fake HLS.js -----------------------------------------------------------

const hls = vi.hoisted(() => ({ instances: [] as Array<{ emit: (event: string, data: unknown) => void }> }))

vi.mock('hls.js', () => {
  class FakeHls {
    static isSupported() { return true }
    static Events = {
      MANIFEST_LOADED: 'hlsManifestLoaded',
      MANIFEST_PARSED: 'hlsManifestParsed',
      LEVEL_LOADED: 'hlsLevelLoaded',
      AUDIO_TRACK_LOADED: 'hlsAudioTrackLoaded',
      FRAG_LOADED: 'hlsFragLoaded',
      ERROR: 'hlsError',
    }
    static ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError', OTHER_ERROR: 'otherError' }
    audioTracks: unknown[] = []
    audioTrack = 0
    private handlers = new Map<string, Handler[]>()
    constructor() { hls.instances.push(this) }
    on(event: string, handler: Handler) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler])
    }
    emit(event: string, data: unknown) {
      for (const handler of this.handlers.get(event) ?? []) handler(event, data)
    }
    loadSource() {}
    attachMedia() {}
    startLoad() {}
    recoverMediaError() {}
    destroy() {}
  }
  return { default: FakeHls }
})

// --- The player's other dependencies ---------------------------------------

interface FakeResponse {
  ok: boolean
  status: number
  json: () => Promise<unknown>
  text: () => Promise<string>
}

function answer(status: number, body: unknown = {}): FakeResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  }
}

const session = vi.hoisted(() => ({
  routes: new Map<string, () => unknown>(),
  renewSession: vi.fn(async () => 'signed-out'),
  leaveToLogin: vi.fn(() => true),
}))

vi.mock('@/lib/session-client', () => ({
  sessionFetch: vi.fn(async (url: string) => {
    for (const [prefix, respond] of session.routes) {
      if (url.startsWith(prefix)) return respond()
    }
    return { ok: true, status: 200, json: async () => ({}), text: async () => '' }
  }),
  renewSession: session.renewSession,
  leaveToLogin: session.leaveToLogin,
}))

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}))

const stable = vi.hoisted(() => ({
  savePreferences: vi.fn(),
  getInitialPreferences: () => null,
  markAsFinished: vi.fn(),
  savePosition: vi.fn(),
}))

vi.mock('@/lib/hooks/usePlayerPreferences', () => ({
  usePlayerPreferences: () => ({
    savePreferences: stable.savePreferences,
    getInitialPreferences: stable.getInitialPreferences,
    isLoaded: true,
  }),
}))
vi.mock('@/lib/hooks/usePlaybackPosition', () => ({
  usePlaybackPosition: () => ({ initialPosition: 0, markAsFinished: stable.markAsFinished }),
}))
vi.mock('@/lib/hooks/useNetworkResilience', () => ({
  useNetworkResilience: () => ({ savePosition: stable.savePosition }),
}))

// --- The reports -----------------------------------------------------------

let fetchMock: ReturnType<typeof vi.fn>

/** The bodies posted to /api/incidents. */
function reports(): Array<Record<string, string>> {
  return fetchMock.mock.calls
    .filter(([url]) => url === INCIDENTS_URL)
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)))
}

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online })
}

beforeAll(() => {
  Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: () => Promise.resolve() })
  Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, value: () => undefined })
  Object.defineProperty(HTMLMediaElement.prototype, 'load', { configurable: true, value: () => undefined })
})

beforeEach(() => {
  hls.instances.length = 0
  session.routes.clear()
  session.routes.set('/api/media-info', () => answer(200, { audioTracks: [], subtitleTracks: [] }))
  session.renewSession.mockClear()
  session.leaveToLogin.mockClear()
  resetIncidentReports()
  setOnline(true)
  fetchMock = vi.fn(async () => ({ ok: true, status: 204 }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// --- Helpers ---------------------------------------------------------------

function renderPlayer(props: { src?: string; mediaId?: string; mediaType?: 'movie' | 'episode' } = {}) {
  return render(
    <SimpleVideoPlayer
      src={props.src ?? HLS_SRC}
      title="Dune"
      mediaId={props.mediaId ?? FILM_ID}
      mediaType={props.mediaType ?? 'movie'}
      onClose={() => undefined}
    />,
  )
}

/** The current HLS.js instance, once the player has created it. */
async function currentHls() {
  await waitFor(() => expect(hls.instances.length).toBeGreaterThan(0))
  return hls.instances[hls.instances.length - 1]
}

/**
 * A fatal load failure, as HLS.js raises it: a segment carries `frag`, a
 * playlist other than the main one carries `context`.
 */
function fatalLoad(details: string, code: number, request: { frag?: string; context?: string } = {}) {
  return {
    fatal: true,
    type: 'networkError',
    details,
    response: { code },
    ...(request.frag ? { frag: { type: request.frag } } : {}),
    ...(request.context ? { context: { type: request.context } } : {}),
  }
}

/** Two failures in a row: the player gives up on a permanent refusal. */
async function failTwice(data: unknown) {
  const instance = await currentHls()
  act(() => {
    instance.emit('hlsError', data)
    instance.emit('hlsError', data)
  })
}

function playFrame(container: HTMLElement) {
  const video = container.querySelector('video') as HTMLVideoElement
  act(() => { video.dispatchEvent(new Event('playing')) })
}

const UNAVAILABLE = PLAYBACK_ERROR_MESSAGES.unavailable

// --- Tests -----------------------------------------------------------------

describe('player messages → incidents', () => {
  it('playback_start: a video refused before its first frame', async () => {
    renderPlayer()
    await failTwice(fatalLoad('manifestLoadError', 404))

    expect(await screen.findByText(UNAVAILABLE)).toBeTruthy()
    expect(reports()).toEqual([{
      kind: 'playback_start',
      mediaId: FILM_ID,
      detail: 'manifestLoadError, réponse 404, liste de lecture principale, 2 essais',
    }])
  })

  it('playback_stopped: a video refused after it played', async () => {
    const { container } = renderPlayer()
    await currentHls()
    playFrame(container)
    await failTwice(fatalLoad('levelLoadError', 403, { context: 'level' }))

    expect(await screen.findByText(UNAVAILABLE)).toBeTruthy()
    expect(reports()).toEqual([{
      kind: 'playback_stopped',
      mediaId: FILM_ID,
      detail: 'levelLoadError, réponse 403, liste de lecture vidéo, 2 essais',
    }])
  })

  it('playback_stopped: an error of the video element, after it played', async () => {
    const { container } = renderPlayer({ src: MP4_SRC })
    playFrame(container)
    const video = container.querySelector('video') as HTMLVideoElement
    Object.defineProperty(video, 'error', { configurable: true, value: { code: 3, message: 'PIPELINE_ERROR_DECODE' } })
    act(() => { video.dispatchEvent(new Event('error')) })

    expect(await screen.findByText(UNAVAILABLE)).toBeTruthy()
    expect(reports()).toEqual([{ kind: 'playback_stopped', mediaId: FILM_ID, detail: 'MediaError 3: PIPELINE_ERROR_DECODE' }])
  })

  it('segment_missing: a segment of an episode that is not there, with the episode as title', async () => {
    renderPlayer({ mediaId: EPISODE_ID, mediaType: 'episode' })
    await failTwice(fatalLoad('fragLoadError', 404, { frag: 'main' }))

    expect(await screen.findByText(UNAVAILABLE)).toBeTruthy()
    expect(reports()).toEqual([{
      kind: 'segment_missing',
      episodeId: EPISODE_ID,
      detail: 'fragLoadError, réponse 404, segment vidéo, 2 essais',
    }])
  })

  it('the same message after « Réessayer » is not reported again', async () => {
    renderPlayer()
    await failTwice(fatalLoad('manifestLoadError', 404))
    fireEvent.click(await screen.findByRole('button', { name: 'Réessayer' }))
    await waitFor(() => expect(hls.instances.length).toBe(2))
    await failTwice(fatalLoad('manifestLoadError', 404))

    expect(await screen.findByText(UNAVAILABLE)).toBeTruthy()
    expect(reports()).toHaveLength(1)
  })

  it('an expired session is shown but not reported', async () => {
    renderPlayer()
    await failTwice(fatalLoad('manifestLoadError', 401))

    expect(await screen.findByText(PLAYBACK_ERROR_MESSAGES['session-expired'])).toBeTruthy()
    expect(session.leaveToLogin).toHaveBeenCalled()
    expect(reports()).toEqual([])
  })

  it('an offline browser reports nothing', async () => {
    setOnline(false)
    renderPlayer()
    await failTwice(fatalLoad('manifestLoadError', 404))

    expect(await screen.findByText(UNAVAILABLE)).toBeTruthy()
    expect(reports()).toEqual([])
  })

  it('audio_track: a language change that the server refuses', async () => {
    session.routes.set('/api/media-info', () => answer(200, {
      audioTracks: [{ index: 1, language: 'fre' }, { index: 2, language: 'eng' }],
      subtitleTracks: [],
    }))
    session.routes.set('/api/stream-audio', () => answer(500))
    renderPlayer({ src: MP4_SRC })

    fireEvent.click(await screen.findByRole('button', { name: 'Audio et sous-titres' }))
    fireEvent.click(screen.getByRole('button', { name: 'eng' }))

    expect(await screen.findByText('Erreur serveur lors du remuxage. Le fichier est peut-être trop volumineux ou corrompu.')).toBeTruthy()
    expect(reports()).toEqual([{
      kind: 'audio_track',
      mediaId: FILM_ID,
      detail: 'piste audio 2 (eng), /api/stream-audio : réponse 500',
    }])
  })

  it('subtitles: a subtitle track that the server cannot give', async () => {
    session.routes.set('/api/media-info', () => answer(200, {
      audioTracks: [],
      subtitleTracks: [{ index: 3, language: 'Français' }],
    }))
    session.routes.set('/api/subtitles', () => answer(500, { error: 'Extraction impossible' }))
    renderPlayer()

    fireEvent.click(await screen.findByRole('button', { name: 'Audio et sous-titres' }))
    fireEvent.click(screen.getByRole('button', { name: 'Français' }))

    expect(await screen.findByText('Impossible de charger les sous-titres: 500')).toBeTruthy()
    expect(reports()).toEqual([{
      kind: 'subtitles',
      mediaId: FILM_ID,
      detail: 'piste 3 (Français), /api/subtitles : réponse 500 {"error":"Extraction impossible"}',
    }])
  })
})

describe('OpenSubtitles', () => {
  function withOneSubtitle() {
    session.routes.set('/api/media-info', () => answer(200, {
      audioTracks: [],
      subtitleTracks: [{ index: 3, language: 'Français' }],
    }))
  }

  it('none for this title (404 everywhere): shown, not reported', async () => {
    withOneSubtitle()
    session.routes.set('/api/subtitles/fetch', () => answer(404))
    renderPlayer()

    fireEvent.click(await screen.findByRole('button', { name: 'Audio et sous-titres' }))
    fireEvent.click(screen.getByRole('button', { name: /Télécharger depuis OpenSubtitles/ }))

    expect(await screen.findByText('Aucun sous-titre trouvé sur OpenSubtitles')).toBeTruthy()
    expect(reports()).toEqual([])
  })

  it('the service failing: shown and reported as subtitles, with what failed', async () => {
    withOneSubtitle()
    session.routes.set('/api/subtitles/fetch', () => answer(502))
    renderPlayer()

    fireEvent.click(await screen.findByRole('button', { name: 'Audio et sous-titres' }))
    fireEvent.click(screen.getByRole('button', { name: /Télécharger depuis OpenSubtitles/ }))

    expect(await screen.findByText('Aucun sous-titre trouvé sur OpenSubtitles')).toBeTruthy()
    expect(reports()).toEqual([{
      kind: 'subtitles',
      mediaId: FILM_ID,
      detail: 'OpenSubtitles : FR : réponse 502 ; FR Forced : réponse 502 ; EN : réponse 502',
    }])
  })
})

describe('the track list that does not load', () => {
  it('says so in a short message and reports track_list, the video playing on', async () => {
    session.routes.set('/api/media-info', () => answer(500, { error: 'ffprobe a échoué' }))
    renderPlayer()

    const notice = await screen.findByText(TRACK_LIST_NOTICE)
    expect(notice.getAttribute('role')).toBe('status')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(reports()).toEqual([{ kind: 'track_list', mediaId: FILM_ID, detail: '/api/media-info : réponse 500' }])
  })

  it('says nothing and reports nothing for an expired session', async () => {
    session.routes.set('/api/media-info', () => answer(401))
    renderPlayer()
    await currentHls()
    // Let the answer arrive
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })

    expect(screen.queryByText(TRACK_LIST_NOTICE)).toBeNull()
    expect(reports()).toEqual([])
  })

  it('shows nothing when the tracks load', async () => {
    renderPlayer()
    await currentHls()
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })

    expect(screen.queryByText(TRACK_LIST_NOTICE)).toBeNull()
    expect(reports()).toEqual([])
  })
})
