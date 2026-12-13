/**
 * The display name rule of the "Paramètres" page (lib/account-settings.ts).
 */

import { describe, it, expect } from 'vitest'
import { checkDisplayName } from '@/lib/account-settings'

describe('checkDisplayName', () => {
  it('removes the spaces around and reduces the runs of spaces inside', () => {
    expect(checkDisplayName('  Marie   Curie ')).toEqual({ ok: true, name: 'Marie Curie' })
  })

  it('turns line breaks and tabs into single spaces', () => {
    expect(checkDisplayName('Marie\n\tCurie')).toEqual({ ok: true, name: 'Marie Curie' })
  })

  it.each(['', '   ', '\n', undefined, null, 12])('refuses %j', (value) => {
    expect(checkDisplayName(value)).toEqual({ ok: false, error: 'Saisissez un nom.' })
  })

  it('accepts 40 characters and refuses 41', () => {
    expect(checkDisplayName('a'.repeat(40)).ok).toBe(true)
    expect(checkDisplayName('a'.repeat(41))).toEqual({ ok: false, error: 'Le nom ne peut pas dépasser 40 caractères.' })
  })

  it('counts an accented letter or an emoji once', () => {
    expect(checkDisplayName('é'.repeat(40)).ok).toBe(true)
    expect(checkDisplayName('🎬'.repeat(40)).ok).toBe(true)
    expect(checkDisplayName('🎬'.repeat(41)).ok).toBe(false)
  })

  it('counts the length once the spaces are removed', () => {
    expect(checkDisplayName(`   ${'a'.repeat(40)}   `).ok).toBe(true)
  })
})
