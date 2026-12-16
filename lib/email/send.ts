/**
 * Sends one email through Resend's HTTP API (POST /emails), with fetch.
 *
 * - One recipient per call, never a list, never cc or bcc.
 * - Without RESEND_API_KEY nothing leaves: a warning is logged once and the
 *   caller gets { status: 'not_configured' }. Nothing throws.
 * - A refusal is reported once, without a new attempt. After a quota refusal
 *   (100 a day on the free plan, 3,000 a month) further sends are refused here
 *   until the quota resets, so a loop of sends cannot hammer Resend.
 * - Logs and errors never carry an address or a link token: the account id
 *   stands for the person, and Resend's own error message is not logged
 *   (it can repeat the recipient).
 * - Open and click tracking are set per domain at Resend (off by default),
 *   the API has no per-email switch: nothing here adds a pixel or rewrites links.
 */

import { isSingleAddress, readEmailConfig } from './config'

const RESEND_URL = 'https://api.resend.com/emails'
const REQUEST_TIMEOUT_MS = 10_000
/** Gmail clips a message whose HTML passes about 102 KB: stay under 100 KB. */
export const MAX_HTML_BYTES = 100 * 1024
const MAX_SUBJECT_LENGTH = 200

/** What an email is, for the logs only. */
export type EmailKind = 'test' | 'digest' | 'request-arrived' | 'incident' | 'release'

export interface OutgoingEmail {
  /** Exactly one address */
  to: string
  subject: string
  html: string
  text: string
  kind: EmailKind
  /** Account the email is for, written in the logs instead of the address. null for an outside test address. */
  accountId: string | null
  /** Extra headers, such as List-Unsubscribe */
  headers?: Record<string, string>
  /** Same key, same email: Resend sends it once within 24 hours */
  idempotencyKey?: string
}

export type RefusalReason =
  /** Too many requests per second */
  | 'rate_limited'
  /** Daily or monthly quota of the plan used up */
  | 'quota_exceeded'
  /** Key refused, restricted, or domain not allowed */
  | 'unauthorized'
  /** The email itself was refused (address, fields, size) */
  | 'invalid'
  /** Resend unreachable, too slow or failing */
  | 'unavailable'

export type SendResult =
  | { status: 'sent'; id: string }
  | { status: 'not_configured' }
  | { status: 'refused'; reason: RefusalReason }

interface ResendError {
  name?: unknown
  statusCode?: unknown
}

let warnedNotConfigured = false
let warnedReplyTo = false
/** While set and in the future, Resend is not called: the quota is used up */
let blockedUntil = 0

/** Next midnight UTC, when Resend's daily quota resets. */
function nextUtcMidnight(now: number): number {
  const date = new Date(now)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)
}

/** First day of next month, UTC. */
function nextUtcMonth(now: number): number {
  const date = new Date(now)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)
}

function hasLineBreak(value: string): boolean {
  return /[\r\n]/.test(value)
}

function logRefusal(email: OutgoingEmail, reason: RefusalReason, detail: string): void {
  console.error(
    `[EMAIL] not sent: kind=${email.kind} account=${email.accountId ?? 'external'} reason=${reason} (${detail})`
  )
}

/** Turn a Resend error answer into a reason. Only its name and status are read. */
function reasonFor(status: number, body: ResendError | null, now: number): RefusalReason {
  const name = typeof body?.name === 'string' ? body.name : ''

  if (status === 429) {
    if (name === 'daily_quota_exceeded') {
      blockedUntil = nextUtcMidnight(now)
      return 'quota_exceeded'
    }
    if (name === 'monthly_quota_exceeded') {
      blockedUntil = nextUtcMonth(now)
      return 'quota_exceeded'
    }
    return 'rate_limited'
  }
  if (status === 401 || status === 403) {
    // 403 email_above_quota is a quota too
    if (name === 'email_above_quota') return 'quota_exceeded'
    return 'unauthorized'
  }
  if (status === 400 || status === 404 || status === 409 || status === 422) return 'invalid'
  return 'unavailable'
}

/** Check what LEON itself must never send, before anything goes out. */
function localProblem(email: OutgoingEmail): string | null {
  if (typeof email.to !== 'string' || !isSingleAddress(email.to.trim())) return 'recipient is not a single address'
  if (!email.subject.trim() || email.subject.length > MAX_SUBJECT_LENGTH || hasLineBreak(email.subject)) {
    return 'subject is empty, too long or on several lines'
  }
  if (!email.text.trim()) return 'plain-text version is missing'
  if (Buffer.byteLength(email.html, 'utf8') > MAX_HTML_BYTES) return 'HTML is larger than 100 KB'
  for (const [name, value] of Object.entries(email.headers ?? {})) {
    if (hasLineBreak(name) || hasLineBreak(value)) return 'a header holds a line break'
  }
  return null
}

/**
 * Send one email. Never throws: every outcome is a SendResult.
 */
export async function sendEmail(email: OutgoingEmail, now: number = Date.now()): Promise<SendResult> {
  const config = readEmailConfig()
  if (!config) {
    if (!warnedNotConfigured) {
      warnedNotConfigured = true
      console.warn('[EMAIL] RESEND_API_KEY is not set: LEON sends no email')
    }
    return { status: 'not_configured' }
  }

  if (config.replyToIgnored && !warnedReplyTo) {
    warnedReplyTo = true
    console.warn('[EMAIL] EMAIL_REPLY_TO is not a single address: no Reply-To is added')
  }

  const problem = localProblem(email)
  if (problem) {
    logRefusal(email, 'invalid', problem)
    return { status: 'refused', reason: 'invalid' }
  }

  if (blockedUntil > now) {
    logRefusal(email, 'quota_exceeded', `quota used up until ${new Date(blockedUntil).toISOString()}`)
    return { status: 'refused', reason: 'quota_exceeded' }
  }

  const payload: Record<string, unknown> = {
    from: config.from,
    to: [email.to.trim()],
    subject: email.subject,
    html: email.html,
    text: email.text,
    tags: [{ name: 'kind', value: email.kind }],
  }
  if (config.replyTo) payload.reply_to = config.replyTo
  if (email.headers && Object.keys(email.headers).length > 0) payload.headers = email.headers

  const requestHeaders: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`,
    'Content-Type': 'application/json',
  }
  if (email.idempotencyKey) requestHeaders['Idempotency-Key'] = email.idempotencyKey

  let response: Response
  try {
    response = await fetch(RESEND_URL, {
      method: 'POST',
      headers: requestHeaders,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: 'no-store',
    })
  } catch (error) {
    const detail = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network failure'
    logRefusal(email, 'unavailable', detail)
    return { status: 'refused', reason: 'unavailable' }
  }

  const body: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    const resendError = body && typeof body === 'object' ? (body as ResendError) : null
    const reason = reasonFor(response.status, resendError, now)
    const name = typeof resendError?.name === 'string' ? resendError.name : 'unknown'
    logRefusal(email, reason, `HTTP ${response.status} ${name}`)
    return { status: 'refused', reason }
  }

  const id = body && typeof body === 'object' && typeof (body as { id?: unknown }).id === 'string'
    ? (body as { id: string }).id
    : 'unknown'
  console.log(`[EMAIL] sent: kind=${email.kind} account=${email.accountId ?? 'external'} resend=${id}`)
  return { status: 'sent', id }
}

/** Test helper: forget the warnings already written and any quota block. */
export function resetEmailSendState(): void {
  warnedNotConfigured = false
  warnedReplyTo = false
  blockedUntil = 0
}
