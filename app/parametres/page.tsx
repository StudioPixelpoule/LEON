import type { Metadata } from 'next'
import AccountSettings from './AccountSettings'

export const metadata: Metadata = {
  title: 'Paramètres',
  robots: { index: false, follow: false },
}

/**
 * The account settings page, opened by « Paramètres » in the account menu of
 * the header (decision of 2026-12-11). Members only: middleware.ts sends a
 * visitor without a session to the login page, and every route it calls
 * takes the account from the session.
 */
export default function SettingsPage() {
  return <AccountSettings />
}
