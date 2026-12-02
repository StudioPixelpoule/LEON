/**
 * Accented file names: finding the source file and the transcoded folder of a
 * media whatever the Unicode form (NFC or NFD) of its name.
 *
 * A Mac disk (APFS) treats both forms as the same file, so a test on a real
 * disk passes there even when the code is wrong. Most tests here run against
 * a simulated disk that compares names exactly, like Linux does: they prove
 * the same thing on a Mac and on Linux. The last block uses the real disk and
 * is only a proof on a byte-exact file system (Linux).
 */

import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

const disk = vi.hoisted(() => {
  // Read at import time by lib/path-validator.ts and lib/transcoded-dir.ts
  process.env.MEDIA_ROOT = '/leon/media'
  process.env.TRANSCODED_DIR = '/leon/transcoded'
  return {
    /** Paths that exist on the simulated disk, compared exactly. null: use the real disk. */
    entries: new Set<string>() as Set<string> | null,
    /** Every path looked up on disk since the last reset, in order. */
    probes: [] as string[],
  }
})

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>()
  const existsSync = (target: import('fs').PathLike): boolean => {
    const key = String(target)
    disk.probes.push(key)
    return disk.entries ? disk.entries.has(key) : actual.existsSync(target)
  }
  return { ...actual, default: { ...actual, existsSync }, existsSync }
})

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { validateMediaPath } from '@/lib/path-validator'
import { unicodeForms } from '@/lib/unicode-forms'
import { findTranscodedDir, transcodedDirCandidates, defaultTranscodedDir } from '@/lib/transcoded-dir'

// Written with escapes so that no editor can silently change the form
const E_GRAVE_NFC = 'è' // "è" as one character
const E_GRAVE_NFD = 'è' // "e" followed by a combining grave accent

const KIKI_NFC = `/leon/media/films/Kiki la petite sorci${E_GRAVE_NFC}re.mkv`
const KIKI_NFD = `/leon/media/films/Kiki la petite sorci${E_GRAVE_NFD}re.mkv`
/** Folder named by the transcoder from the NFD name: the combining accent became "_". */
const KIKI_DIR_FROM_NFD = '/leon/transcoded/Kiki la petite sorcie_re'
/** Folder named by the transcoder from the NFC name: the accent was kept. */
const KIKI_DIR_FROM_NFC = `/leon/transcoded/Kiki la petite sorci${E_GRAVE_NFC}re`

const EPISODE_NFC = `/leon/media/series/Les Cit${E_GRAVE_NFC}s/Les Cit${E_GRAVE_NFC}s S01E02.mkv`
const EPISODE_NFD = `/leon/media/series/Les Cit${E_GRAVE_NFD}s/Les Cit${E_GRAVE_NFD}s S01E02.mkv`
const EPISODE_DIR_FROM_NFD = '/leon/transcoded/series/Les Cite_s S01E02'
const EPISODE_DIR_FROM_NFC = `/leon/transcoded/series/Les Cit${E_GRAVE_NFC}s S01E02`

const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

function simulateDisk(...paths: string[]): void {
  disk.entries = new Set(paths)
  disk.probes.length = 0
}

beforeEach(() => {
  simulateDisk()
  errorSpy.mockClear()
  warnSpy.mockClear()
})

describe('test fixtures', () => {
  it('really hold two different forms of the same name', () => {
    expect(KIKI_NFC).not.toBe(KIKI_NFD)
    expect(KIKI_NFC.normalize('NFD')).toBe(KIKI_NFD)
    expect(KIKI_NFD.normalize('NFC')).toBe(KIKI_NFC)
  })

  it('run on a simulated disk that tells the two forms apart', () => {
    simulateDisk(KIKI_NFD)
    expect(disk.entries?.has(KIKI_NFD)).toBe(true)
    expect(disk.entries?.has(KIKI_NFC)).toBe(false)
  })
})

