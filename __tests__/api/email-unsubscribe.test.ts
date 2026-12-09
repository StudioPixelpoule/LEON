/**
 * Public unsubscribe and resubscribe routes. The preferences are simulated:
 * the table does not need to exist.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const TOKEN = 'e'.repeat(64)

const state = vi.hoisted(() => ({
  outcome: 'done' as 'done' | 'unknown' | 'unavailable',
  received: [] as Array<{ action: string; token: unknown }>,
}))

vi.mock('@/lib/email/preferences', () => ({
  unsubscribeWithToken: async (token: unknown) => {
    state.received.push({ action: 'unsubscribe', token })
    return state.outcome
  },
  resubscribeWithToken: async (token: unknown) => {
    state.received.push({ action: 'resubscribe', token })
    return state.outcome
  },
}))

import * as unsubscribeRoute from '@/app/api/email/unsubscribe/route'
import * as resubscribeRoute from '@/app/api/email/resubscribe/route'
import { resetRateLimits } from '@/lib/rate-limit'

beforeEach(() => {
  state.outcome = 'done'
  state.received = []
  resetRateLimits()
})

function oneClick(query: string) {
  // What a mail client sends for List-Unsubscribe-Post (RFC 8058)
  return new NextRequest(`http://localhost:3000/api/email/unsubscribe${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.7' },
    body: 'List-Unsubscribe=One-Click',
  })
}

function fromPage(path: string, body: unknown) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.8' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/email/unsubscribe', () => {
  it('unsubscribes in one click with the token of the address', async () => {
    const response = await unsubscribeRoute.POST(oneClick(`?jeton=${TOKEN}`))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'done' })
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(state.received).toEqual([{ action: 'unsubscribe', token: TOKEN }])
  })

  it('unsubscribes with the token sent by the page', async () => {
    const response = await unsubscribeRoute.POST(fromPage('/api/email/unsubscribe', { jeton: TOKEN }))

    expect(response.status).toBe(200)
    expect(state.received).toEqual([{ action: 'unsubscribe', token: TOKEN }])
  })

  it('answers with a neutral message for an unknown token, saying nothing of the account', async () => {
    state.outcome = 'unknown'
    const response = await unsubscribeRoute.POST(fromPage('/api/email/unsubscribe', { jeton: TOKEN }))
    const body = await response.json()

    expect(response.status).toBe(404)
    expect(body).toEqual({ status: 'unknown', message: 'Ce lien n’est pas valide. Utilisez le lien du dernier courriel reçu.' })
  })

  it('answers 503 while the preferences are unavailable', async () => {
    state.outcome = 'unavailable'
    expect((await unsubscribeRoute.POST(oneClick(`?jeton=${TOKEN}`))).status).toBe(503)
  })

  it('has no GET: opening the address changes nothing', () => {
    expect('GET' in unsubscribeRoute).toBe(false)
    expect('GET' in resubscribeRoute).toBe(false)
  })

  it('limits the attempts of one connection', async () => {
    state.outcome = 'unknown'
    for (let i = 0; i < 30; i++) await unsubscribeRoute.POST(oneClick(`?jeton=${TOKEN}`))
    const response = await unsubscribeRoute.POST(oneClick(`?jeton=${TOKEN}`))

    expect(response.status).toBe(429)
    expect(state.received).toHaveLength(30)
  })
})

describe('POST /api/email/resubscribe', () => {
  it('turns the digest on again with the token', async () => {
    const response = await resubscribeRoute.POST(fromPage('/api/email/resubscribe', { jeton: TOKEN }))

    expect(response.status).toBe(200)
    expect(state.received).toEqual([{ action: 'resubscribe', token: TOKEN }])
  })
})
