/**
 * Files dropped again after an interruption (TÉLÉVERSEMENT-4): which ones
 * resume, which ones are already in the queue, which ones are prepared;
 * what is asked to the server about the NAS; the words of the panel.
 */

import { describe, it, expect } from 'vitest'
import { presenceQuery, readPresence, triageDropped, triageNotes } from '@/lib/uploads/redrop'
import type { UploadDraft, UploadView } from '@/lib/uploads/prepare'

const MB = 1024 * 1024

function device(name: string, size = 60 * MB, lastModified = 1_765_000_000_000) {
  return { name, size, lastModified }
}

function view(id: string, fileName: string, extra: Partial<UploadView> = {}): UploadView {
  return {
    id,
    kind: 'episode',
    fileName,
    size: 60 * MB,
    lastModified: 1_765_000_000_000,
    received: 25 * MB,
    destination: `OVNIs/OVNIs S01/${fileName}`,
    createdAt: '',
    updatedAt: '',
    ...extra,
  }
}

describe('sorting a drop', () => {
  it('resumes the file of an interrupted upload, leaves aside one already in the queue, prepares the rest', () => {
    const e1 = { file: device('OVNIs S01E01.mkv'), relativePath: 'OVNIs/OVNIs S01E01.mkv' }
    const e2 = { file: device('OVNIs S01E02.mkv'), relativePath: 'OVNIs/OVNIs S01E02.mkv' }
    const e3 = { file: device('OVNIs S01E03.mkv'), relativePath: 'OVNIs/OVNIs S01E03.mkv' }
    const interrupted = view('u2', 'OVNIs S01E02.mkv')
    const triage = triageDropped([e1, e2, e3], {
      interrupted: [{ view: interrupted, expectedName: 'OVNIs S01E02.mkv' }],
      queued: [{ deviceName: 'OVNIs S01E03.mkv', size: 60 * MB, lastModified: 1_765_000_000_000 }],
    })
    expect(triage).toEqual({ resume: [{ dropped: e2, upload: interrupted }], queued: [e3], fresh: [e1] })
  })

  it('matches by the name on the device, even when the file goes to the NAS under another name', () => {
    const file = { file: device('ovnis.s01e02.1080p.mkv') }
    const renamed = view('u2', 'OVNIs S01E02.mkv')
    expect(triageDropped([file], { interrupted: [{ view: renamed, expectedName: 'ovnis.s01e02.1080p.mkv' }], queued: [] }).resume).toHaveLength(1)
    // The name on the NAS is not the name of this file
    expect(triageDropped([file], { interrupted: [{ view: renamed, expectedName: 'OVNIs S01E02.mkv' }], queued: [] }).resume).toHaveLength(0)
  })

  it('never resumes a file of another size or date, which goes to the preparation', () => {
    const interrupted = [{ view: view('u2', 'OVNIs S01E02.mkv'), expectedName: 'OVNIs S01E02.mkv' }]
    const otherSize = { file: device('OVNIs S01E02.mkv', 61 * MB) }
    const otherDate = { file: device('OVNIs S01E02.mkv', 60 * MB, 1) }
    expect(triageDropped([otherSize, otherDate], { interrupted, queued: [] })).toEqual({ resume: [], queued: [], fresh: [otherSize, otherDate] })
  })

  it('takes a file dropped twice in one go once, and an interrupted upload once', () => {
    const one = { file: device('OVNIs S01E02.mkv'), relativePath: 'a/OVNIs S01E02.mkv' }
    const again = { file: device('OVNIs S01E02.mkv'), relativePath: 'b/OVNIs S01E02.mkv' }
    const triage = triageDropped([one, again], { interrupted: [{ view: view('u2', 'OVNIs S01E02.mkv'), expectedName: 'OVNIs S01E02.mkv' }], queued: [] })
    expect(triage.resume.map((entry) => entry.dropped)).toEqual([one])
    expect(triage.fresh).toEqual([])
  })
})

describe('what is asked about the NAS', () => {
  function draft(change: Partial<UploadDraft>): Pick<UploadDraft, 'kind' | 'fileName' | 'season' | 'series'> {
    return { kind: 'episode', fileName: 'OVNIs S01E01.mkv', season: '1', series: { mode: 'existing', folder: 'OVNIs' }, ...change }
  }

  it('describes a film and an episode as the opening does, without size or date', () => {
    expect(presenceQuery(draft({ kind: 'film', fileName: 'Heat (1995).mkv' }))).toEqual({ type: 'film', fileName: 'Heat (1995).mkv' })
    expect(presenceQuery(draft({}))).toEqual({ type: 'episode', fileName: 'OVNIs S01E01.mkv', season: 1, seriesFolder: 'OVNIs' })
    expect(presenceQuery(draft({ series: { mode: 'new', name: '  Les   OVNIs ' } })))
      .toEqual({ type: 'episode', fileName: 'OVNIs S01E01.mkv', season: 1, newSeriesName: 'Les OVNIs' })
  })

  it('asks nothing for what the opening would refuse', () => {
    expect(presenceQuery(draft({ fileName: '../OVNIs S01E01.mkv' }))).toBeNull()
    expect(presenceQuery(draft({ fileName: 'Affiche.jpg' }))).toBeNull()
    expect(presenceQuery(draft({ season: 'deux' }))).toBeNull()
    expect(presenceQuery(draft({ series: { mode: 'new', name: '' } }))).toBeNull()
    expect(presenceQuery(draft({ kind: 'film' }))).toBeNull()
  })

  it('reads the answer strictly: one boolean per file asked', () => {
    expect(readPresence({ present: [true, false] }, 2)).toEqual([true, false])
    expect(readPresence({ present: [true] }, 2)).toBeNull()
    expect(readPresence({ present: ['oui', false] }, 2)).toBeNull()
    expect(readPresence(null, 0)).toBeNull()
  })
})

describe('the words of the panel', () => {
  it('says what was resumed, set aside as already sent, or already in the queue', () => {
    expect(triageNotes({ resumed: [{ name: 'OVNIs S01E02.mkv', received: 25 * MB }], alreadySent: ['OVNIs S01E01.mkv'], queued: [] })).toEqual([
      'Envoi interrompu repris tout seul : « OVNIs S01E02.mkv », à partir des 25 Mo déjà reçus par le NAS.',
      'Déjà envoyé, écarté : « OVNIs S01E01.mkv » est déjà sur le NAS à sa destination.',
    ])
    expect(triageNotes({
      resumed: [{ name: 'a.mkv', received: 1 }, { name: 'b.mkv', received: 1 }],
      alreadySent: ['c.mkv', 'd.mkv'],
      queued: ['e.mkv'],
    })).toEqual([
      '2 envois interrompus repris tout seuls, à partir de ce que le NAS a déjà reçu : « a.mkv », « b.mkv ».',
      '2 fichiers déjà envoyés, écartés : ils sont déjà sur le NAS à leur destination (« c.mkv », « d.mkv »).',
      'Déjà dans la file d\'envoi : « e.mkv ».',
    ])
    expect(triageNotes({ resumed: [], alreadySent: [], queued: [] })).toEqual([])
  })
})
