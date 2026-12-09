/**
 * The list of files kept in this browser (TÉLÉVERSEMENT-4): reading it back
 * whatever state it is in, taking over what a page gone left behind (never
 * what a living tab is sending), and the words of the panel.
 */

import { describe, it, expect } from 'vitest'
import {
  EMPTY_KEPT,
  PAGE_STALE_MS,
  claimLeftovers,
  closePage,
  forgetConfirmText,
  isGone,
  leftoversText,
  ofSeries,
  parseKept,
  sameFile,
  serializeKept,
  uniqueFiles,
  withoutFiles,
  writePage,
  type KeptFile,
  type KeptState,
} from '@/lib/uploads/kept'
import { formatBytes } from '@/lib/uploads/prepare'

const GB = 1024 * 1024 * 1024
const NOW = 1_800_000_000_000

function episode(n: number, extra: Partial<KeptFile> = {}): KeptFile {
  return {
    deviceName: `OVNIs S01E0${n}.mkv`,
    size: n * GB,
    lastModified: 1_765_000_000_000 + n,
    kind: 'episode',
    fileName: `OVNIs S01E0${n}.mkv`,
    series: 'OVNIs',
    destination: 'OVNIs / OVNIs S01',
    uploadId: null,
    ...extra,
  }
}

function film(name: string, extra: Partial<KeptFile> = {}): KeptFile {
  return { deviceName: name, size: 5 * GB, lastModified: 1, kind: 'film', fileName: name, series: null, destination: 'Films', uploadId: null, ...extra }
}

describe('identity of a file', () => {
  it('is its name on the device (either writing of its accents), its size and its date', () => {
    const a = { deviceName: 'Amélie.mkv', size: 10, lastModified: 5 }
    expect(sameFile(a, { ...a, deviceName: 'Amélie.mkv' })).toBe(true)
    expect(sameFile(a, { ...a, size: 11 })).toBe(false)
    expect(sameFile(a, { ...a, lastModified: 6 })).toBe(false)
    expect(sameFile(a, { ...a, deviceName: 'Amelie.mkv' })).toBe(false)
  })

  it('keeps a file once, with the upload id a later copy knows', () => {
    expect(uniqueFiles([episode(1), episode(2), episode(1, { uploadId: 'u1' })])).toEqual([episode(1, { uploadId: 'u1' }), episode(2)])
  })

  it('takes away the files dealt with', () => {
    expect(withoutFiles([episode(1), episode(2), episode(3)], [episode(2)])).toEqual([episode(1), episode(3)])
  })
})

describe('reading the kept list', () => {
  it('reads back what was written', () => {
    const state = writePage(EMPTY_KEPT, 'page-a', { files: [episode(1, { uploadId: 'u1' })], leftovers: [film('Heat.mkv')] }, NOW)
    expect(parseKept(serializeKept(state))).toEqual(state)
  })

  it('reads nothing, an unreadable text or another version as empty, and drops damaged lines only', () => {
    expect(parseKept(null)).toEqual(EMPTY_KEPT)
    expect(parseKept('{pas du json')).toEqual(EMPTY_KEPT)
    expect(parseKept(JSON.stringify({ version: 2, pages: {} }))).toEqual(EMPTY_KEPT)
    const raw = JSON.stringify({
      version: 1,
      pages: {
        a: { seenAt: NOW, closed: true, files: [episode(1), { deviceName: '', size: 1 }, 'x', { ...episode(2), kind: 'other' }], leftovers: 'x' },
        b: 'pas une page',
      },
    })
    expect(parseKept(raw)).toEqual({ version: 1, pages: { a: { seenAt: NOW, closed: true, files: [episode(1)], leftovers: [] } } })
  })

  it('removes the key once nothing is left to keep', () => {
    const state = writePage(EMPTY_KEPT, 'page-a', { files: [episode(1)], leftovers: [] }, NOW)
    expect(serializeKept(writePage(state, 'page-a', { files: [], leftovers: [] }, NOW))).toBeNull()
  })
})

