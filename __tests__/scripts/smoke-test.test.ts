/**
 * scripts/smoke-test.mjs against a local fake LEON + Supabase server: passes
 * when everything answers as expected, fails at the first confirmed failure,
 * and never prints a secret, a title or a file path.
 */

import { describe, it, expect, afterEach } from 'vitest'
import { spawn } from 'child_process'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import type { AddressInfo } from 'net'
import path from 'path'

const SCRIPT = path.resolve(__dirname, '../../scripts/smoke-test.mjs')

const TOKEN = 'fake-access-token-1234567890'
const PASSWORD = 'fake-password-ABCDEF'
const EMAIL = 'smoke@example.test'
const ANON_KEY = 'fake-anon-key'

interface Film {
  id: string
  title: string
  pcloud_fileid: string
}

const FILMS: Film[] = [
  { id: 'aaaaaaaa-0000-0000-0000-000000000001', title: 'Secret Title One', pcloud_fileid: '/leon/media/films/Secret One.mkv' },
  { id: 'bbbbbbbb-0000-0000-0000-000000000002', title: 'Secret Title Two', pcloud_fileid: '/leon/media/films/Secret Two.mkv' },
  { id: 'cccccccc-0000-0000-0000-000000000003', title: 'Secret Title Three', pcloud_fileid: '/leon/media/films/Secret Three.mkv' },
]

interface Scenario {
  /** Status answered to an anonymous catalogue request. */
  anonymousCatalogueStatus?: number
  /** Status answered by the fake Supabase sign-in. */
  signInStatus?: number
  /** Films whose first segment is empty, by file path. */
  emptySegmentFor?: string[]
  /** Films served as an old single playlist (no master), by file path. */
  singlePlaylistFor?: string[]
}

let server: Server | undefined

function handle(scenario: Scenario, req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const signedIn = req.headers.authorization === `Bearer ${TOKEN}`
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  const text = (body: string) => {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' })
    res.end(body)
  }

  if (url.pathname === '/api/health') {
    return json(200, { status: 'ok', timestamp: 1, uptime: 1, version: 'abc1234', busy: false })
  }
  if (url.pathname === '/login') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    return void res.end('<html></html>')
  }
  if (url.pathname === '/auth/v1/token') {
    const status = scenario.signInStatus ?? 200
    if (status !== 200) return json(status, { error: 'invalid_grant' })
    if (req.method !== 'POST' || req.headers.apikey !== ANON_KEY || url.searchParams.get('grant_type') !== 'password') {
      return json(400, { error: 'bad request' })
    }
    return json(200, { access_token: TOKEN, refresh_token: 'fake-refresh-token' })
  }
  if (url.pathname === '/api/media/grouped') {
    if (!signedIn) return json(scenario.anonymousCatalogueStatus ?? 401, { error: 'Non authentifié' })
    return json(200, { success: true, count: FILMS.length, media: FILMS })
  }
  if (url.pathname === '/api/hls') {
    if (!signedIn) return json(401, { error: 'Non authentifié' })
    const filePath = url.searchParams.get('path') ?? ''
    const encoded = encodeURIComponent(filePath)
    const segment = url.searchParams.get('segment')
    const variant = url.searchParams.get('variant')
    const segmentList = [
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:2',
      '#EXTINF:2.000000,',
      `/api/hls?path=${encoded}&segment=segment0.ts`,
      '#EXTINF:2.000000,',
      `/api/hls?path=${encoded}&segment=segment1.ts`,
      '#EXT-X-ENDLIST',
    ].join('\n')

    if (segment) {
      const body = scenario.emptySegmentFor?.includes(filePath) ? Buffer.alloc(0) : Buffer.from('fake-video-bytes')
      res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': body.length })
      return void res.end(body)
    }
    if (variant) return text(segmentList)
    if (scenario.singlePlaylistFor?.includes(filePath)) return text(segmentList)
    return text([
      '#EXTM3U',
      `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="fre",URI="/api/hls?path=${encoded}&variant=stream_1.m3u8"`,
      '#EXT-X-STREAM-INF:BANDWIDTH=5000000,AUDIO="audio"',
      `/api/hls?path=${encoded}&variant=stream_0.m3u8`,
    ].join('\n'))
  }
  json(404, { error: 'not found' })
}

