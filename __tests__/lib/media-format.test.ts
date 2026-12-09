/**
 * FRONT-3: texts shared by the featured film and the poster cards.
 * FRONT-4: the synopsis' first sentence, shared with the film and series sheets.
 */
import { describe, it, expect } from 'vitest'
import { formatEpisodeLabel, formatRating, formatRemaining, splitLeadSentence } from '@/lib/media-format'

describe('formatRating', () => {
  it('keeps one decimal with a French comma', () => {
    expect(formatRating(6.967)).toBe('7,0')
    expect(formatRating(8.25)).toBe('8,3')
    expect(formatRating(10)).toBe('10,0')
  })
})

describe('formatRemaining', () => {
  it('counts the minutes left, rounded, at least one', () => {
    expect(formatRemaining(600, 3120)).toBe('reste 42 min')
    expect(formatRemaining(3590, 3600)).toBe('reste 1 min')
  })

  it('writes hours and two-digit minutes from one hour on', () => {
    expect(formatRemaining(0, 3600)).toBe('reste 1 h 00')
    expect(formatRemaining(600, 6000)).toBe('reste 1 h 30')
    expect(formatRemaining(0, 7500)).toBe('reste 2 h 05')
  })

  it('says nothing when the duration is unknown or the title is over', () => {
    expect(formatRemaining(600, null)).toBeNull()
    expect(formatRemaining(600, 0)).toBeNull()
    expect(formatRemaining(3600, 3600)).toBeNull()
  })
})

describe('formatEpisodeLabel', () => {
  it('reads « Série, S1 É3 »', () => {
    expect(formatEpisodeLabel('La Série', 1, 3)).toBe('La Série, S1 É3')
  })
})

describe('splitLeadSentence', () => {
  it('splits after the first sentence', () => {
    expect(splitLeadSentence('Paul rejoint les Fremen. Il doit choisir.')).toEqual(['Paul rejoint les Fremen.', 'Il doit choisir.'])
    expect(splitLeadSentence('Qui est-il ? Personne ne le sait…')).toEqual(['Qui est-il ?', 'Personne ne le sait…'])
  })

  it('keeps a single sentence whole', () => {
    expect(splitLeadSentence('Une seule phrase.')).toEqual(['Une seule phrase.', ''])
    expect(splitLeadSentence('Sans point final')).toEqual(['Sans point final', ''])
  })
})
