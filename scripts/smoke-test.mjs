#!/usr/bin/env node
/**
 * Production smoke test, run after each deployment (see
 * .github/workflows/post-deploy-check.yml). Node 20, no dependency.
 *
 * Checks, against SMOKE_BASE_URL:
 *   - /api/health answers 200;
 *   - anonymous: /api/media/grouped answers 401 and /login answers 200;
 *   - the test account signs in through the Supabase API;
 *   - signed in: /api/media/grouped answers 200 with at least one media;
 *   - playback: master playlist, one variant playlist and its first segment
 *     answer 200 for one film (up to MAX_FILMS_TRIED films are tried).
 *
 * One line per check, non-zero exit code at the first confirmed failure.
 *
 * Logs are public (GitHub Actions): never print a token, a password, a film
 * title or a file path. Films are named by the first characters of their id.
 *
 * Environment:
 *   SMOKE_BASE_URL                 e.g. https://leon.direct
 *   NEXT_PUBLIC_SUPABASE_URL       Supabase project URL
 *   NEXT_PUBLIC_SUPABASE_ANON_KEY  Supabase anon key
 *   TEST_USER_EMAIL / TEST_USER_PASSWORD  test account (plain user)
 *   SMOKE_TIMEOUT_MS               optional, per request (default 30000)
 */

const MAX_FILMS_TRIED = 3

class CheckFailure extends Error {}

function requireEnv(name) {
  const value = process.env[name]
  if (!value) throw new CheckFailure(`missing environment variable ${name}`)
  return value
}

function pass(label, detail = '') {
  console.log(`PASS  ${label}${detail ? ` (${detail})` : ''}`)
}

function fail(label, detail) {
  console.log(`FAIL  ${label} (${detail})`)
}

/** Network error summary that can never contain a URL, a path or a secret. */
function describeNetworkError(error) {
  if (error instanceof Error && error.name === 'TimeoutError') return 'timeout'
  const code = error instanceof Error && error.cause && typeof error.cause === 'object' ? error.cause.code : undefined
  return typeof code === 'string' ? `network error ${code}` : 'network error'
}

function shortId(id) {
  return String(id).slice(0, 8)
}

function createClient(timeoutMs) {
  return async function request(url, init = {}) {
    try {
      return await fetch(url, { redirect: 'manual', ...init, signal: AbortSignal.timeout(timeoutMs) })
    } catch (error) {
      throw new CheckFailure(describeNetworkError(error))
    }
  }
}

/** Runs one check: prints PASS or FAIL, and rethrows on failure. */
async function check(label, run) {
  try {
    const detail = await run()
    pass(label, detail)
  } catch (error) {
    fail(label, error instanceof CheckFailure ? error.message : 'unexpected error')
    throw new CheckFailure(label)
  }
}

async function expectStatus(response, expected) {
  if (response.status !== expected) {
    throw new CheckFailure(`expected ${expected}, got ${response.status}`)
  }
}

/** URLs (not comments) found in an HLS playlist that carry the given query parameter. */
function playlistUrls(content, parameter) {
  const urls = []
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim()
    if (line.startsWith('#')) {
      const uri = /URI="([^"]+)"/.exec(line)
      if (uri && uri[1].includes(`${parameter}=`)) urls.push({ url: uri[1], fromTag: true })
    } else if (line.includes(`${parameter}=`)) {
      urls.push({ url: line, fromTag: false })
    }
  }
  // Plain lines first: in a master playlist they are the video variants.
  return urls.sort((a, b) => Number(a.fromTag) - Number(b.fromTag)).map((entry) => entry.url)
}

/**
 * Plays the start of one film the way the player does. Throws a CheckFailure
 * naming the step that failed.
 */
