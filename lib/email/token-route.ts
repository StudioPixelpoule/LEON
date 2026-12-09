/**
 * Shared handling of the public unsubscribe and resubscribe routes.
 *
 * - POST only: opening a link (GET) changes nothing, so mail scanners that
 *   visit links cannot unsubscribe anyone.
 * - The token is the only credential. It comes from the address (?jeton=,
 *   the one-click List-Unsubscribe POST of RFC 8058, whose body is just
 *   "List-Unsubscribe=One-Click") or from a JSON body { jeton } (the page).
 * - The answer says nothing about the account: done, unknown or unavailable.
 * - Limited per connection, in memory like the other public routes.
 */

import { NextResponse, type NextRequest } from 'next/server'
import { allowAttempt, getClientAddress } from '@/lib/rate-limit'
import { resubscribeWithToken, unsubscribeWithToken } from './preferences'

const MAX_ATTEMPTS = 30
const WINDOW_MS = 15 * 60 * 1000

export const UNKNOWN_LINK_MESSAGE = 'Ce lien n’est pas valide. Utilisez le lien du dernier courriel reçu.'
export const UNAVAILABLE_MESSAGE = 'Le service est indisponible pour le moment. Réessayez plus tard.'

type Action = 'unsubscribe' | 'resubscribe'

async function readToken(request: NextRequest): Promise<unknown> {
  const fromAddress = request.nextUrl.searchParams.get('jeton')
  if (fromAddress) return fromAddress

  if (request.headers.get('content-type')?.includes('application/json')) {
    try {
      const body: unknown = await request.json()
      return (body as { jeton?: unknown } | null)?.jeton
    } catch {
      return undefined
    }
  }
  return undefined
}

export async function handleTokenRequest(request: NextRequest, action: Action): Promise<NextResponse> {
  const headers = { 'Cache-Control': 'no-store' }

  if (!allowAttempt(`email-${action}:${getClientAddress(request)}`, MAX_ATTEMPTS, WINDOW_MS)) {
    return NextResponse.json(
      { status: 'rate_limited', message: 'Trop de demandes. Réessayez dans quelques minutes.' },
      { status: 429, headers }
    )
  }

  const token = await readToken(request)
  const outcome = action === 'unsubscribe' ? await unsubscribeWithToken(token) : await resubscribeWithToken(token)

  if (outcome === 'done') {
    return NextResponse.json({ status: 'done' }, { headers })
  }
  if (outcome === 'unknown') {
    return NextResponse.json({ status: 'unknown', message: UNKNOWN_LINK_MESSAGE }, { status: 404, headers })
  }
  return NextResponse.json({ status: 'unavailable', message: UNAVAILABLE_MESSAGE }, { status: 503, headers })
}