describe('unicodeForms', () => {
  it('gives a single form for a plain ASCII value', () => {
    expect(unicodeForms('/leon/media/films/Alien.mkv')).toEqual(['/leon/media/films/Alien.mkv'])
  })

  it('gives the value as received first, then the other form', () => {
    expect(unicodeForms(KIKI_NFD)).toEqual([KIKI_NFD, KIKI_NFC])
    expect(unicodeForms(KIKI_NFC)).toEqual([KIKI_NFC, KIKI_NFD])
  })

  it('keeps a mixed value as received, then NFC, then NFD', () => {
    const mixed = `/leon/media/films/${E_GRAVE_NFC} ${E_GRAVE_NFD}.mkv`
    expect(unicodeForms(mixed)).toEqual([mixed, mixed.normalize('NFC'), mixed.normalize('NFD')])
  })
})

describe('validateMediaPath: source file stored in NFD (copied from a Mac)', () => {
  it('finds it when the path is requested in NFD', () => {
    simulateDisk(KIKI_NFD)
    expect(validateMediaPath(KIKI_NFD, { requireExists: true })).toEqual({ valid: true, normalized: KIKI_NFD })
    expect(validateMediaPath(KIKI_NFD)).toEqual({ valid: true, normalized: KIKI_NFD })
  })

  it('finds it when the path is requested in NFC', () => {
    simulateDisk(KIKI_NFD)
    expect(validateMediaPath(KIKI_NFC, { requireExists: true })).toEqual({ valid: true, normalized: KIKI_NFD })
    expect(validateMediaPath(KIKI_NFC)).toEqual({ valid: true, normalized: KIKI_NFD })
  })
})

describe('validateMediaPath: source file stored in NFC', () => {
  it('finds it when the path is requested in NFC, with a single disk probe', () => {
    simulateDisk(KIKI_NFC)
    expect(validateMediaPath(KIKI_NFC, { requireExists: true })).toEqual({ valid: true, normalized: KIKI_NFC })
    expect(disk.probes).toEqual([KIKI_NFC])
  })

  it('finds it when the path is requested in NFD', () => {
    simulateDisk(KIKI_NFC)
    expect(validateMediaPath(KIKI_NFD, { requireExists: true })).toEqual({ valid: true, normalized: KIKI_NFC })
    expect(validateMediaPath(KIKI_NFD)).toEqual({ valid: true, normalized: KIKI_NFC })
  })
})

describe('validateMediaPath: no form exists on disk', () => {
  it('keeps the previous behaviour: the NFC path, whatever the form requested', () => {
    expect(validateMediaPath(KIKI_NFD)).toEqual({ valid: true, normalized: KIKI_NFC })
    expect(validateMediaPath(KIKI_NFC)).toEqual({ valid: true, normalized: KIKI_NFC })
  })

  it('answers "not found" when the file is required', () => {
    expect(validateMediaPath(KIKI_NFD, { requireExists: true })).toEqual({ valid: false, error: 'Fichier non trouvé' })
    expect(validateMediaPath(KIKI_NFC, { requireExists: true })).toEqual({ valid: false, error: 'Fichier non trouvé' })
  })

  it('probes each form once, as received first', () => {
    validateMediaPath(KIKI_NFD, { requireExists: true })
    expect(disk.probes).toEqual([KIKI_NFD, KIKI_NFC])
  })

  it('probes a plain ASCII path once, as before', () => {
    validateMediaPath('/leon/media/films/Alien.mkv', { requireExists: true })
    expect(disk.probes).toEqual(['/leon/media/films/Alien.mkv'])
  })
})

