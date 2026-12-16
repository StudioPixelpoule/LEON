/**
 * « LEON est à jour » at start-up (ALERTES-1, lib/incidents/release.ts).
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  announceRelease,
  fetchMergedPullRequests,
  mergedPullRequests,
  type ReleaseDeps,
  type ReleaseStore,
} from '@/lib/incidents/release'
import type { MergedPullRequest } from '@/lib/incidents/release-email'
import type { OutgoingEmail, SendResult } from '@/lib/email/send'
import { buildVersion } from '@/lib/build-version'

interface Remembered {
  version: string
  previousVersion: string | null
  emailedAt: Date | null
}

let remembered: Remembered[]
let sent: OutgoingEmail[]
let sendResult: SendResult
let comparisons: Array<[string, string]>
let pullRequests: MergedPullRequest[] | null

function store(): ReleaseStore {
  return {
    async latest() {
      const last = remembered[remembered.length - 1]
      return last ? { version: last.version } : null
    },
    async remember(version, previousVersion, emailedAt) {
      remembered.push({ version, previousVersion, emailedAt })
    },
  }
}

function deps(overrides: Partial<ReleaseDeps> = {}): ReleaseDeps {
  return {
    enabled: () => true,
    version: '9a05a8d',
    startedAt: new Date('2026-12-16T19:32:00Z'),
    store: store(),
    recipients: () => ['lionel@example.test'],
    pullRequests: async (previous, current) => {
      comparisons.push([previous, current])
      return pullRequests
    },
    send: async (email) => {
      sent.push(email)
      return sendResult
    },
    ...overrides,
  }
}

beforeEach(() => {
  remembered = []
  sent = []
  sendResult = { status: 'sent', id: 'resend-1' }
  comparisons = []
  pullRequests = [{ number: 103, title: 'ci: email an alert when leon.direct stops answering' }]
})

describe('announceRelease', () => {
  it('does nothing outside the NAS, nor for a build without a version', async () => {
    expect(await announceRelease(deps({ enabled: () => false }))).toBe('off')
    expect(await announceRelease(deps({ version: 'dev' }))).toBe('no-version')
    expect(remembered).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })

  it('only remembers the version at the very first start, without an email', async () => {
    expect(await announceRelease(deps())).toBe('first-remembered')
    expect(remembered).toEqual([{ version: '9a05a8d', previousVersion: null, emailedAt: null }])
    expect(sent).toHaveLength(0)
  })

  it('sends nothing when the version did not change (a restart)', async () => {
    remembered.push({ version: '9a05a8d', previousVersion: null, emailedAt: null })
    expect(await announceRelease(deps())).toBe('unchanged')
    expect(sent).toHaveLength(0)
    expect(comparisons).toHaveLength(0)
  })

  it('sends one email for a new version, with the pull requests since the version announced, then remembers it', async () => {
    remembered.push({ version: 'f162b38', previousVersion: null, emailedAt: null })
    expect(await announceRelease(deps())).toBe('sent')
    expect(comparisons).toEqual([['f162b38', '9a05a8d']])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: 'lionel@example.test', kind: 'release', subject: 'LEON est à jour (9a05a8d)' })
    expect(sent[0].text).toContain('#103 ci: email an alert when leon.direct stops answering')
    expect(remembered[1]).toMatchObject({ version: '9a05a8d', previousVersion: 'f162b38' })
    expect(remembered[1].emailedAt).toBeInstanceOf(Date)

    // The next start of the same version sends nothing
    expect(await announceRelease(deps())).toBe('unchanged')
    expect(sent).toHaveLength(1)
  })

  it('sends the version alone when GitHub does not answer', async () => {
    remembered.push({ version: 'f162b38', previousVersion: null, emailedAt: null })
    pullRequests = null
    expect(await announceRelease(deps())).toBe('sent')
    expect(sent[0].text).toContain('La liste des changements n’a pas pu être lue sur GitHub')
  })

  it('remembers nothing when no email could leave: the next start tries again', async () => {
    remembered.push({ version: 'f162b38', previousVersion: null, emailedAt: null })
    sendResult = { status: 'refused', reason: 'unavailable' }
    expect(await announceRelease(deps())).toBe('not-sent')
    expect(remembered).toHaveLength(1)
  })

  it('never throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const broken: ReleaseStore = { latest: async () => { throw new Error('database error 08006') }, remember: async () => undefined }
    expect(await announceRelease(deps({ store: broken }))).toBe('unavailable')
    error.mockRestore()
  })
})

describe('the pull requests from GitHub', () => {
  it('reads the merge commits of the comparison, oldest first, with their titles', () => {
    expect(mergedPullRequests([
      { commit: { message: 'fix(playback): play files whose name contains ".."' } },
      { commit: { message: 'Merge pull request #98 from StudioPixelpoule/fix/double-dot-filenames\n\nfix(playback): play files whose name contains ".."' } },
      { commit: { message: 'Merge pull request #103 from StudioPixelpoule/chore/uptime-watch [skip ci]\n\nci: email an alert when leon.direct stops answering' } },
      { commit: { message: 'Merge pull request #104 from StudioPixelpoule/x' } },
      { commit: { message: 'Merge pull request #98 from StudioPixelpoule/again\n\nduplicate' } },
      { nothing: true },
    ])).toEqual([
      { number: 98, title: 'fix(playback): play files whose name contains ".."' },
      { number: 103, title: 'ci: email an alert when leon.direct stops answering' },
      { number: 104, title: 'Pull request #104' },
    ])
    expect(mergedPullRequests(null)).toEqual([])
  })

  it('asks GitHub for the comparison, and gives null when it cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const asked: string[] = []
    const ok = await fetchMergedPullRequests('f162b38', '9a05a8d', async (url) => {
      asked.push(url)
      return { ok: true, status: 200, json: async () => ({ commits: [{ commit: { message: 'Merge pull request #99 from a/b\n\ntest: stable' } }] }) }
    })
    expect(asked).toEqual(['https://api.github.com/repos/StudioPixelpoule/LEON/compare/f162b38...9a05a8d'])
    expect(ok).toEqual([{ number: 99, title: 'test: stable' }])

    expect(await fetchMergedPullRequests('f162b38', '9a05a8d', async () => ({ ok: false, status: 404, json: async () => ({}) }))).toBeNull()
    expect(await fetchMergedPullRequests('f162b38', '9a05a8d', async () => { throw new Error('offline') })).toBeNull()
    // Never asks for anything that is not a commit
    expect(await fetchMergedPullRequests('dev', '9a05a8d', async () => { throw new Error('must not be called') })).toBeNull()
    warn.mockRestore()
  })
})

describe('buildVersion', () => {
  it('is the build commit, « dev » without one', () => {
    expect(buildVersion('9a05a8d')).toBe('9a05a8d')
    expect(buildVersion('')).toBe('dev')
    expect(buildVersion(undefined)).toBe('dev')
  })
})