function startServer(scenario: Scenario): Promise<string> {
  return new Promise((resolve) => {
    server = createServer((req, res) => handle(scenario, req, res))
    server.listen(0, '127.0.0.1', () => {
      const { port } = server?.address() as AddressInfo
      resolve(`http://127.0.0.1:${port}`)
    })
  })
}

function stopServer(): Promise<void> {
  return new Promise((resolve) => {
    if (!server) return resolve()
    server.close(() => resolve())
    server = undefined
  })
}

interface Result {
  code: number | null
  output: string
}

function runScript(baseUrl: string): Promise<Result> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT], {
      env: {
        ...process.env,
        SMOKE_BASE_URL: baseUrl,
        NEXT_PUBLIC_SUPABASE_URL: baseUrl,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
        TEST_USER_EMAIL: EMAIL,
        TEST_USER_PASSWORD: PASSWORD,
        SMOKE_TIMEOUT_MS: '5000',
      },
    })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString() })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, output }))
  })
}

async function run(scenario: Scenario): Promise<Result> {
  return runScript(await startServer(scenario))
}

function expectNothingSensitive(output: string): void {
  for (const secret of [TOKEN, PASSWORD, EMAIL, ANON_KEY, 'fake-refresh-token', 'Secret', '.mkv', '/leon/']) {
    expect(output).not.toContain(secret)
  }
}

describe('scripts/smoke-test.mjs', () => {
  afterEach(stopServer)

  it('passes when every check answers as expected', async () => {
    const { code, output } = await run({})
    expect(code).toBe(0)
    expect(output).toContain('PASS  health answers 200 (version abc1234)')
    expect(output).toContain('PASS  playback of film aaaaaaaa')
    expect(output).toContain('Smoke test passed')
    expect(output).not.toContain('FAIL')
    expectNothingSensitive(output)
  })

  it('accepts an old single playlist without variants', async () => {
    const { code, output } = await run({ singlePlaylistFor: [FILMS[0].pcloud_fileid] })
    expect(code).toBe(0)
    expect(output).toContain('single playlist')
  })

  it('fails when an anonymous caller is not refused (200 instead of 401)', async () => {
    const { code, output } = await run({ anonymousCatalogueStatus: 200 })
    expect(code).toBe(1)
    expect(output).toContain('FAIL  anonymous catalogue request is refused with 401 (expected 401, got 200)')
    // Stops at the first confirmed failure
    expect(output).not.toContain('signs in')
    expectNothingSensitive(output)
  })

  it('fails when the sign-in is refused', async () => {
    const { code, output } = await run({ signInStatus: 400 })
    expect(code).toBe(1)
    expect(output).toContain('FAIL  test account signs in (expected 200, got 400)')
    expect(output).not.toContain('playback')
    expectNothingSensitive(output)
  })

  it('tries another film when the first one has an empty segment', async () => {
    const { code, output } = await run({ emptySegmentFor: [FILMS[0].pcloud_fileid] })
    expect(code).toBe(0)
    expect(output).toContain('WARN  playback of film aaaaaaaa failed (first segment: empty content)')
    expect(output).toContain('PASS  playback of film bbbbbbbb')
    expectNothingSensitive(output)
  })

  it('fails when the first segment is empty for the three films tried', async () => {
    const { code, output } = await run({ emptySegmentFor: FILMS.map((film) => film.pcloud_fileid) })
    expect(code).toBe(1)
    for (const id of ['aaaaaaaa', 'bbbbbbbb', 'cccccccc']) {
      expect(output).toContain(`WARN  playback of film ${id} failed (first segment: empty content)`)
    }
    expect(output).toContain('FAIL  playback (no film could be played out of 3 tried)')
    expectNothingSensitive(output)
  })

  it('fails without printing anything sensitive when the server is unreachable', async () => {
    const baseUrl = await startServer({})
    await stopServer()
    const { code, output } = await runScript(baseUrl)
    expect(code).toBe(1)
    expect(output).toContain('FAIL  health answers 200 (network error ECONNREFUSED)')
    expectNothingSensitive(output)
  })
})
