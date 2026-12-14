/**
 * Tests critiques : validation des chemins de fichiers
 * Vérifie la protection contre le path traversal
 */

import { describe, it, expect } from 'vitest'
import { validateMediaPath, isPathAllowed } from '@/lib/path-validator'

describe('validateMediaPath', () => {
  // Chemins valides
  it('accepte un chemin valide dans /leon/media', () => {
    const result = validateMediaPath('/leon/media/films/film.mkv')
    expect(result.valid).toBe(true)
    expect(result.normalized).toBeDefined()
  })

  it('accepte un chemin valide dans /leon/transcoded', () => {
    const result = validateMediaPath('/leon/transcoded/output.mp4')
    expect(result.valid).toBe(true)
  })

  // Retired roots (SOUS-TITRES-SÛRS): no route receives such a path
  it.each([
    '/tmp/leon-hls/segment.ts',
    '/tmp/leon-audio-remux/remuxed.mp4',
    '/Volumes/NAS/films/film.mkv',
  ])('refuse %s (racine retirée)', (target) => {
    const result = validateMediaPath(target)
    expect(result.valid).toBe(false)
    expect(result.error).toContain('non autorisé')
  })

  // Path traversal
  it('bloque le path traversal avec ..', () => {
    const result = validateMediaPath('/leon/media/../../etc/passwd')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('path traversal')
  })

  it('bloque le path traversal en milieu de chemin', () => {
    const result = validateMediaPath('/leon/media/films/../../../etc/shadow')
    expect(result.valid).toBe(false)
  })

  it('bloque les chemins hors racines autorisées', () => {
    const result = validateMediaPath('/etc/passwd')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('non autorisé')
  })

  it('bloque /usr/bin', () => {
    const result = validateMediaPath('/usr/bin/test')
    expect(result.valid).toBe(false)
  })

  // Entrées invalides
  it('bloque null', () => {
    const result = validateMediaPath(null)
    expect(result.valid).toBe(false)
    expect(result.error).toContain('manquant')
  })

  it('bloque undefined', () => {
    const result = validateMediaPath(undefined)
    expect(result.valid).toBe(false)
  })

  it('bloque chaîne vide', () => {
    const result = validateMediaPath('')
    expect(result.valid).toBe(false)
  })

  // Caractères dangereux
  it('bloque les null bytes', () => {
    const result = validateMediaPath('/leon/media/film\0.mkv')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('non autorisés')
  })

  it('bloque les backticks (command substitution)', () => {
    const result = validateMediaPath('/leon/media/`rm -rf /`.mkv')
    expect(result.valid).toBe(false)
  })

  it('bloque la substitution de commande $()', () => {
    const result = validateMediaPath('/leon/media/$(whoami).mkv')
    expect(result.valid).toBe(false)
  })

  // Chemins avec caractères Unicode normaux (doivent passer)
  it('accepte les caractères accentués', () => {
    const result = validateMediaPath('/leon/media/films/Le Fabuleux Destin d\'Amélie Poulain.mkv')
    expect(result.valid).toBe(true)
  })
})