describe('validateMediaPath: without disk access (HLS playback)', () => {
  it('never touches the disk and returns the path as received', () => {
    simulateDisk(KIKI_NFC)
    expect(validateMediaPath(KIKI_NFD, { checkDisk: false })).toEqual({ valid: true, normalized: KIKI_NFD })
    expect(validateMediaPath(KIKI_NFC, { checkDisk: false })).toEqual({ valid: true, normalized: KIKI_NFC })
    expect(disk.probes).toEqual([])
  })

  it('still applies every security check', () => {
    expect(validateMediaPath(`/leon/media/../etc/${E_GRAVE_NFD}`, { checkDisk: false }).valid).toBe(false)
    expect(validateMediaPath(`/etc/${E_GRAVE_NFD}`, { checkDisk: false }).valid).toBe(false)
    expect(validateMediaPath(`/leon/media/\`${E_GRAVE_NFD}\``, { checkDisk: false }).valid).toBe(false)
  })
})

describe('validateMediaPath: security checks apply to every form', () => {
  const escapes: Array<[string, string]> = [
    ['parent folder, NFC', `/leon/media/films/../../etc/sorci${E_GRAVE_NFC}re`],
    ['parent folder, NFD', `/leon/media/films/../../etc/sorci${E_GRAVE_NFD}re`],
    ['parent folder after an accented folder, NFC', `/leon/media/${E_GRAVE_NFC}/../../../etc/passwd`],
    ['parent folder after an accented folder, NFD', `/leon/media/${E_GRAVE_NFD}/../../../etc/passwd`],
    ['outside the allowed folders, NFC', `/etc/sorci${E_GRAVE_NFC}re`],
    ['outside the allowed folders, NFD', `/etc/sorci${E_GRAVE_NFD}re`],
    ['sibling of an allowed folder, NFC', `/leon/media-${E_GRAVE_NFC}/film.mkv`],
    ['sibling of an allowed folder, NFD', `/leon/media-${E_GRAVE_NFD}/film.mkv`],
    ['null byte, NFC', `/leon/media/sorci${E_GRAVE_NFC}re\0.mkv`],
    ['null byte, NFD', `/leon/media/sorci${E_GRAVE_NFD}re\0.mkv`],
    ['command substitution, NFC', `/leon/media/$(id)${E_GRAVE_NFC}.mkv`],
    ['command substitution, NFD', `/leon/media/$(id)${E_GRAVE_NFD}.mkv`],
  ]

  it.each(escapes)('refuses without touching the disk: %s', (_label, attempt) => {
    // Even if such a path existed, it must never be looked up
    simulateDisk(attempt, attempt.normalize('NFC'), attempt.normalize('NFD'))

    expect(validateMediaPath(attempt).valid).toBe(false)
    expect(validateMediaPath(attempt, { requireExists: true }).valid).toBe(false)
    expect(disk.probes).toEqual([])
  })

  it('refuses a path whose NFC form holds a dangerous character, as before', () => {
    // U+1FEF (Greek varia) becomes a backtick once normalised to NFC
    const attempt = '/leon/media/films/a`b.mkv'
    expect(attempt).not.toContain('`')
    expect(attempt.normalize('NFC')).toContain('`')

    expect(validateMediaPath(attempt).valid).toBe(false)
    expect(disk.probes).toEqual([])
  })

  it('never looks up a form that fails the checks, even when the others pass', () => {
    // U+226E is accepted today; its NFD form is "<" followed by a combining stroke
    const accepted = '/leon/media/films/a≮b.mkv'
    const unsafeForm = accepted.normalize('NFD')
    expect(unsafeForm).toContain('<')
    simulateDisk(unsafeForm)

    expect(validateMediaPath(accepted)).toEqual({ valid: true, normalized: accepted })
    expect(validateMediaPath(accepted, { requireExists: true }).valid).toBe(false)
    expect(disk.probes).not.toContain(unsafeForm)
  })

  it('applies a custom list of allowed folders to every form', () => {
    const options = { allowedRoots: ['/leon/media/films'], requireExists: true }
    const outside = `/leon/media/series/sorci${E_GRAVE_NFD}re.mkv`
    simulateDisk(outside, outside.normalize('NFC'))

    expect(validateMediaPath(outside, options).valid).toBe(false)
    expect(disk.probes).toEqual([])
  })
})

