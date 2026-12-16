/**
 * An incidents store in memory, for the tests of ALERTES-1: same rules as
 * the table (one emailed row per day, kind and title), no database.
 */

import { titleKeyOf, type IncidentStore, type IncidentTitle, type NewIncident, type TitleLookup } from '@/lib/incidents/store'

export interface FakeRow extends NewIncident {
  id: number
  day: string
  occurredAt: string
  titleKey: string
  emailedAt: string | null
}

export interface FakeStore extends IncidentStore {
  rows: FakeRow[]
  titles: Map<string, IncidentTitle>
  lookups: TitleLookup[]
  names: Map<string, string>
  day: string
  failInsert: Error | null
}

function lookupKey(lookup: TitleLookup): string {
  if ('mediaId' in lookup) return `media:${lookup.mediaId}`
  if ('episodeId' in lookup) return `episode:${lookup.episodeId}`
  return `path:${lookup.path}`
}

export function fakeStore(): FakeStore {
  const store: FakeStore = {
    rows: [],
    titles: new Map(),
    lookups: [],
    names: new Map(),
    day: '2026-12-16',
    failInsert: null,
    async findTitle(lookup) {
      store.lookups.push(lookup)
      return store.titles.get(lookupKey(lookup)) ?? null
    },
    async insert(incident) {
      if (store.failInsert) throw store.failInsert
      const row: FakeRow = {
        ...incident,
        id: store.rows.length + 1,
        day: store.day,
        occurredAt: '2026-12-16T19:32:00.000Z',
        titleKey: titleKeyOf(incident.title),
        emailedAt: null,
      }
      store.rows.push(row)
      return { id: row.id, day: row.day, occurredAt: row.occurredAt }
    },
    async emailedToday(day, kind, titleKey) {
      return store.rows.some((row) => row.day === day && row.kind === kind && row.titleKey === titleKey && row.emailedAt)
    },
    async countToday(day, kind, titleKey) {
      return store.rows.filter((row) => row.day === day && row.kind === kind && row.titleKey === titleKey).length
    },
    async claimEmail(id) {
      const row = store.rows.find((candidate) => candidate.id === id)
      if (!row) throw new Error('no row')
      const taken = store.rows.some((other) => other !== row && other.day === row.day && other.kind === row.kind
        && other.titleKey === row.titleKey && other.emailedAt)
      if (taken) return 'taken'
      row.emailedAt = new Date().toISOString()
      return 'claimed'
    },
    async releaseEmail(id) {
      const row = store.rows.find((candidate) => candidate.id === id)
      if (row) row.emailedAt = null
    },
    async personName(userId) {
      return store.names.get(userId) ?? null
    },
  }
  return store
}

export const DUNE: IncidentTitle = {
  kind: 'film',
  mediaId: '11111111-1111-4111-8111-111111111111',
  episodeId: null,
  seriesId: null,
  label: 'Dune',
}

export const KAAMELOTT_S1E3: IncidentTitle = {
  kind: 'episode',
  mediaId: null,
  episodeId: '22222222-2222-4222-8222-222222222222',
  seriesId: '33333333-3333-4333-8333-333333333333',
  label: 'Kaamelott (S1E3)',
}
