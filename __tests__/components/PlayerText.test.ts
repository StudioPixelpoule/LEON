/**
 * Words of the video player's bars (FRONT-5): the line at the top, and the
 * remaining time at the end of the progress bar.
 */

import { describe, it, expect } from 'vitest'
import { playerHeading } from '@/components/SimpleVideoPlayer/utils/playerHeading'
import { formatRemaining, formatTime } from '@/components/SimpleVideoPlayer/utils/timeUtils'

describe('playerHeading', () => {
  it('a film: its title alone, even with the « Film · année » line of the sheet', () => {
    expect(playerHeading('Inception', 'Film · 2010', 'movie')).toBe('Inception')
  })

  it('an episode: « Série · S1 É3 · Titre »', () => {
    expect(playerHeading('OVNI(s)', 'S1E3 · Le Gepan', 'episode')).toBe('OVNI(s) · S1 É3 · Le Gepan')
  })

  it('an episode without a title, two-digit numbers', () => {
    expect(playerHeading('Kaamelott', 'S12E10', 'episode')).toBe('Kaamelott · S12 É10')
  })

  it('only the code at the start is spelled out', () => {
    expect(playerHeading('Série', 'S1E2 · Retour en S3E4', 'episode')).toBe('Série · S1 É2 · Retour en S3E4')
  })

  it('no series title: the episode line alone; no title at all: empty', () => {
    expect(playerHeading(undefined, 'S1E1 · Pilote', 'episode')).toBe('S1 É1 · Pilote')
    expect(playerHeading(undefined, undefined, 'movie')).toBe('')
  })
})

describe('formatRemaining', () => {
  it('the time left after a minus sign as wide as the digits', () => {
    expect(formatRemaining(34, 90)).toBe('\u22120:56')
    expect(formatRemaining(10, 7330)).toBe('\u22122:02:00')
  })

  it('never below zero', () => {
    expect(formatRemaining(95, 90)).toBe('\u22120:00')
  })

  it('« 0:00 » while the duration is unknown', () => {
    expect(formatRemaining(12, 0)).toBe('0:00')
    expect(formatRemaining(12, Number.NaN)).toBe('0:00')
    expect(formatRemaining(12, Number.POSITIVE_INFINITY)).toBe('0:00')
  })

  it('the elapsed time keeps its format', () => {
    expect(formatTime(34)).toBe('0:34')
    expect(formatTime(3725)).toBe('1:02:05')
  })
})
