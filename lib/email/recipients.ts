/**
 * Who receives the Friday digest (COURRIELS-2b): every account whose address
 * is confirmed (or who signed in once), not an invitation still waiting, not
 * banned, not a test account (`e2e-…`, kept out of every figure of the
 * admin). The digest preference itself (unsubscribed or not) is read per
 * person at sending time (lib/email/preferences.ts).
 *
 * Read with the service-role key, on the server only. Addresses stay in
 * memory for the sending and are never logged.
 */

import { createSupabaseAdmin } from '@/lib/supabase'
import { isTestAccount } from '@/lib/admin-overview'
import { isActivatedAccount } from '@/lib/admin-people'
import { isSingleAddress } from './config'
import { isMissingTable } from './preferences'

export interface Recipient {
  userId: string
  email: string
}

/** What the digest reads of an account of Supabase Auth. */
export interface AuthAccount {
  id: string
  email?: string | null
  email_confirmed_at?: string | null
  last_sign_in_at?: string | null
  invited_at?: string | null
  banned_until?: string | null
}

const PER_PAGE = 100
const MAX_PAGES = 100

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
    const recipients: Recipient[] = []
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: PER_PAGE })
      if (error) {
        console.error(`[EMAIL] digest recipients unreadable: ${error.name ?? 'unknown'}`)
        return null
      }
      const users = (data?.users ?? []) as AuthAccount[]
      for (const user of users) {
        if (isDigestRecipient(user, now)) recipients.push({ userId: user.id, email: (user.email ?? '').trim() })
      }
      if (users.length < PER_PAGE) return recipients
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
