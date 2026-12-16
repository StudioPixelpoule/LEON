/**
 * Noting an incident and deciding on its email (ALERTES-1, lib/incidents/record.ts).
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  ALL_LIMIT,
  MEMBER_LIMIT,
  REPEAT_WINDOW_MS,
  recordIncident,
  resetIncidentMemory,
  type RecordDeps,
} from '@/lib/incidents/record'
import { IncidentSetupMissing } from '@/lib/incidents/store'
import type { OutgoingEmail, SendResult } from '@/lib/email/send'
import { DUNE, KAAMELOTT_S1E3, fakeStore, type FakeStore } from './fake-store'

const MARIE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PAUL = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

let store: FakeStore
let sent: OutgoingEmail[]
let sendResult: SendResult
let clock: number

function deps(overrides: Partial<RecordDeps> = {}): RecordDeps {
  return {
    enabled: () => true,
    now: () => new Date(clock),
    store,
    recipients: () => ['lionel@example.test'],
    send: async (email) => {
      sent.push(email)
      return sendResult
    },
    ...overrides,
  }
}

beforeEach(() => {
  resetIncidentMemory()
  store = fakeStore()
  store.titles.set(`media:${DUNE.mediaId}`, DUNE)
  store.titles.set(`episode:${KAAMELOTT_S1E3.episodeId}`, KAAMELOTT_S1E3)
  store.titles.set('path:/leon/media/films/Dune.mkv', DUNE)
  store.names.set(MARIE, 'Marie')
  sent = []
  sendResult = { status: 'sent', id: 'resend-1' }
  clock = Date.parse('2026-12-16T19:32:00Z')
})

describe('recordIncident', () => {
  it('notes nothing and sends nothing outside the NAS', async () => {
    const outcome = await recordIncident(
      { kind: 'playback_start', source: 'browser', userId: MARIE, title: { mediaId: DUNE.mediaId! } },
      deps({ enabled: () => false }),
    )
    expect(outcome).toEqual({ status: 'off' })
    expect(store.rows).toHaveLength(0)
    expect(store.lookups).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })

  it('notes the incident with its title, member, origin and detail, and emails Lionel', async () => {
    const outcome = await recordIncident(
      { kind: 'playback_start', source: 'browser', userId: MARIE, title: { mediaId: DUNE.mediaId! }, detail: 'manifestLoadError\n404' },
      deps(),
    )
    expect(outcome).toEqual({ status: 'recorded', email: 'sent' })
    expect(store.rows).toHaveLength(1)
    expect(store.rows[0]).toMatchObject({
      kind: 'playback_start',
      source: 'browser',
      userId: MARIE,
      title: DUNE,
      detail: 'manifestLoadError 404',
      titleKey: `film:${DUNE.mediaId}`,
    })
    expect(store.rows[0].emailedAt).not.toBeNull()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: 'lionel@example.test', kind: 'incident', accountId: MARIE })
    expect(sent[0].subject).toBe('Dune : la lecture ne démarre pas')
    expect(sent[0].text).toContain('Marie')
  })

  it('sends one email per title, problem and day: later incidents are noted without one', async () => {
    await recordIncident({ kind: 'playback_start', source: 'browser', userId: MARIE, title: { mediaId: DUNE.mediaId! } }, deps())
    const second = await recordIncident({ kind: 'playback_start', source: 'browser', userId: PAUL, title: { mediaId: DUNE.mediaId! } }, deps())

    expect(second).toEqual({ status: 'recorded', email: 'already' })
    expect(store.rows).toHaveLength(2)
    expect(store.rows[1].emailedAt).toBeNull()
    expect(sent).toHaveLength(1)
  })

  it('sends again for another problem, another title, or the next day', async () => {
    await recordIncident({ kind: 'playback_start', source: 'browser', userId: MARIE, title: { mediaId: DUNE.mediaId! } }, deps())
    await recordIncident({ kind: 'subtitles', source: 'browser', userId: MARIE, title: { mediaId: DUNE.mediaId! } }, deps())
    await recordIncident({ kind: 'playback_start', source: 'browser', userId: MARIE, title: { episodeId: KAAMELOTT_S1E3.episodeId! } }, deps())
    store.day = '2026-12-17'
    clock += 24 * 60 * 60_000
    await recordIncident({ kind: 'playback_start', source: 'browser', userId: MARIE, title: { mediaId: DUNE.mediaId! } }, deps())

    expect(sent.map((email) => email.subject)).toEqual([
      'Dune : la lecture ne démarre pas',
      'Dune : les sous-titres ne s’affichent pas',
      'Kaamelott (S1E3) : la lecture ne démarre pas',
      'Dune : la lecture ne démarre pas',
    ])
  })

  it('makes one row per member, problem and title within five minutes, before any database read', async () => {
    const input = { kind: 'segment_missing' as const, source: 'server' as const, userId: MARIE, title: { path: '/leon/media/films/Dune.mkv' }, catalogueOnly: true }
    for (let second = 0; second < 300; second++) {
      clock = Date.parse('2026-12-16T19:32:00Z') + second * 1000
      await recordIncident(input, deps())
    }
    expect(store.rows).toHaveLength(1)
    expect(store.lookups).toHaveLength(1)

    clock = Date.parse('2026-12-16T19:32:00Z') + REPEAT_WINDOW_MS
    const later = await recordIncident(input, deps())
    expect(later.status).toBe('recorded')
    expect(store.rows).toHaveLength(2)
  })

  it('does not count another member as a repetition', async () => {
    await recordIncident({ kind: 'playback_start', source: 'browser', userId: MARIE, title: { mediaId: DUNE.mediaId! } }, deps())
    const paul = await recordIncident({ kind: 'playback_start', source: 'browser', userId: PAUL, title: { mediaId: DUNE.mediaId! } }, deps())
    expect(paul.status).toBe('recorded')
    expect(store.rows).toHaveLength(2)
  })

  it('bounds the rows a member causes in an hour, whatever the titles', async () => {
    for (let index = 0; index < MEMBER_LIMIT + 5; index++) {
      await recordIncident({ kind: 'page', source: 'browser', userId: MARIE, title: { path: `/leon/media/films/${index}.mkv` } }, deps())
    }
    expect(store.rows).toHaveLength(MEMBER_LIMIT)
    const blocked = await recordIncident({ kind: 'other', source: 'browser', userId: MARIE, title: null }, deps())
    expect(blocked).toEqual({ status: 'limited' })
    expect(ALL_LIMIT).toBeGreaterThan(MEMBER_LIMIT)
  })

  it('ignores a server refusal for a path that is no title of the catalogue', async () => {
    const outcome = await recordIncident(
      { kind: 'playback_start', source: 'server', userId: MARIE, title: { path: '/leon/media/films/inconnu.mkv' }, catalogueOnly: true },
      deps(),
    )
    expect(outcome).toEqual({ status: 'not-catalogue' })
    expect(store.rows).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })

  it('undoes the email mark when nothing could be sent, and says the count at the next try', async () => {
    sendResult = { status: 'refused', reason: 'unavailable' }
    const first = await recordIncident({ kind: 'playback_start', source: 'browser', userId: MARIE, title: { mediaId: DUNE.mediaId! } }, deps())
    expect(first).toEqual({ status: 'recorded', email: 'refused' })
    expect(store.rows[0].emailedAt).toBeNull()

    sendResult = { status: 'sent', id: 'resend-2' }
    const second = await recordIncident({ kind: 'playback_start', source: 'browser', userId: PAUL, title: { mediaId: DUNE.mediaId! } }, deps())
    expect(second).toEqual({ status: 'recorded', email: 'sent' })
    expect(sent).toHaveLength(2)
    expect(sent[1].text).toContain('C’est arrivé 2 fois aujourd’hui')
  })

  it('treats « not configured » (no Resend key) like a failed send', async () => {
    sendResult = { status: 'not_configured' }
    const outcome = await recordIncident({ kind: 'page', source: 'browser', userId: MARIE, title: null }, deps())
    expect(outcome).toEqual({ status: 'recorded', email: 'refused' })
    expect(store.rows[0].emailedAt).toBeNull()
  })

  it('sends to every address of ADMIN_EMAILS', async () => {
    await recordIncident(
      { kind: 'page', source: 'browser', userId: MARIE, title: null },
      deps({ recipients: () => ['a@example.test', 'b@example.test'] }),
    )
    expect(sent.map((email) => email.to)).toEqual(['a@example.test', 'b@example.test'])
  })

  it('notes without an email when ADMIN_EMAILS holds no address', async () => {
    const outcome = await recordIncident({ kind: 'page', source: 'browser', userId: MARIE, title: null }, deps({ recipients: () => [] }))
    expect(outcome).toEqual({ status: 'recorded', email: 'no-recipient' })
    expect(store.rows).toHaveLength(1)
    expect(store.rows[0].emailedAt).toBeNull()
  })

  it('never throws: a missing table or a database failure ends in « unavailable »', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    store.failInsert = new IncidentSetupMissing()
    await expect(recordIncident({ kind: 'page', source: 'browser', userId: MARIE, title: null }, deps()))
      .resolves.toEqual({ status: 'unavailable' })
    store.failInsert = new Error('database error 08006')
    await expect(recordIncident({ kind: 'other', source: 'browser', userId: MARIE, title: null }, deps()))
      .resolves.toEqual({ status: 'unavailable' })
    expect(sent).toHaveLength(0)
    warn.mockRestore()
    error.mockRestore()
  })

  it('never throws when the email itself fails', async () => {
    const outcome = await recordIncident(
      { kind: 'page', source: 'browser', userId: MARIE, title: null },
      deps({ send: async () => { throw new Error('boom') } }),
    )
    expect(outcome).toEqual({ status: 'recorded', email: 'refused' })
    expect(store.rows[0].emailedAt).toBeNull()
  })
})