// Two dots inside a file name are not a parent folder (the Bobby case)
describe('validateMediaPath: ".." inside a file name', () => {
  // "Le Rêve de Bobby..mkv" as stored on the NAS: decomposed accent (NFD)
  const BOBBY_NFD = '/leon/media/films/Le Re\u0302ve de Bobby..mkv'

  it.each([
    '/leon/media/films/Asteroid.City..mkv',
    '/leon/media/films/west side story..mkv',
    '/leon/media/series/Six feet under/Six feet under S02/S02E04.Le.Rapatriement.De.M..Mossback.avi',
    '/leon/media/series/Kaamelott/Kaamelott S03/Kaamelott.S03E025.La_Nuit_du_Nomade..mkv',
    BOBBY_NFD,
    BOBBY_NFD.normalize('NFC'),
    '/leon/media/films/...mkv',
    '/leon/media/films/..film.mkv',
    '/leon/media/films/film...mkv',
    '/leon/media/films/Un..dossier../film.mkv',
    '/leon/transcoded/Asteroid.City./playlist.m3u8',
  ])('accepte %s', (target) => {
    const result = validateMediaPath(target, { checkDisk: false })
    expect(result.valid).toBe(true)
    expect(result.normalized).toBe(target)
  })

  it.each([
    '/leon/media/films/../../etc/passwd',
    '/leon/media/films/..',
    '/leon/media/films/../',
    '/leon/media/..',
    '/leon/media/films/../films/film.mkv',
    '/leon/media/films/Asteroid.City..mkv/../../../etc/passwd',
    '../x',
    '..',
    '../leon/media/films/film.mkv',
    'leon/../../etc/passwd',
    '/leon/media/films/..\\..\\etc\\passwd',
    '/leon/media/films\\..\\..\\..\\etc\\passwd',
    '/leon/media/films/..\\',
  ])('refuse le dossier parent : %s', (target) => {
    const result = validateMediaPath(target, { checkDisk: false })
    expect(result.valid).toBe(false)
    expect(result.error).toContain('path traversal')
  })

  it.each([
    '/leon/media/films/..%2f',
    '/leon/media/films/..%2F',
    '/leon/media/films/..%2f..%2f..%2fetc%2fpasswd',
    '/leon/media/films/..%5c..%5cetc',
    '/leon/media/films/%2e%2e/%2e%2e/etc/passwd',
    '/leon/media/films/%2E%2E%2F%2E%2E%2Fetc',
    '/leon/media/films/.%2e/x',
    '/leon/media/films%2f..%2f..%2fetc%2fpasswd',
  ])('refuse un séparateur ou un point encodé : %s', (target) => {
    const result = validateMediaPath(target, { checkDisk: false })
    expect(result.valid).toBe(false)
    expect(result.error).toContain('path traversal')
  })

  it.each([
    ['null byte', '/leon/media/films/Asteroid.City..mkv\0'],
    ['line break', '/leon/media/films/Asteroid.City..mkv\n/etc/passwd'],
    ['carriage return', '/leon/media/films/Asteroid\r.City..mkv'],
    ['command substitution', '/leon/media/films/$(id)..mkv'],
    ['backtick', '/leon/media/films/`id`..mkv'],
    ['shell character', '/leon/media/films/a..mkv|cat'],
  ])('garde les autres protections (%s)', (_label, target) => {
    const result = validateMediaPath(target, { checkDisk: false })
    expect(result.valid).toBe(false)
    expect(result.error).toContain('non autorisés')
  })

  it.each([
    '/leon/media..mkv',
    '/leon/media../films/film.mkv',
    '/leon/..media/film.mkv',
    '/etc/passwd..mkv',
  ])('refuse un nom à deux points hors des racines : %s', (target) => {
    const result = validateMediaPath(target, { checkDisk: false })
    expect(result.valid).toBe(false)
    expect(result.error).toContain('non autorisé')
  })

  it('ne sort jamais des racines, quel que soit le chemin accepté', () => {
    const attempts = [
      '/leon/media/films/Asteroid.City..mkv',
      '/leon/media/series/Six feet under/Six feet under S02/S02E04.Le.Rapatriement.De.M..Mossback.avi',
      '/leon/media/films/./Asteroid.City..mkv',
      '/leon/media//films///west side story..mkv',
      '/leon/media/films/...',
      '/leon/media/films/....',
      '/leon/transcoded/series/S02E04.Le.Rapatriement.De.M..Mossback',
    ]
    for (const target of attempts) {
      const result = validateMediaPath(target, { checkDisk: false })
      expect(result.valid).toBe(true)
      const normalized = result.normalized ?? ''
      expect(normalized.startsWith('/leon/media/') || normalized.startsWith('/leon/transcoded/')).toBe(true)
      expect(normalized.split('/')).not.toContain('..')
    }
  })
})

describe('isPathAllowed', () => {
  it('retourne true pour chemin valide', () => {
    expect(isPathAllowed('/leon/media/films/test.mp4')).toBe(true)
  })

  it('retourne false pour chemin interdit', () => {
    expect(isPathAllowed('/etc/passwd')).toBe(false)
  })
})
