/**
 * POST /api/auth/forgot-password
 *
 * Public route. Asks Supabase to send the "reset your password" email.
 * The answer is the same whether an account exists or not.
 *
 * The request is made by a plain server-side client (implicit flow), not by
 * the browser client: with PKCE the link would only work in the browser that
 * asked for it, and people often open the email on another device.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { allowAttempt, getClientAddress } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const MAX_REQUESTS = 5
const WINDOW_MS = 15 * 60 * 1000
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const EMAIL_MAX_LENGTH = 254

const SENT_MESSAGE = 'Si un compte existe pour cette adresse, un courriel vient de partir.'

export async function POST(request: NextRequest) {
  if (!allowAttempt(`forgot-password:${getClientAddress(request)}`, MAX_REQUESTS, WINDOW_MS)) {
    return NextResponse.json(
      { error: 'Trop de demandes. Réessayez dans quelques minutes.' },
      { status: 429 }
    )
  }

  let email: unknown
  try {
    const body: unknown = await request.json()
    email = (body as { email?: unknown } | null)?.email
  } catch {
    return NextResponse.json({ error: 'Demande invalide.' }, { status: 400 })
  }

  const address = typeof email === 'string' ? email.trim().toLowerCase() : ''
  if (!address || address.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(address)) {
    return NextResponse.json({ error: 'Adresse courriel invalide.' }, { status: 400 })
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !supabaseAnonKey) {
    console.error('[AUTH] forgot-password: Supabase is not configured')
    return NextResponse.json({ error: 'Service indisponible. Réessayez plus tard.' }, { status: 503 })
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { flowType: 'implicit', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
    // No redirectTo: the email template builds its link from the Site URL
    const { error } = await supabase.auth.resetPasswordForEmail(address)
    if (error) {
      // Never log the address. The answer stays the same: an error here must
      // not tell whether the account exists.
      console.error('[AUTH] forgot-password: send refused:', error.code ?? error.status ?? 'unknown')
    }
  } catch (error) {
    console.error('[AUTH] forgot-password: send failed:', error instanceof Error ? error.name : 'unknown')
  }

  return NextResponse.json({ success: true, message: SENT_MESSAGE })
}