describe('findTranscodedDir: folder named from the NFD name (the Kiki case)', () => {
  it('finds it when the path is requested in NFD, with a single disk probe', () => {
    simulateDisk(KIKI_DIR_FROM_NFD)
    expect(findTranscodedDir(KIKI_NFD)).toBe(KIKI_DIR_FROM_NFD)
    expect(disk.probes).toEqual([KIKI_DIR_FROM_NFD])
  })

  it('finds it when the path is requested in NFC', () => {
    simulateDisk(KIKI_DIR_FROM_NFD)
    expect(findTranscodedDir(KIKI_NFC)).toBe(KIKI_DIR_FROM_NFD)
  })
})

describe('findTranscodedDir: folder named with the composed accent', () => {
  it('finds it when the path is requested in NFC, with a single disk probe', () => {
    simulateDisk(KIKI_DIR_FROM_NFC)
    expect(findTranscodedDir(KIKI_NFC)).toBe(KIKI_DIR_FROM_NFC)
    expect(disk.probes).toEqual([KIKI_DIR_FROM_NFC])
  })

  it('finds it when the path is requested in NFD', () => {
    simulateDisk(KIKI_DIR_FROM_NFC)
    expect(findTranscodedDir(KIKI_NFD)).toBe(KIKI_DIR_FROM_NFC)
  })
})

describe('findTranscodedDir: episode in series/', () => {
  it.each([
    ['folder from the NFD name, requested in NFD', EPISODE_DIR_FROM_NFD, EPISODE_NFD],
    ['folder from the NFD name, requested in NFC', EPISODE_DIR_FROM_NFD, EPISODE_NFC],
    ['folder with the composed accent, requested in NFC', EPISODE_DIR_FROM_NFC, EPISODE_NFC],
    ['folder with the composed accent, requested in NFD', EPISODE_DIR_FROM_NFC, EPISODE_NFD],
  ])('finds it: %s', (_label, folder, requested) => {
    simulateDisk(folder)
    expect(findTranscodedDir(requested)).toBe(folder)
  })
})

describe('findTranscodedDir: order and cost', () => {
  it('tries, for each form, the root folder then series/', () => {
    expect(transcodedDirCandidates(KIKI_NFD)).toEqual([
      KIKI_DIR_FROM_NFD,
      '/leon/transcoded/series/Kiki la petite sorcie_re',
      KIKI_DIR_FROM_NFC,
      `/leon/transcoded/series/Kiki la petite sorci${E_GRAVE_NFC}re`,
    ])
  })

  it('costs what it did before for a name without accent: one probe for a film, two for an episode', () => {
    simulateDisk('/leon/transcoded/Alien')
    expect(findTranscodedDir('/leon/media/films/Alien.mkv')).toBe('/leon/transcoded/Alien')
    expect(disk.probes).toHaveLength(1)

    simulateDisk('/leon/transcoded/series/Show S01E02')
    expect(findTranscodedDir('/leon/media/series/Show/Show S01E02.mkv')).toBe('/leon/transcoded/series/Show S01E02')
    expect(disk.probes).toHaveLength(2)
  })

  it('answers null when no form has a folder, and reports the folder of the path as received', () => {
    expect(findTranscodedDir(KIKI_NFD)).toBeNull()
    expect(disk.probes).toHaveLength(4)
    expect(defaultTranscodedDir(KIKI_NFD)).toBe(KIKI_DIR_FROM_NFD)
    expect(defaultTranscodedDir(KIKI_NFC)).toBe(KIKI_DIR_FROM_NFC)
  })

  it('only keeps a folder that holds the requested marker', () => {
    simulateDisk(KIKI_DIR_FROM_NFC, KIKI_DIR_FROM_NFD, `${KIKI_DIR_FROM_NFD}/.done`)
    expect(findTranscodedDir(KIKI_NFC, { marker: '.done' })).toBe(KIKI_DIR_FROM_NFD)
    expect(findTranscodedDir(KIKI_NFC)).toBe(KIKI_DIR_FROM_NFC)

    simulateDisk(KIKI_DIR_FROM_NFD)
    expect(findTranscodedDir(KIKI_NFD, { marker: '.done' })).toBeNull()
  })
})

