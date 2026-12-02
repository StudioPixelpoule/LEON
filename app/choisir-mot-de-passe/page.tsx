import ChoosePasswordForm from './ChoosePasswordForm'

export const dynamic = 'force-dynamic'

interface PageProps {
  searchParams: { token_hash?: string | string[]; type?: string | string[] }
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? ''
}

/**
 * Landing page of the "reset password" and "invitation" email links.
 * The one-time token is only handed to the form: nothing is verified here,
 * so a mail scanner that loads this page does not consume the link.
 */
export default function ChoosePasswordPage({ searchParams }: PageProps) {
  return (
    <ChoosePasswordForm
      tokenHash={first(searchParams.token_hash)}
      type={first(searchParams.type)}
    />
  )
}
