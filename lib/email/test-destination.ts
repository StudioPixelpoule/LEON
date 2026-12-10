/**
 * Where the admin test email may go (pure module, shared by the admin page
 * and its route): the signed-in administrator's own address, or one address
 * of mail-tester.com, the deliverability checker. Nothing else.
 */

/** test-<lowercase letters and digits>@srv1.mail-tester.com, nothing else. */
export const MAIL_TESTER_PATTERN = /^test-[a-z0-9]{4,40}@srv1\.mail-tester\.com$/

export type TestDestination = { kind: 'self' } | { kind: 'mail-tester'; address: string }

export function normalizeMailTesterAddress(address: string): string {
  return address.trim().toLowerCase()
}

export function isMailTesterAddress(address: string): boolean {
  return MAIL_TESTER_PATTERN.test(normalizeMailTesterAddress(address))
}

/** Read the destination asked by the admin page. null when it is anything else. */
export function parseTestDestination(body: unknown): TestDestination | null {
  if (!body || typeof body !== 'object') return null
  const { destination, address } = body as { destination?: unknown; address?: unknown }

  if (destination === 'self') return { kind: 'self' }
  if (destination === 'mail-tester' && typeof address === 'string' && isMailTesterAddress(address)) {
    return { kind: 'mail-tester', address: normalizeMailTesterAddress(address) }
  }
  return null
}

/**
 * Test emails of an administrator, whatever their kind (layout or digest):
 * 5 per hour at most, counted together.
 */
export const MAX_TEST_EMAILS = 5
export const TEST_EMAIL_WINDOW_MS = 60 * 60 * 1000

export function testEmailLimitKey(adminId: string): string {
  return `email-test:${adminId}`
}