describe('taking over what a page left behind', () => {
  function stateWith(pages: KeptState['pages']): KeptState {
    return { version: 1, pages }
  }

  it('takes the queue and the leftovers of a page closed (a reload), and removes its record', () => {
    const before = stateWith({
      old: { seenAt: NOW - 1000, closed: true, files: [episode(2, { uploadId: 'u2' }), episode(3)], leftovers: [episode(4)] },
    })
    const { state, leftovers } = claimLeftovers(before, 'new', NOW)
    expect(leftovers).toEqual([episode(4), episode(2, { uploadId: 'u2' }), episode(3)])
    expect(Object.keys(state.pages)).toEqual(['new'])
    expect(state.pages.new).toEqual({ seenAt: NOW, closed: false, files: [], leftovers })
  })

  it('takes the files of a page silent for too long (a crash), never those of a tab still sending', () => {
    const before = stateWith({
      crashed: { seenAt: NOW - PAGE_STALE_MS - 1, closed: false, files: [film('Heat.mkv')], leftovers: [] },
      alive: { seenAt: NOW - 5000, closed: false, files: [episode(1)], leftovers: [] },
    })
    expect(isGone(before.pages.crashed, NOW)).toBe(true)
    expect(isGone(before.pages.alive, NOW)).toBe(false)
    const { state, leftovers } = claimLeftovers(before, 'new', NOW)
    expect(leftovers).toEqual([film('Heat.mkv')])
    expect(state.pages.alive).toEqual(before.pages.alive)
    expect(state.pages.crashed).toBeUndefined()
  })

  it('keeps its own leftovers and writes no record when there is nothing', () => {
    expect(claimLeftovers(EMPTY_KEPT, 'new', NOW)).toEqual({ state: EMPTY_KEPT, leftovers: [] })
  })

  it('a page left is marked closed, for the next page to take over at once', () => {
    const state = writePage(EMPTY_KEPT, 'page-a', { files: [episode(1)], leftovers: [] }, NOW)
    const closed = closePage(state, 'page-a')
    expect(closed.pages['page-a'].closed).toBe(true)
    expect(claimLeftovers(closed, 'page-b', NOW + 1).leftovers).toEqual([episode(1)])
    expect(closePage(EMPTY_KEPT, 'page-a')).toBe(EMPTY_KEPT)
  })
})

describe('the words of the panel', () => {
  it('says how many files of a series were not sent, how many were started, and what to do', () => {
    const seven = [1, 2, 3, 4, 5, 6, 7].map((n) => episode(n, n === 2 ? { uploadId: 'u2' } : {}))
    expect(leftoversText(seven, 1)).toBe(
      '7 fichiers d\'OVNIs n\'ont pas été envoyés (dont 1 commencé). Redéposez le dossier ou les fichiers pour continuer.',
    )
    expect(leftoversText(seven.map((file) => ({ ...file, series: 'Kaamelott' })), 2)).toBe(
      '7 fichiers de Kaamelott n\'ont pas été envoyés (dont 2 commencés). Redéposez le dossier ou les fichiers pour continuer.',
    )
    expect(leftoversText(seven.slice(0, 3), 0)).toBe('3 fichiers d\'OVNIs n\'ont pas été envoyés. Redéposez le dossier ou les fichiers pour continuer.')
  })

  it('names a single file, films, and a mix of series and films', () => {
    expect(leftoversText([episode(2)], 1)).toBe('L\'épisode d\'OVNIs « OVNIs S01E02.mkv » n\'a pas été envoyé (commencé). Redéposez le fichier ou son dossier pour continuer.')
    expect(leftoversText([film('Heat.mkv')], 0)).toBe('Le film « Heat.mkv » n\'a pas été envoyé. Redéposez le fichier ou son dossier pour continuer.')
    expect(leftoversText([film('Heat.mkv'), film('Dune.mkv')], 0)).toBe('2 films n\'ont pas été envoyés. Redéposez les fichiers pour continuer.')
    expect(leftoversText([film('Heat.mkv'), episode(1)], 0)).toBe('2 fichiers n\'ont pas été envoyés. Redéposez le dossier ou les fichiers pour continuer.')
    expect(leftoversText([episode(1), episode(2, { series: 'Kaamelott' })], 0)).toBe('2 fichiers n\'ont pas été envoyés. Redéposez le dossier ou les fichiers pour continuer.')
    expect(leftoversText([], 0)).toBeNull()
  })

  it('elides « de » before a vowel', () => {
    expect(ofSeries('OVNIs')).toBe('d\'OVNIs')
    expect(ofSeries('Élite')).toBe('d\'Élite')
    expect(ofSeries('Kaamelott')).toBe('de Kaamelott')
  })

  it('« Tout oublier » says what is erased from the NAS, and only then', () => {
    expect(forgetConfirmText([episode(1), episode(2)], [{ fileName: 'OVNIs S01E02.mkv', received: 1.5 * GB }], formatBytes)).toEqual({
      question: 'Oublier ces 2 fichiers ?',
      detail: 'L\'envoi commencé de « OVNIs S01E02.mkv » sera effacé du NAS (1,5 Go reçus) ; il faudra tout envoyer à nouveau.',
      action: 'Oublier les fichiers',
    })
    expect(forgetConfirmText([episode(1), episode(2)], [{ fileName: 'a', received: GB }, { fileName: 'b', received: GB }], formatBytes).detail)
      .toBe('Les 2 envois commencés seront effacés du NAS (2,0 Go reçus) ; il faudra tout envoyer à nouveau.')
    expect(forgetConfirmText([film('Heat.mkv')], [], formatBytes)).toEqual({
      question: 'Oublier « Heat.mkv » ?',
      detail: 'Il sort de cette liste ; rien n\'est effacé du NAS.',
      action: 'Oublier le fichier',
    })
  })
})