async function checkPlayback(request, baseUrl, authHeaders, filePath) {
  const masterUrl = new URL('/api/hls', baseUrl)
  masterUrl.searchParams.set('path', filePath)
  masterUrl.searchParams.set('playlist', 'true')

  const master = await request(masterUrl, { headers: authHeaders })
  if (master.status !== 200) throw new CheckFailure(`master playlist: expected 200, got ${master.status}`)
  let playlist = await master.text()

  // A master playlist lists variants; an old single playlist lists segments directly.
  const variants = playlistUrls(playlist, 'variant')
  if (variants.length > 0) {
    const variant = await request(new URL(variants[0], baseUrl), { headers: authHeaders })
    if (variant.status !== 200) throw new CheckFailure(`variant playlist: expected 200, got ${variant.status}`)
    playlist = await variant.text()
  }

  const segments = playlistUrls(playlist, 'segment')
  if (segments.length === 0) throw new CheckFailure('variant playlist: no segment listed')

  const segment = await request(new URL(segments[0], baseUrl), { headers: authHeaders })
  if (segment.status !== 200) throw new CheckFailure(`first segment: expected 200, got ${segment.status}`)
  let size
  try {
    size = (await segment.arrayBuffer()).byteLength
  } catch (error) {
    throw new CheckFailure(`first segment: ${describeNetworkError(error)}`)
  }
  if (size === 0) throw new CheckFailure('first segment: empty content')

  return `${variants.length > 0 ? 'master, variant' : 'single playlist'}, first segment ${size} bytes`
}

async function main() {
  const baseUrl = requireEnv('SMOKE_BASE_URL').replace(/\/+$/, '')
  const supabaseUrl = requireEnv('NEXT_PUBLIC_SUPABASE_URL').replace(/\/+$/, '')
  const supabaseAnonKey = requireEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY')
  const email = requireEnv('TEST_USER_EMAIL')
  const password = requireEnv('TEST_USER_PASSWORD')
  const request = createClient(Number(process.env.SMOKE_TIMEOUT_MS) || 30_000)

  console.log(`Smoke test against ${baseUrl}`)

  await check('health answers 200', async () => {
    const response = await request(`${baseUrl}/api/health`)
    await expectStatus(response, 200)
    const body = await response.json().catch(() => ({}))
    return `version ${typeof body.version === 'string' ? body.version : 'unknown'}`
  })

  await check('anonymous catalogue request is refused with 401', async () => {
    await expectStatus(await request(`${baseUrl}/api/media/grouped?limit=1`), 401)
  })

  await check('login page answers 200', async () => {
    await expectStatus(await request(`${baseUrl}/login`), 200)
  })

  let authHeaders
  await check('test account signs in', async () => {
    const response = await request(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: supabaseAnonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    // The response body is never printed: it holds the tokens.
    await expectStatus(response, 200)
    const body = await response.json().catch(() => ({}))
    if (typeof body.access_token !== 'string' || body.access_token === '') {
      throw new CheckFailure('no access token in the answer')
    }
    authHeaders = { Authorization: `Bearer ${body.access_token}` }
  })

  let films = []
  await check('signed-in catalogue request answers 200 with media', async () => {
    const response = await request(`${baseUrl}/api/media/grouped?limit=${MAX_FILMS_TRIED}`, { headers: authHeaders })
    await expectStatus(response, 200)
    const body = await response.json().catch(() => ({}))
    films = (Array.isArray(body.media) ? body.media : []).filter(
      (media) => media && typeof media.pcloud_fileid === 'string' && media.pcloud_fileid !== ''
    )
    if (films.length === 0) throw new CheckFailure('no media in the answer')
    return `${films.length} candidate film(s)`
  })

  let played = false
  for (const film of films.slice(0, MAX_FILMS_TRIED)) {
    const label = `playback of film ${shortId(film.id)}`
    try {
      pass(label, await checkPlayback(request, baseUrl, authHeaders, film.pcloud_fileid))
      played = true
      break
    } catch (error) {
      // Not confirmed yet: another film gets a chance.
      console.log(`WARN  ${label} failed (${error instanceof CheckFailure ? error.message : 'unexpected error'})`)
    }
  }
  if (!played) {
    fail('playback', `no film could be played out of ${Math.min(films.length, MAX_FILMS_TRIED)} tried`)
    throw new CheckFailure('playback')
  }

  console.log('Smoke test passed')
}

main().catch((error) => {
  if (!(error instanceof CheckFailure)) {
    console.log('FAIL  unexpected error')
  } else if (error.message.startsWith('missing environment variable')) {
    console.log(`FAIL  ${error.message}`)
  }
  console.log('Smoke test FAILED')
  process.exit(1)
})
