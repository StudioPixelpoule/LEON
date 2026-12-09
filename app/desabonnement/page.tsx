import type { Metadata } from 'next'
import UnsubscribeForm from './UnsubscribeForm'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Désabonnement',
  // A page reached from an email only
  robots: { index: false, follow: false },
}

interface PageProps {
  searchParams: { jeton?: string | string[] }
}

/**
 * Public page of the unsubscribe link of LEON's emails. Nothing is checked
 * or changed on load: the token is only handed to the form, which posts it
 * when the person presses « Me désabonner ». A mail scanner that opens the
 * link unsubscribes nobody, and the page never shows the account.
 */
export default function UnsubscribePage({ searchParams }: PageProps) {
  const jeton = Array.isArray(searchParams.jeton) ? searchParams.jeton[0] : searchParams.jeton
  return <UnsubscribeForm token={jeton ?? ''} />
}
