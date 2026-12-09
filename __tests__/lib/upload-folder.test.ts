/**
 * A whole folder given to the upload screen (TÉLÉVERSEMENT-3,
 * lib/uploads/folder.ts): what is kept and what is ignored, the reading of a
 * dropped folder down to its sub-folders, the files of a folder chosen with
 * « Choisir un dossier », and the season and series read from the path.
 */

import { describe, it, expect } from 'vitest'
import {
  NO_IGNORED,
  classifyFile,
  classifyPath,
  folderLabel,
  guessFromPath,
  ignoredText,
  readChosenFolder,
  readDrop,
  readEntries,
  seasonFolderOf,
  type EntryLike,
} from '@/lib/uploads/folder'

// ─── Stand-ins for the entries of a drop ────────────────────────────────────

interface FakeFile {
  name: string
  webkitRelativePath?: string
}

type Tree = { [name: string]: Tree | null }

/** Entries of a dropped item, built from a tree (null: a file); `opened` records each file opened */
function entryOf(name: string, node: Tree | null, parent: string, opened: string[], batch = 2): EntryLike<FakeFile> {
  const fullPath = `${parent}/${name}`
  if (node === null) {
    return {
      isFile: true,
      isDirectory: false,
      name,
      fullPath,
      file: (success) => {
        opened.push(fullPath)
        success({ name })
      },
    }
  }
  return {
    isFile: false,
    isDirectory: true,
    name,
    fullPath,
    createReader: () => {
      // Like Chrome, by batches, then an empty batch at the end
      const children = Object.entries(node).map(([childName, child]) => entryOf(childName, child, fullPath, opened, batch))
      let position = 0
      return {
        readEntries: (success) => {
          const next = children.slice(position, position + batch)
          position += next.length
          setTimeout(() => success(next), 0)
        },
      }
    },
  }
}

const SERIES: Tree = {
  'Kaamelott': {
    'Saison 2': {
      'Kaamelott S02E10.mkv': null,
      'Kaamelott S02E02.mkv': null,
      'Kaamelott S02E01.mkv': null,
      'Kaamelott S02E01.fr.srt': null,
      '._Kaamelott S02E01.mkv': null,
      '.DS_Store': null,
      '@eaDir': { 'Kaamelott S02E01.mkv': { 'SYNOPHOTO_THUMB_M.jpg': null } },
    },
    'Saison 1': {
      'Episode 1.MP4': null,
      'poster.jpg': null,
      'notes.nfo': null,
    },
    'cover.png': null,
    '.cache': { 'big.mkv': null },
  },
}

describe('kept or ignored', () => {
  it('keeps the extensions the server accepts, whatever their case', () => {
    expect(classifyFile('Kaamelott S01E01.mkv')).toBe('video')
    expect(classifyFile('Episode 1.MP4')).toBe('video')
    expect(classifyFile('film.m4v')).toBe('video')
    expect(classifyFile('film.wmv')).toBe('other')
  })

  it('ignores hidden files, the « ._* » of macOS, subtitles and images', () => {
    expect(classifyFile('.DS_Store')).toBe('hidden')
    expect(classifyFile('._Kaamelott S01E01.mkv')).toBe('hidden')
    expect(classifyFile('Thumbs.db')).toBe('hidden')
    expect(classifyFile('Kaamelott S01E01.fr.srt')).toBe('subtitle')
    expect(classifyFile('Kaamelott S01E01.ASS')).toBe('subtitle')
    expect(classifyFile('poster.jpg')).toBe('image')
    expect(classifyFile('notes.nfo')).toBe('other')
  })

  it('skips the files of hidden folders and of @eaDir, without counting them', () => {
    expect(classifyPath('Kaamelott/@eaDir/Kaamelott S01E01.mkv')).toBeNull()
    expect(classifyPath('Kaamelott/.leon-uploads/x.mkv')).toBeNull()
    expect(classifyPath('#recycle/x.mkv')).toBeNull()
    expect(classifyPath('Kaamelott/Saison 1/E01.mkv')).toBe('video')
  })

  it('says how many files were ignored, and which', () => {
    expect(ignoredText(NO_IGNORED)).toBeNull()
    expect(ignoredText({ subtitles: 1, images: 0, hidden: 0, others: 0 })).toBe('1 fichier ignoré : 1 sous-titre.')
    expect(ignoredText({ subtitles: 2, images: 1, hidden: 3, others: 2 }))
      .toBe('8 fichiers ignorés : 2 sous-titres, 1 image, 3 fichiers cachés, 2 autres.')
  })
})

