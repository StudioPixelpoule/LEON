/**
 * Where LEON's notices go (ALERTES-1): the address or addresses of
 * ADMIN_EMAILS, read on every call (a change needs a restart, never a
 * rebuild), each a single valid address. Never logged.
 */

import { isSingleAddress } from '@/lib/email/config'

type Environment = Readonly<Record<string, string | undefined>>

export function adminAddresses(env: Environment = process.env): string[] {
  const addresses = (env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((address) => address.trim().toLowerCase())
    .filter((address) => address !== '' && isSingleAddress(address))
  return Array.from(new Set(addresses))
}
