/**
 * "Générique" of a series (ADMIN-4C): durations typed and shown, seasons
 * read from the series route, lines with what each one inherits, wording,
 * and the requests, identical to those of the former Génériques sub-tab.
 * Pure functions.
 */

import { describe, it, expect } from 'vitest'
import {
  SYSTEM_CREDITS_SECONDS,
  creditsDeleteUrl,
  creditsFieldLabel,
  creditsLines,
  creditsReadUrl,
  creditsRemoveQuestion,
  creditsSaveBody,
  creditsSavedMessage,
  creditsValueText,
  formatCreditsDuration,
  parseCreditsDuration,
  seasonsOf,
  withSetting,
  withoutSetting,
  type CreditsSetting,
} from '@/lib/admin-credits'

function setting(season: number | null, seconds: number): CreditsSetting {
  return { show_name: 'Dark', season_number: season, credits_duration: seconds }
}

describe('durations', () => {
  it.each([
    ['90', 90],
    [' 90 ', 90],
    ['0', 0],
    ['1:30', 90],
    ['01:30', 90],
    ['10:05', 605],
    ['0:45', 45],
  ])('reads %j as %i seconds', (text, seconds) => {
    expect(parseCreditsDuration(text)).toBe(seconds)
  })

  it.each(['', 'une minute', '1:3', '1:60', '-5', '1.5', '1:30:00', '12345'])('refuses %j', (text) => {
    expect(parseCreditsDuration(text)).toBeNull()
  })

  it('writes minutes and seconds', () => {
    expect(formatCreditsDuration(90)).toBe('1:30')
    expect(formatCreditsDuration(45)).toBe('0:45')
    expect(formatCreditsDuration(605)).toBe('10:05')
    expect(formatCreditsDuration(0)).toBe('0:00')
  })

  it('uses 45 seconds by default, as the player route', () => {
    expect(SYSTEM_CREDITS_SECONDS).toBe(45)
  })
})

describe('seasons', () => {
  it('takes the ready and the pending seasons, once each, in order', () => {
    expect(seasonsOf({ serie: { seasons: [{ season: 2 }, { season: 1 }], pendingSeasons: [{ season: 3 }, { season: 1 }] } })).toEqual([1, 2, 3])
  })

  it('takes the pending seasons of a series still converted (503)', () => {
    expect(seasonsOf({ pendingSeasons: [{ season: 1 }, { season: 2 }] })).toEqual([1, 2])
  })

  it('has none without an answer', () => {
    expect(seasonsOf(null)).toEqual([])
    expect(seasonsOf({})).toEqual([])
  })
})

describe('lines', () => {
  it('starts with the whole series, then each season with what it inherits', () => {
    const lines = creditsLines([setting(null, 90), setting(2, 120)], [1, 2])
    expect(lines.map((line) => [line.label, line.own, line.effective, line.inherited, creditsValueText(line)])).toEqual([
      ['Toute la série', 90, 90, null, '1:30'],
      ['Saison 1', null, 90, 'series', '1:30, comme la série'],
      ['Saison 2', 120, 120, null, '2:00'],
    ])
  })

  it('falls back to the default without a duration for the series', () => {
    const lines = creditsLines([], [1])
    expect(lines.map(creditsValueText)).toEqual(['0:45, par défaut', '0:45, par défaut'])
    expect(lines.map((line) => line.inherited)).toEqual(['system', 'system'])
  })

  it('keeps a season that has a duration but no longer any episode, so it can be removed', () => {
    const lines = creditsLines([setting(5, 30)], [1])
    expect(lines.map((line) => line.label)).toEqual(['Toute la série', 'Saison 1', 'Saison 5'])
  })

  it('names the field of each line', () => {
    expect(creditsFieldLabel({ season: null })).toBe('Durée du générique pour toute la série')
    expect(creditsFieldLabel({ season: 2 })).toBe('Durée du générique pour la saison 2')
  })
})

describe('wording', () => {
  it('asks before removing, saying what comes back', () => {
    expect(creditsRemoveQuestion({ season: 2 }, 90)).toBe('Retirer la durée de la saison 2 ? Elle reprendra celle de la série (1:30).')
    expect(creditsRemoveQuestion({ season: 2 }, null)).toBe('Retirer la durée de la saison 2 ? Elle reprendra 45 secondes, la durée par défaut.')
    expect(creditsRemoveQuestion({ season: null }, 90)).toBe('Retirer la durée de toute la série ? Les saisons sans réglage reprendront 45 secondes.')
  })

  it('confirms a save', () => {
    expect(creditsSavedMessage('Dark', { season: 1 }, 105)).toBe('Dark, saison 1 : 1:45')
    expect(creditsSavedMessage('Dark', { season: null }, 60)).toBe('Dark, toute la série : 1:00')
  })
})

describe('requests (same as the former sub-tab)', () => {
  it('reads the settings of one series', () => {
    expect(creditsReadUrl('Le Bureau des légendes')).toBe('/api/admin/credits-settings?show_name=Le+Bureau+des+l%C3%A9gendes')
  })

  it('saves with the body of the former sub-tab', () => {
    expect(creditsSaveBody('Dark', 2, 90)).toEqual({ show_name: 'Dark', season_number: 2, credits_duration: 90, timing_source: 'manual' })
    expect(creditsSaveBody('Dark', null, 90)).toEqual({ show_name: 'Dark', season_number: null, credits_duration: 90, timing_source: 'manual' })
  })

  it('removes with the parameters of the former sub-tab', () => {
    expect(creditsDeleteUrl('Dark', 2)).toBe('/api/admin/credits-settings?show_name=Dark&season_number=2')
    expect(creditsDeleteUrl('Dark', null)).toBe('/api/admin/credits-settings?show_name=Dark')
  })

  it('replaces the setting saved and drops the one removed', () => {
    const settings = [setting(null, 90), setting(2, 120)]
    expect(withSetting(settings, setting(2, 60)).map((entry) => [entry.season_number, entry.credits_duration])).toEqual([[null, 90], [2, 60]])
    expect(withSetting(settings, setting(1, 30))).toHaveLength(3)
    expect(withoutSetting(settings, null).map((entry) => entry.season_number)).toEqual([2])
  })
})