describe('a dropped folder', () => {
  it('is read down to its sub-folders, batch after batch; only the videos are opened', async () => {
    const opened: string[] = []
    const content = await readEntries([entryOf('Kaamelott', SERIES.Kaamelott, '', opened)])

    expect(content.folders).toBe(1)
    expect(content.loose).toEqual([])
    expect(content.videos.map((video) => video.relativePath).sort()).toEqual([
      'Kaamelott/Saison 1/Episode 1.MP4',
      'Kaamelott/Saison 2/Kaamelott S02E01.mkv',
      'Kaamelott/Saison 2/Kaamelott S02E02.mkv',
      'Kaamelott/Saison 2/Kaamelott S02E10.mkv',
    ])
    expect(content.videos.find((video) => video.relativePath.endsWith('E10.mkv'))?.file).toEqual({ name: 'Kaamelott S02E10.mkv' })
    expect(content.ignored).toEqual({ subtitles: 1, images: 2, hidden: 2, others: 1 })
    // Neither the thumbnails of @eaDir nor the hidden folder were opened
    expect(opened.some((path) => path.includes('@eaDir') || path.includes('.cache'))).toBe(false)
    expect(opened).toHaveLength(4)
  })

  it('keeps a file dropped beside a folder as a loose file, as before', async () => {
    const opened: string[] = []
    const content = await readEntries([
      entryOf('Dune (2021).mkv', null, '', opened),
      entryOf('Saison 1', { 'E01.mkv': null }, '', opened),
    ])
    expect(content.loose).toEqual([{ name: 'Dune (2021).mkv' }])
    expect(content.videos.map((video) => video.relativePath)).toEqual(['Saison 1/E01.mkv'])
    expect(content.folders).toBe(1)
  })

  it('takes the entries while the drop runs, then reads them', async () => {
    const opened: string[] = []
    const root = entryOf('Saison 1', { 'E01.mkv': null }, '', opened)
    let taken = 0
    const transfer = {
      items: [{ kind: 'file', webkitGetAsEntry: () => { taken += 1; return root } }],
      files: [] as unknown as FileList,
    }
    const reading = readDrop(transfer)
    // Taken at once, before the first await of the reading
    expect(taken).toBe(1)
    const content = await reading
    expect(content.videos.map((video) => video.relativePath)).toEqual(['Saison 1/E01.mkv'])
  })

  it('falls back on the files alone in a browser without entries', async () => {
    const files = [new File(['x'], 'Dune.mkv')]
    const content = await readDrop({ items: [{ kind: 'file' }], files })
    expect(content.loose.map((file) => file.name)).toEqual(['Dune.mkv'])
    expect(content.folders).toBe(0)
  })

  it('fails when a folder cannot be read', async () => {
    const broken: EntryLike<FakeFile> = {
      isFile: false,
      isDirectory: true,
      name: 'Saison 1',
      fullPath: '/Saison 1',
      createReader: () => ({ readEntries: (_success, failure) => failure?.(new Error('NotReadableError')) }),
    }
    await expect(readEntries([broken])).rejects.toThrow('NotReadableError')
  })
})

