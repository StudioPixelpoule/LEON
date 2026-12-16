/**
 * « LEON est à jour » (ALERTES-1): at start-up, LEON on the NAS compares the
 * version in service (the one /api/health answers, lib/build-version.ts)
 * with the last version it announced (table release_announcements):
 *
 * - same version (a restart): nothing;
 * - no version announced yet (the very first start with this table): the
 *   version is remembered, without an email;
 * - another version: one email to each address of ADMIN_EMAILS, with the
 *   pull requests merged since the version announced before, read from
 *   GitHub's public API (the repository is public, no key); when GitHub does
 *   not answer, the email carries the version alone. Once an email left,
 *   the new version is remembered. When none could leave, nothing is
 *   remembered: the next start tries again, and its list covers both.
 *
 * Only on the NAS (LEON_BACKGROUND_JOBS=on): GitHub's tests and a computer
 * never send nor remember anything. A build without a version (« dev ») is
 * never announced. Never throws.
 */

import { backgroundJobsEnabled } from '@/lib/background-jobs'
import { buildVersion, isReleaseVersion } from '@/lib/build-version'
import { sendEmail, type OutgoingEmail, type SendResult } from '@/lib/email/send'
import { isMissingTable } from '@/lib/email/preferences'
import { createSupabaseAdmin } from '@/lib/supabase'
import { adminAddresses } from './admins'
import { buildReleaseEmail, type MergedPullRequest } from './release-email'

export const GITHUB_COMPARE_URL = 'https://api.github.com/repos/StudioPixelpoule/LEON/compare'
const GITHUB_TIMEOUT_MS = 10_000
/** The check waits for the server to be up. */
const START_DELAY_MS = 30_000

export interface AnnouncedVersion {
  version: string
}

