/**
 * Limits of the removal of films whose file disappeared (ADMIN-6D).
 */

import { describe, it, expect, vi } from 'vitest'
import { MISSING_FILMS_LIMIT, filmFileExists, folderRefusal, thresholdRefusal } from '@/lib/missing-films-guard'

describe('thresholdRefusal', () => {
  it('lets through nothing missing, and a few films out of many', () => {
    expect(thresholdRefusal(0, 0)).toBeNull()
    expect(thresholdRefusal(0, 522)).toBeNull()
    expect(thresholdRefusal(2, 522)).toBeNull()
    expect(thresholdRefusal(MISSING_FILMS_LIMIT.count, 522)).toBeNull()
  })

  it('refuses more than 25 films', () => {
    const refusal = thresholdRefusal(26, 522)
    expect(refusal?.reason).toBe('threshold')
    expect(refusal?.message).toBe(
      "26 films semblent disparus sur 522 films vérifiés, plus que la limite de sécurité (10 % du catalogue ou 25 films) : " +
      "rien n'est retiré. Vérifiez que le dossier des films est bien accessible sur le NAS, puis réessayez."
    )
  })

  it('refuses more than 10 % of a small catalogue', () => {
    expect(thresholdRefusal(1, 10)).toBeNull()
    expect(thresholdRefusal(2, 10)?.reason).toBe('threshold')
    expect(thresholdRefusal(1, 1)?.message).toContain('1 film semble disparu sur 1 film vérifié')
  })
})

describe('folderRefusal', () => {
  it('refuses an unreadable folder', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const refusal = await folderRefusal('/films', async () => { throw new Error('EIO') })
    expect(refusal?.reason).toBe('folder')
    expect(refusal?.message).toContain('illisible')
  })

  it('refuses a folder with nothing but system entries', async () => {
    const refusal = await folderRefusal('/films', async () => ['.DS_Store', '@eaDir'])
    expect(refusal?.message).toContain('vide')
  })

  it('accepts a folder with films', async () => {
    expect(await folderRefusal('/films', async () => ['@eaDir', 'Dune.mkv'])).toBeNull()
  })
})

describe('filmFileExists', () => {
  it('finds the file under either writing of its accents', async () => {
    const onDisk = new Set(['/films/Kiki la petite sorcière.mkv'.normalize('NFD')])
    const access = async (path: string) => { if (!onDisk.has(path)) throw new Error('ENOENT') }
    expect(await filmFileExists('/films/Kiki la petite sorcière.mkv'.normalize('NFC'), access)).toBe(true)
    expect(await filmFileExists('/films/Heat.mkv', access)).toBe(false)
  })
})
