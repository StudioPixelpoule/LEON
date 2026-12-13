/**
 * Email preferences of each account (table public.email_preferences,
 * migration supabase/migrations/20261209_email_preferences.sql).
 *
 * - A person without a row is subscribed to the Friday digest.
 * - The row, and its unsubscribe token drawn by the database, is created the
 *   first time it is needed (ensureEmailPreferences).
 * - Read and written with the service-role key, on the server only.
 * - While the table does not exist (migration not applied yet), every function
 *   answers { status: 'unavailable' } instead of failing.
 * - Logs carry the account id, never an address or a token.
 */

import { createSupabaseAdmin } from '@/lib/supabase'
import { isUnsubscribeToken } from './links'

const TABLE = 'email_preferences'

export interface DigestPreference {
  subscribed: boolean
  /** null while the person has no row yet */
  token: string | null
}

export type PreferenceAnswer<T> = { status: 'ok'; value: T } | { status: 'unavailable' }

/** Outcome of an unsubscribe or resubscribe link. */
export type TokenAnswer = 'done' | 'unknown' | 'unavailable'

interface DatabaseError {
  code?: string
  message?: string
}

interface PreferenceRow {
  user_id: string
  weekly_digest: boolean
  unsubscribe_token: string
}

let warnedMissingTable = false

/** The table is not there yet: Postgres 42P01, or PostgREST's schema cache answers. */
export function isMissingTable(error: DatabaseError | null | undefined): boolean {
  if (!error) return false
  return error.code === '42P01' || error.code === 'PGRST205' || /could not find the table/i.test(error.message ?? '')
}

function reportFailure(action: string, error: DatabaseError | null | undefined): void {
  if (isMissingTable(error)) {
    if (!warnedMissingTable) {
      warnedMissingTable = true
      console.warn('[EMAIL] table email_preferences is missing: migration 20261209_email_preferences not applied yet')
    }
    return
  }
  console.error(`[DB] email preferences: ${action} failed: ${error?.code ?? 'unknown'}`)
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown'
}

/** The Friday digest preference of an account. No row: subscribed, no token yet. */
export async function getDigestPreference(userId: string): Promise<PreferenceAnswer<DigestPreference>> {
  try {
    const { data, error } = await createSupabaseAdmin()
      .from(TABLE)
      .select('weekly_digest, unsubscribe_token')
      .eq('user_id', userId)
      .maybeSingle()

    if (error) {
      reportFailure('read', error)
      return { status: 'unavailable' }
    }
    const row = data as Pick<PreferenceRow, 'weekly_digest' | 'unsubscribe_token'> | null
    return {
      status: 'ok',
      value: row ? { subscribed: row.weekly_digest, token: row.unsubscribe_token } : { subscribed: true, token: null },
    }
  } catch (error) {
    console.error(`[DB] email preferences: read failed: ${errorName(error)}`)
    return { status: 'unavailable' }
  }
}

/**
 * The preference of an account, creating its row (subscribed, with a fresh
 * token) when it has none. An existing row is never changed.
 */
export async function ensureEmailPreferences(userId: string): Promise<PreferenceAnswer<{ subscribed: boolean; token: string }>> {
  try {
    const supabase = createSupabaseAdmin()
    // insert ... on conflict do nothing: a row someone already has keeps its choice and token
    const { error: insertError } = await supabase
      .from(TABLE)
      .upsert({ user_id: userId }, { onConflict: 'user_id', ignoreDuplicates: true })
    if (insertError) {
      reportFailure('create', insertError)
      return { status: 'unavailable' }
    }

    const { data, error } = await supabase
      .from(TABLE)
      .select('weekly_digest, unsubscribe_token')
      .eq('user_id', userId)
      .single()
    if (error || !data) {
      reportFailure('read', error)
      return { status: 'unavailable' }
    }

    const row = data as Pick<PreferenceRow, 'weekly_digest' | 'unsubscribe_token'>
    return { status: 'ok', value: { subscribed: row.weekly_digest, token: row.unsubscribe_token } }
  } catch (error) {
    console.error(`[DB] email preferences: create failed: ${errorName(error)}`)
    return { status: 'unavailable' }
  }
}

/** Set the Friday digest on or off for the account that owns this token. */
async function setDigestByToken(token: unknown, subscribed: boolean): Promise<TokenAnswer> {
  // A malformed token never reaches the database
  if (!isUnsubscribeToken(token)) return 'unknown'

  try {
    const { data, error } = await createSupabaseAdmin()
      .from(TABLE)
      .update({ weekly_digest: subscribed })
      .eq('unsubscribe_token', token)
      .select('user_id')

    if (error) {
      reportFailure(subscribed ? 'resubscribe' : 'unsubscribe', error)
      return 'unavailable'
    }
    const rows = (data ?? []) as Array<Pick<PreferenceRow, 'user_id'>>
    if (rows.length === 0) return 'unknown'

    console.log(`[EMAIL] ${subscribed ? 'resubscribed' : 'unsubscribed'} from the Friday digest: account=${rows[0].user_id}`)
    return 'done'
  } catch (error) {
    console.error(`[DB] email preferences: token update failed: ${errorName(error)}`)
    return 'unavailable'
  }
}

/**
 * Set the Friday digest on or off for a signed-in account, from the
 * "Paramètres" page: the same change as the unsubscribe link. The row is
 * created when the account has none (its token is drawn by the database);
 * an existing row keeps its token, only weekly_digest changes.
 */
export async function setDigestForAccount(userId: string, subscribed: boolean): Promise<PreferenceAnswer<boolean>> {
  try {
    // insert ... on conflict (user_id) do update set weekly_digest: the token is not in the payload
    const { data, error } = await createSupabaseAdmin()
      .from(TABLE)
      .upsert({ user_id: userId, weekly_digest: subscribed }, { onConflict: 'user_id' })
      .select('weekly_digest')
      .single()

    if (error || !data) {
      reportFailure('settings update', error)
      return { status: 'unavailable' }
    }

    const value = (data as Pick<PreferenceRow, 'weekly_digest'>).weekly_digest
    console.log(`[EMAIL] ${value ? 'resubscribed' : 'unsubscribed'} from the Friday digest (settings): account=${userId}`)
    return { status: 'ok', value }
  } catch (error) {
    console.error(`[DB] email preferences: settings update failed: ${errorName(error)}`)
    return { status: 'unavailable' }
  }
}

export function unsubscribeWithToken(token: unknown): Promise<TokenAnswer> {
  return setDigestByToken(token, false)
}

export function resubscribeWithToken(token: unknown): Promise<TokenAnswer> {
  return setDigestByToken(token, true)
}

/** Test helper. */
export function resetPreferencesWarnings(): void {
  warnedMissingTable = false
}