describe('findTranscodedDir: never leaves the transcoded folder', () => {
  it.each([
    ['parent folder', '/leon/media/films/..'],
    ['parent folder with an extension', '/leon/media/films/...mkv'],
    ['current folder', '/leon/media/films/.'],
    ['empty name', ''],
  ])('tries nothing for: %s', (_label, attempt) => {
    expect(transcodedDirCandidates(attempt)).toEqual([])
    expect(findTranscodedDir(attempt)).toBeNull()
    expect(disk.probes).toEqual([])
  })

  it.each([
    ['NFC', `/leon/media/../../etc/sorci${E_GRAVE_NFC}re/passwd`],
    ['NFD', `/leon/media/../../etc/sorci${E_GRAVE_NFD}re/passwd`],
    ['backslashes, NFD', `..\\..\\sorci${E_GRAVE_NFD}re`],
  ])('only builds direct children of the transcoded folder or of series/: %s', (_label, attempt) => {
    for (const candidate of transcodedDirCandidates(attempt)) {
      const parent = path.dirname(candidate)
      expect(['/leon/transcoded', '/leon/transcoded/series']).toContain(parent)
      expect(path.basename(candidate)).not.toBe('..')
    }
  })
})

/**
 * Real disk. On Linux (GitHub, the NAS) a file stored in NFD is not found
 * under its NFC name: these tests fail there without the fix. On a Mac both
 * names open the same file, so they pass with or without it.
 */
describe('validateMediaPath on the real disk', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'leon-unicode-test-'))
  const fileNfd = path.join(root, `sorci${E_GRAVE_NFD}re.mkv`)
  const fileNfc = path.join(root, `sorci${E_GRAVE_NFC}re.mkv`)
  const options = { allowedRoots: [root], requireExists: true }

  const useRealDisk = (): void => {
    disk.entries = null
    disk.probes.length = 0
  }

  /** True when the disk tells NFC and NFD names apart (Linux). */
  const isByteExactDisk = (): boolean => {
    const probeDir = path.join(root, 'probe')
    mkdirSync(probeDir, { recursive: true })
    writeFileSync(path.join(probeDir, E_GRAVE_NFD), '')
    writeFileSync(path.join(probeDir, E_GRAVE_NFC), '')
    return readdirSync(probeDir).length === 2
  }

  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('opens a file stored in NFD from its NFC path, and from its NFD path', () => {
    useRealDisk()
    mkdirSync(root, { recursive: true })
    writeFileSync(fileNfd, 'stored in NFD')

    for (const requested of [fileNfc, fileNfd]) {
      const result = validateMediaPath(requested, options)
      expect(result.valid).toBe(true)
      expect(readFileSync(result.normalized ?? '', 'utf-8')).toBe('stored in NFD')
    }
    if (isByteExactDisk()) {
      expect(validateMediaPath(fileNfc, options).normalized).toBe(fileNfd)
    }
  })

  it('opens a file stored in NFC from its NFD path, and from its NFC path', () => {
    useRealDisk()
    const dir = path.join(root, 'nfc')
    mkdirSync(dir, { recursive: true })
    const stored = path.join(dir, `sorci${E_GRAVE_NFC}re.mkv`)
    const other = path.join(dir, `sorci${E_GRAVE_NFD}re.mkv`)
    writeFileSync(stored, 'stored in NFC')

    for (const requested of [other, stored]) {
      const result = validateMediaPath(requested, options)
      expect(result.valid).toBe(true)
      expect(readFileSync(result.normalized ?? '', 'utf-8')).toBe('stored in NFC')
    }
    if (isByteExactDisk()) {
      expect(validateMediaPath(other, options).normalized).toBe(stored)
    }
  })
})
