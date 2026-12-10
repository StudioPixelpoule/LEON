/**
 * Who receives the Friday digest (COURRIELS-2b): every account whose address
 * is confirmed (or who signed in once), not an invitation still waiting, not
 * banned, not a test account (`e2e-…`, kept out of every figure of the
 * admin). The digest preference itself (unsubscribed or not) is read per
 * person at sending time (lib/email/preferences.ts).
 *
 * Read with the service-role key, on the server only. Addresses stay in
 * memory for the sending and are never logged.
 *
 * Since COURRIELS-2c each recipient carries the name of their profile
 * (profiles.display_name, else the display_name of the account), from which
 * the email may greet them by their first name (lib/email/greeting.ts).
 * Names are never logged either.
 */

import { createSupabaseAdmin } from '@/lib/supabase'
import { isTestAccount } from '@/lib/admin-overview'
import { isActivatedAccount } from '@/lib/admin-people'
import { isSingleAddress } from './config'
import { isMissingTable } from './preferences'

export interface Recipient {
  userId: string
  email: string
  /** The profile's display name, as typed; null when there is none (COURRIELS-2c) */
  displayName: string | null
}

/** What the digest reads of an account of Supabase Auth. */
export interface AuthAccount {
  id: string
  email?: string | null
  email_confirmed_at?: string | null
  last_sign_in_at?: string | null
  invited_at?: string | null
  banned_until?: string | null
  user_metadata?: Record<string, unknown> | null
}

const PER_PAGE = 100
const MAX_PAGES = 100
/** Profiles are read by groups of ids, to keep each request short. */
const PROFILE_BATCH = 100

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** The name an account gave itself at sign-up, when there is one. */
export function metadataDisplayName(account: Pick<AuthAccount, 'user_metadata'>): string | null {
  return textOrNull(account.user_metadata?.display_name)
}

/**
 * The display names of these profiles (profiles.display_name), by account.
 * An empty map when they cannot be read: the email then greets with the
 * account's own name, or with a plain « Salut, ». Never fails the sending.
 */
export async function loadProfileNames(userIds: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  try {
    const supabase = createSupabaseAdmin()
    for (let start = 0; start < userIds.length; start += PROFILE_BATCH) {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, display_name')
        .in('id', userIds.slice(start, start + PROFILE_BATCH))
      if (error) {
        console.warn(`[DB] digest: profiles unreadable, greeting without names: ${error.code ?? 'unknown'}`)
        return new Map()
      }
      for (const row of (data ?? []) as Array<{ id: string; display_name: string | null }>) {
        const name = textOrNull(row.display_name)
        if (name) names.set(row.id, name)
      }
    }
  } catch (error) {
    console.warn(`[DB] digest: profiles unreadable, greeting without names: ${error instanceof Error ? error.name : 'unknown'}`)
    return new Map()
  }
  return names
}

/**
 * The display name of one account (the administrator's, for the preview of
 * the Courriel screen): its profile's, else its own; null when unknown.
 */
export async function loadDisplayName(userId: string): Promise<string | null> {
  const fromProfile = (await loadProfileNames([userId])).get(userId)
  if (fromProfile) return fromProfile
  try {
    const { data, error } = await createSupabaseAdmin().auth.admin.getUserById(userId)
    if (error || !data?.user) return null
    return metadataDisplayName(data.user as AuthAccount)
  } catch {
    return null
  }
}

/** True when this account receives the digest (preference aside). */
export function isDigestRecipient(account: AuthAccount, now: Date): boolean {
  const email = (account.email ?? '').trim()
  if (!email || !isSingleAddress(email) || isTestAccount(email)) return false
  // Same rule as the Personnes screen: an invitation still waiting is not activated
  if (!isActivatedAccount(account)) return false
  if (account.banned_until) {
    const until = new Date(account.banned_until)
    if (!Number.isNaN(until.getTime()) && until.getTime() > now.getTime()) return false
  }
  return true
}

/** Every account that receives the digest, or null when Supabase Auth cannot be read. */
export async function loadDigestRecipients(now: Date = new Date()): Promise<Recipient[] | null> {
  try {
    const supabase = createSupabaseAdmin()
    const accounts: AuthAccount[] = []
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: PER_PAGE })
      if (error) {
        console.error(`[EMAIL] digest recipients unreadable: ${error.name ?? 'unknown'}`)
        return null
      }
      const users = (data?.users ?? []) as AuthAccount[]
      accounts.push(...users.filter((user) => isDigestRecipient(user, now)))
      if (users.length < PER_PAGE) {
        const names = await loadProfileNames(accounts.map((account) => account.id))
        return accounts.map((account) => ({
          userId: account.id,
          email: (account.email ?? '').trim(),
          displayName: names.get(account.id) ?? metadataDisplayName(account),
        }))
      }
    }
    console.error('[EMAIL] digest recipients: too many accounts, read stopped')
    return null
  } catch (error) {
    console.error(`[EMAIL] digest recipients unreadable: ${error instanceof Error ? error.name : 'unknown'}`)
    return null
  }
}

/**
 * Accounts that unsubscribed from the digest, to count the people an edition
 * will reach. An empty set while the preferences table does not exist
 * (everyone is subscribed then); null when it cannot be read.
 */
export async function loadUnsubscribedAccounts(): Promise<Set<string> | null> {
  try {
    const { data, error } = await createSupabaseAdmin()
      .from('email_preferences')
      .select('user_id')
      .eq('weekly_digest', false)
    if (error) {
      if (isMissingTable(error)) return new Set()
      console.error(`[DB] digest: preferences unreadable: ${error.code ?? 'unknown'}`)
      return null
    }
    return new Set(((data ?? []) as Array<{ user_id: string }>).map((row) => row.user_id))
  } catch (error) {
    console.error(`[DB] digest: preferences unreadable: ${error instanceof Error ? error.name : 'unknown'}`)
    return null
  }
}