export interface ReleaseStore {
  /** The newest version remembered, null when none */
  latest(): Promise<AnnouncedVersion | null>
  remember(version: string, previousVersion: string | null, emailedAt: Date | null): Promise<void>
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>

export interface ReleaseDeps {
  enabled: () => boolean
  version: string
  startedAt: Date
  store: ReleaseStore
  recipients: () => string[]
  pullRequests: (previous: string, current: string) => Promise<MergedPullRequest[] | null>
  send: (email: OutgoingEmail) => Promise<SendResult>
}

export type ReleaseOutcome =
  | 'off'
  | 'no-version'
  | 'unchanged'
  | 'first-remembered'
  | 'sent'
  | 'not-sent'
  | 'no-recipient'
  | 'unavailable'

class ReleaseSetupMissing extends Error {}

// ─── GitHub ──────────────────────────────────────────────────────────────────

const MERGE_SUBJECT = /^Merge pull request #(\d+) from \S+/

interface CompareCommit {
  commit?: { message?: unknown }
}

/**
 * The pull requests merged between two versions, oldest first, read from
 * the merge commits of GitHub's comparison. Their title is the first line
 * after the subject of the merge commit, as GitHub writes it.
 */
export function mergedPullRequests(commits: unknown): MergedPullRequest[] {
  if (!Array.isArray(commits)) return []
  const found: MergedPullRequest[] = []
  const seen = new Set<number>()
  for (const entry of commits as CompareCommit[]) {
    const message = entry?.commit?.message
    if (typeof message !== 'string') continue
    const lines = message.split('\n')
    const match = MERGE_SUBJECT.exec(lines[0] ?? '')
    if (!match) continue
    const number = Number(match[1])
    if (!Number.isSafeInteger(number) || seen.has(number)) continue
    seen.add(number)
    const title = lines.slice(1).map((line) => line.trim()).find((line) => line !== '')
    found.push({ number, title: (title ?? `Pull request #${number}`).slice(0, 200) })
  }
  return found
}

/** Read the comparison on GitHub; null when it cannot be read. */
export async function fetchMergedPullRequests(
  previous: string,
  current: string,
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
): Promise<MergedPullRequest[] | null> {
  if (!isReleaseVersion(previous) || !isReleaseVersion(current)) return null
  try {
    const response = await fetchImpl(`${GITHUB_COMPARE_URL}/${previous}...${current}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'LEON',
      },
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
      cache: 'no-store',
    })
    if (!response.ok) {
      console.warn(`[RELEASE] GitHub comparison unreadable: HTTP ${response.status}`)
      return null
    }
    const body = (await response.json()) as { commits?: unknown } | null
    return mergedPullRequests(body?.commits)
  } catch (error) {
    console.warn(`[RELEASE] GitHub comparison unreadable: ${error instanceof Error ? error.name : 'unknown'}`)
    return null
  }
}

// ─── Database ────────────────────────────────────────────────────────────────

export function createSupabaseReleaseStore(): ReleaseStore {
  return {
    async latest() {
      const { data, error } = await createSupabaseAdmin()
        .from('release_announcements')
        .select('version')
        .order('recorded_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(1)
      if (error) {
        if (isMissingTable(error)) throw new ReleaseSetupMissing()
        throw new Error(`database error ${error.code ?? 'unknown'}`)
      }
      const row = (data ?? [])[0] as { version?: string } | undefined
      return row?.version ? { version: row.version } : null
    },
    async remember(version, previousVersion, emailedAt) {
      const { error } = await createSupabaseAdmin()
        .from('release_announcements')
        .insert({ version, previous_version: previousVersion, emailed_at: emailedAt?.toISOString() ?? null })
      if (error) {
        if (isMissingTable(error)) throw new ReleaseSetupMissing()
        throw new Error(`database error ${error.code ?? 'unknown'}`)
      }
    },
  }
}

// ─── The check ───────────────────────────────────────────────────────────────

export async function announceRelease(deps: ReleaseDeps): Promise<ReleaseOutcome> {
  try {
    if (!deps.enabled()) return 'off'
    const version = deps.version
    if (!isReleaseVersion(version)) return 'no-version'

    const latest = await deps.store.latest()
    if (latest?.version === version) return 'unchanged'

    if (!latest) {
      await deps.store.remember(version, null, null)
      console.log(`[RELEASE] first version remembered without an email: ${version}`)
      return 'first-remembered'
    }

    const recipients = deps.recipients()
    if (recipients.length === 0) {
      console.warn('[RELEASE] ADMIN_EMAILS holds no valid address: no « LEON est à jour » email')
      return 'no-recipient'
    }

    const pullRequests = await deps.pullRequests(latest.version, version)
    const email = buildReleaseEmail({
      version,
      previousVersion: latest.version,
      startedAt: deps.startedAt,
      pullRequests,
    })

    let sent = false
    for (const [index, to] of recipients.entries()) {
      const result = await deps.send({
        to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        kind: 'release',
        accountId: null,
        idempotencyKey: `release-${version}-${index}`,
      })
      if (result.status === 'sent') sent = true
    }

    if (!sent) {
      console.warn(`[RELEASE] « LEON est à jour » not sent for ${version}: the next start tries again`)
      return 'not-sent'
    }
    await deps.store.remember(version, latest.version, new Date())
    console.log(`[RELEASE] « LEON est à jour » sent: ${latest.version} → ${version}, ${pullRequests?.length ?? 'unknown'} pull requests`)
    return 'sent'
  } catch (error) {
    if (error instanceof ReleaseSetupMissing) {
      console.warn('[RELEASE] release_announcements table missing: migration 20261216_incidents not applied yet')
    } else {
      console.error(`[RELEASE] version check failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
    return 'unavailable'
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __leonReleaseCheck: boolean | undefined
}

/** At start-up, once per process, only on the NAS. */
export function startReleaseAnnouncement(): boolean {
  if (!backgroundJobsEnabled()) return false
  if (globalThis.__leonReleaseCheck) return true
  globalThis.__leonReleaseCheck = true
  const startedAt = new Date(Date.now() - process.uptime() * 1000)
  setTimeout(() => {
    void announceRelease({
      enabled: () => backgroundJobsEnabled(),
      version: buildVersion(),
      startedAt,
      store: createSupabaseReleaseStore(),
      recipients: () => adminAddresses(),
      pullRequests: (previous, current) => fetchMergedPullRequests(previous, current),
      send: (email) => sendEmail(email),
    })
  }, START_DELAY_MS).unref?.()
  return true
}
