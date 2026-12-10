import { describe, it, expect } from 'vitest'
import { scrubPwnedRangeFromText, scrubSentryPayload, scrubTokenFromText } from '@/lib/sentry-scrub'

const TOKEN = 'pkce_3f9a1c0de4b7a2c5d8e1f6a9b0c3d2e1f4a7b8c9'
const PAGE = `https://leon.direct/choisir-mot-de-passe?token_hash=${TOKEN}&type=invite`

describe('scrubTokenFromText', () => {
  it('removes the token and keeps the rest of the address', () => {
    expect(scrubTokenFromText(PAGE)).toBe(
      'https://leon.direct/choisir-mot-de-passe?token_hash=[Filtered]&type=invite'
    )
  })

  it('handles a token at the end, a bare query string and an encoded address', () => {
    expect(scrubTokenFromText(`/choisir-mot-de-passe?type=recovery&token_hash=${TOKEN}`)).toBe(
      '/choisir-mot-de-passe?type=recovery&token_hash=[Filtered]'
    )
    expect(scrubTokenFromText(`token_hash=${TOKEN}&type=invite`)).toBe('token_hash=[Filtered]&type=invite')
    expect(scrubTokenFromText(`?next=%2Fchoisir-mot-de-passe%3Ftoken_hash%3D${TOKEN}%26type%3Dinvite`)).not.toContain(TOKEN.slice(0, 20))
    expect(scrubTokenFromText(`{"tokenHash=${TOKEN}"}`)).not.toContain(TOKEN)
  })

  it('removes the unsubscribe token of LEON\'s emails (jeton)', () => {
    const jeton = 'a'.repeat(64)
    expect(scrubTokenFromText(`https://leon.direct/desabonnement?jeton=${jeton}`)).toBe(
      'https://leon.direct/desabonnement?jeton=[Filtered]'
    )
    expect(scrubTokenFromText(`/api/email/unsubscribe?jeton=${jeton}`)).toBe('/api/email/unsubscribe?jeton=[Filtered]')
    expect(scrubTokenFromText(`?next=%2Fdesabonnement%3Fjeton%3D${jeton}`)).not.toContain(jeton)
    expect(scrubSentryPayload({ body: { jeton }, row: { unsubscribe_token: jeton } })).toEqual({
      body: { jeton: '[Filtered]' },
      row: { unsubscribe_token: '[Filtered]' },
    })
  })

  it('leaves other text untouched', () => {
    expect(scrubTokenFromText('https://leon.direct/films?page=2')).toBe('https://leon.direct/films?page=2')
    expect(scrubTokenFromText('')).toBe('')
  })
})