describe('a folder chosen with « Choisir un dossier »', () => {
  it('sorts out every file the browser lists, with its path', () => {
    const files: FakeFile[] = [
      { name: 'Kaamelott S02E01.mkv', webkitRelativePath: 'Kaamelott/Saison 2/Kaamelott S02E01.mkv' },
      { name: 'Kaamelott S02E01.srt', webkitRelativePath: 'Kaamelott/Saison 2/Kaamelott S02E01.srt' },
      { name: '.DS_Store', webkitRelativePath: 'Kaamelott/.DS_Store' },
      { name: 'SYNOPHOTO_THUMB_M.jpg', webkitRelativePath: 'Kaamelott/Saison 2/@eaDir/Kaamelott S02E01.mkv/SYNOPHOTO_THUMB_M.jpg' },
      { name: 'Episode 1.mkv', webkitRelativePath: 'Kaamelott/Saison 1/Episode 1.mkv' },
    ]
    const content = readChosenFolder(files)
    expect(content.folders).toBe(1)
    expect(content.videos.map((video) => video.relativePath)).toEqual([
      'Kaamelott/Saison 2/Kaamelott S02E01.mkv',
      'Kaamelott/Saison 1/Episode 1.mkv',
    ])
    expect(content.ignored).toEqual({ subtitles: 1, images: 0, hidden: 1, others: 0 })
  })
})

describe('what the path says', () => {
  it('reads « Saison 2 », « Season 02 », « S02 » and the NAS\'s « Kaamelott S02 »', () => {
    expect(seasonFolderOf('Saison 2')).toEqual({ season: 2, series: null })
    expect(seasonFolderOf('Season 02')).toEqual({ season: 2, series: null })
    expect(seasonFolderOf('S02')).toEqual({ season: 2, series: null })
    expect(seasonFolderOf('saison.3')).toEqual({ season: 3, series: null })
    expect(seasonFolderOf('Saison 1 (2005)')).toEqual({ season: 1, series: null })
    expect(seasonFolderOf('Saison 0')).toEqual({ season: 0, series: null })
    expect(seasonFolderOf('Kaamelott S02')).toEqual({ season: 2, series: 'Kaamelott' })
    expect(seasonFolderOf('The.Office.US.Season.3')).toEqual({ season: 3, series: 'The Office US' })
    expect(seasonFolderOf('Le Bureau des légendes - Saison 4')).toEqual({ season: 4, series: 'Le Bureau des légendes' })
  })

  it('does not take any name ending with a number for a season', () => {
    expect(seasonFolderOf('Apollo 13')).toBeNull()
    expect(seasonFolderOf('Mars 2')).toBeNull()
    expect(seasonFolderOf('Les 4400')).toBeNull()
    expect(seasonFolderOf('Kaamelott')).toBeNull()
    expect(seasonFolderOf('Saison 123')).toBeNull()
  })

  it('takes the season of the closest season folder and the series from the folder above it', () => {
    expect(guessFromPath('Kaamelott/Saison 2/Episode 3.mkv')).toEqual({ season: 2, series: 'Kaamelott' })
    expect(guessFromPath('Séries/Kaamelott/Season 02/Extras/E3.mkv')).toEqual({ season: 2, series: 'Kaamelott' })
    expect(guessFromPath('Saison 2/Episode 3.mkv')).toEqual({ season: 2, series: null })
    expect(guessFromPath('Kaamelott S02/E3.mkv')).toEqual({ season: 2, series: 'Kaamelott' })
    expect(guessFromPath('The_Office/S03/E3.mkv')).toEqual({ season: 3, series: 'The Office' })
  })

  it('writes the folders above a file for a person', () => {
    expect(folderLabel('Kaamelott/Saison 2/E3.mkv')).toBe('Kaamelott / Saison 2')
    expect(folderLabel('E3.mkv')).toBe('')
  })

  it('without a season folder, gives the folder holding the file as the series, and nothing for a file alone', () => {
    expect(guessFromPath('Kaamelott/S01E01.mkv')).toEqual({ season: null, series: 'Kaamelott' })
    expect(guessFromPath('Kaamelott S01E01.mkv')).toEqual({ season: null, series: null })
  })
})
