/**
 * Breached-password lookup: only the 5-character prefix of the SHA-1 digest
 * is sent, the comparison is local, and any doubt gives "unknown".
 * The real service is never called: fetch is simulated.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash } from 'crypto'
import { checkPwnedPassword, PWNED_PASSWORD_TIMEOUT_MS } from '@/lib/pwned-password'

const PASSWORD = 'correct horse battery'
const DIGEST = createHash('sha1').update(PASSWORD).digest('hex').toUpperCase()
const PREFIX = DIGEST.slice(0, 5)
const SUFFIX = DIGEST.slice(5)

// Other entries of the same range, as the service returns them
const OTHER = '0018A45C4D1DEF81644B54AB7F969B88D65'
const PADDING = '00D4F6E8FA6EECAD2A3AA415EEC418D38EC'

function range(...lines: string[]): Response {
  return new Response(lines.join('\r\n'), { status: 200, headers: { 'Content-Type': 'text/plain' } })
}

describe('checkPwnedPassword', () => {
  const fetchMock = vi.fn()
  let logs: Array<ReturnType<typeof vi.spyOn>>

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    delete process.env.PWNED_PASSWORD_CHECK
    logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {})
    )
  })

  afterEach(() => {
    logs.forEach((spy) => spy.mockRestore())
    vi.unstubAllGlobals()
    vi.useRealTimers()
    delete process.env.PWNED_PASSWORD_CHECK
  })

  it('sends only the first 5 characters of the digest, with padding requested', async () => {
    fetchMock.mockResolvedValueOnce(range(`${OTHER}:3`))

    await checkPwnedPassword(PASSWORD)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${PREFIX}`)
    expect(init.headers).toEqual({ 'Add-Padding': 'true' })
    expect(init.cache).toBe('no-store')
    expect(init.method).toBeUndefined()
    expect(init.body).toBeUndefined()
    const sent = JSON.stringify(fetchMock.mock.calls)
    expect(sent).not.toContain(SUFFIX)
    expect(sent).not.toContain(PASSWORD)
  })

  it('answers "compromised" when the rest of the digest is in the range', async () => {
    fetchMock.mockResolvedValueOnce(range(`${OTHER}:3`, `${SUFFIX}:1337`, `${PADDING}:0`))
    expect(await checkPwnedPassword(PASSWORD)).toBe('compromised')
  })

  it('compares without regard to case', async () => {
    fetchMock.mockResolvedValueOnce(range(`${SUFFIX.toLowerCase()}:2`))
    expect(await checkPwnedPassword(PASSWORD)).toBe('compromised')
  })

  it('answers "safe" when the digest is not in the range', async () => {
    fetchMock.mockResolvedValueOnce(range(`${OTHER}:3`, `${PADDING}:0`))
    expect(await checkPwnedPassword(PASSWORD)).toBe('safe')
  })

  it('ignores padding lines, whose count is 0', async () => {
    fetchMock.mockResolvedValueOnce(range(`${OTHER}:3`, `${SUFFIX}:0`))
    expect(await checkPwnedPassword(PASSWORD)).toBe('safe')
  })

  it('hashes the password as UTF-8', async () => {
    // SHA-1 of "password", a value published in the documentation of the service
    fetchMock.mockResolvedValueOnce(range('1E4C9B93F3F0682250B6CF8331B7EE68FD8:9'))
    expect(await checkPwnedPassword('password')).toBe('compromised')
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.pwnedpasswords.com/range/5BAA6')

    const accented = createHash('sha1').update(Buffer.from('motdepassé', 'utf8')).digest('hex').toUpperCase()
    fetchMock.mockResolvedValueOnce(range(`${accented.slice(5)}:1`))
    expect(await checkPwnedPassword('motdepassé')).toBe('compromised')
  })

  it('answers "unknown" on a network error', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError(`fetch failed for /range/${PREFIX}`))
    expect(await checkPwnedPassword(PASSWORD)).toBe('unknown')
  })

  it.each([429, 500, 503, 404, 204])('answers "unknown" on status %i', async (status) => {
    fetchMock.mockResolvedValueOnce(new Response(status === 204 ? null : `${SUFFIX}:5`, { status }))
    expect(await checkPwnedPassword(PASSWORD)).toBe('unknown')
  })

  it.each([
    ['an empty body', ''],
    ['an HTML page', '<html><body>Service unavailable</body></html>'],
    ['JSON', '{"error":"nope"}'],
    ['a line that is not in the documented format', `${SUFFIX}:12\r\nnot a line`],
    ['a count that is not a number', `${SUFFIX}:many`],
  ])('answers "unknown" on %s', async (_label, body) => {
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 200 }))
    expect(await checkPwnedPassword(PASSWORD)).toBe('unknown')
  })

  it('answers "unknown" when reading the body fails', async () => {
    fetchMock.mockResolvedValueOnce({ status: 200, text: () => Promise.reject(new Error('socket closed')) })
    expect(await checkPwnedPassword(PASSWORD)).toBe('unknown')
  })

  it('gives up after 3 seconds and cancels the request', async () => {
    vi.useFakeTimers()
    // Never answers, and ignores the cancellation signal
    fetchMock.mockReturnValueOnce(new Promise(() => {}))

    let answer: string | null = null
    const pending = checkPwnedPassword(PASSWORD).then((status) => { answer = status })

    await vi.advanceTimersByTimeAsync(PWNED_PASSWORD_TIMEOUT_MS - 1)
    expect(answer).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    await pending

    expect(PWNED_PASSWORD_TIMEOUT_MS).toBe(3000)
    expect(answer).toBe('unknown')
    expect((fetchMock.mock.calls[0][1].signal as AbortSignal).aborted).toBe(true)
  })

  it('gives up when the body stalls after the headers', async () => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValueOnce({ status: 200, text: () => new Promise(() => {}) })

    const pending = checkPwnedPassword(PASSWORD)
    await vi.advanceTimersByTimeAsync(PWNED_PASSWORD_TIMEOUT_MS)

    expect(await pending).toBe('unknown')
  })

  it('leaves no timer behind once answered', async () => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValueOnce(range(`${OTHER}:3`))

    await checkPwnedPassword(PASSWORD)

    expect(vi.getTimerCount()).toBe(0)
  })

  it('makes no request when switched off (PWNED_PASSWORD_CHECK=off)', async () => {
    process.env.PWNED_PASSWORD_CHECK = 'off'
    expect(await checkPwnedPassword(PASSWORD)).toBe('unknown')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('writes nothing in the logs, whatever happens', async () => {
    fetchMock.mockResolvedValueOnce(range(`${SUFFIX}:7`))
    await checkPwnedPassword(PASSWORD)
    fetchMock.mockResolvedValueOnce(range(`${OTHER}:7`))
    await checkPwnedPassword(PASSWORD)
    fetchMock.mockRejectedValueOnce(new Error(`boom ${PASSWORD} ${DIGEST} /range/${PREFIX}`))
    await checkPwnedPassword(PASSWORD)
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 200 }))
    await checkPwnedPassword(PASSWORD)
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }))
    await checkPwnedPassword(PASSWORD)

    for (const spy of logs) expect(spy).not.toHaveBeenCalled()
  })
})