describe('scrubSentryPayload', () => {
  it('scrubs an error event wherever the address appears', () => {
    const event = scrubSentryPayload({
      message: `Failed to load ${PAGE}`,
      transaction: '/choisir-mot-de-passe',
      request: {
        url: PAGE,
        query_string: `token_hash=${TOKEN}&type=invite`,
        headers: { Referer: PAGE, 'User-Agent': 'test' },
      },
      breadcrumbs: [
        { category: 'navigation', data: { from: '/login', to: `/choisir-mot-de-passe?token_hash=${TOKEN}&type=invite` } },
        { category: 'fetch', data: { url: '/api/auth/set-password', method: 'POST' } },
      ],
      exception: { values: [{ type: 'Error', value: `boom at ${PAGE}` }] },
      extra: { body: { tokenHash: TOKEN, type: 'invite' }, params: { token_hash: TOKEN } },
    })

    expect(JSON.stringify(event)).not.toContain(TOKEN)
    expect(event.request.url).toBe('https://leon.direct/choisir-mot-de-passe?token_hash=[Filtered]&type=invite')
    expect(event.request.headers['User-Agent']).toBe('test')
    expect(event.extra.body).toEqual({ tokenHash: '[Filtered]', type: 'invite' })
    expect(event.breadcrumbs[1].data.url).toBe('/api/auth/set-password')
  })

  it('scrubs a transaction event, its trace data and its spans', () => {
    const event = scrubSentryPayload({
      type: 'transaction',
      transaction: `GET /choisir-mot-de-passe?token_hash=${TOKEN}`,
      contexts: { trace: { data: { 'http.query': `?token_hash=${TOKEN}&type=recovery`, 'url.full': PAGE } } },
      spans: [
        { description: `GET ${PAGE}`, data: { 'http.url': PAGE, 'http.target': `/choisir-mot-de-passe?token_hash=${TOKEN}` } },
      ],
      request: { url: PAGE },
    })

    expect(JSON.stringify(event)).not.toContain(TOKEN)
    expect(event.transaction).toBe('GET /choisir-mot-de-passe?token_hash=[Filtered]')
  })

  it('scrubs a breadcrumb', () => {
    const breadcrumb = scrubSentryPayload({ category: 'navigation', data: { to: PAGE } })
    expect(breadcrumb.data.to).not.toContain(TOKEN)
  })

  it('survives cycles, null and non-plain objects', () => {
    const date = new Date(0)
    const event: Record<string, unknown> = { url: PAGE, when: date, nothing: null, count: 3 }
    event.self = event

    const scrubbed = scrubSentryPayload(event)
    expect(scrubbed.url).not.toContain(TOKEN)
    expect(scrubbed.when).toBe(date)
    expect(scrubSentryPayload(null)).toBeNull()
  })
})

describe('Have I Been Pwned range lookups', () => {
  const PREFIX = '5BAA6'
  const LOOKUP = `https://api.pwnedpasswords.com/range/${PREFIX}`

  it('removes the digest prefix from the address and from the bare path', () => {
    expect(scrubPwnedRangeFromText(LOOKUP)).toBe('https://api.pwnedpasswords.com/range/[Filtered]')
    expect(scrubPwnedRangeFromText(`GET ${LOOKUP.toLowerCase()}`)).toBe('GET https://api.pwnedpasswords.com/range/[Filtered]')
    expect(scrubPwnedRangeFromText(`/range/${PREFIX}`)).toBe('/range/[Filtered]')
    expect(scrubPwnedRangeFromText(`https%3A%2F%2Fapi.pwnedpasswords.com%2Frange%2F${PREFIX}`)).not.toContain(PREFIX)
  })

  it('leaves other text untouched', () => {
    expect(scrubPwnedRangeFromText('https://leon.direct/films?page=2')).toBe('https://leon.direct/films?page=2')
    expect(scrubPwnedRangeFromText('bytes range/12345 of the file')).toBe('bytes range/12345 of the file')
    expect(scrubPwnedRangeFromText('/api/range/abcde')).toBe('/api/range/abcde')
    expect(scrubPwnedRangeFromText('')).toBe('')
  })

  it('scrubs the outgoing request recorded as a breadcrumb, a span and an error', () => {
    const breadcrumb = scrubSentryPayload({ category: 'http', data: { url: LOOKUP, 'http.method': 'GET', status_code: 200 } })
    const transaction = scrubSentryPayload({
      type: 'transaction',
      transaction: 'POST /api/auth/set-password',
      spans: [
        {
          description: `GET ${LOOKUP}`,
          data: { 'url.full': LOOKUP, 'url.path': `/range/${PREFIX}`, 'server.address': 'api.pwnedpasswords.com' },
        },
      ],
    })
    const error = scrubSentryPayload({ exception: { values: [{ type: 'TypeError', value: `fetch failed: ${LOOKUP}` }] } })

    expect(JSON.stringify([breadcrumb, transaction, error])).not.toContain(PREFIX)
    expect(breadcrumb.data.url).toBe('https://api.pwnedpasswords.com/range/[Filtered]')
    expect(transaction.spans[0].data['server.address']).toBe('api.pwnedpasswords.com')
    expect(transaction.transaction).toBe('POST /api/auth/set-password')
  })
})
