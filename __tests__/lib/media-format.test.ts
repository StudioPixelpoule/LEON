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
  it('sets the first sentence apart', () => {
    expect(splitLeadSentence('Paul rejoint les Fremen. Il doit choisir.')).toEqual(['Paul rejoint les Fremen.', 'Il doit choisir.'])
    expect(splitLeadSentence('Qui est vraiment cet homme ? Personne ne le sait…'))
      .toEqual(['Qui est vraiment cet homme ?', 'Personne ne le sait…'])
  })

  it('takes a date with the sentence that follows it', () => {
    expect(splitLeadSentence('1978. Un ingénieur spatial voit son rêve partir en fumée. Il est muté au GEPAN.'))
      .toEqual(['1978. Un ingénieur spatial voit son rêve partir en fumée.', 'Il est muté au GEPAN.'])
  })

  it('does not stop at an abbreviation or a short first sentence', () => {
    expect(splitLeadSentence('M. Smith arrive dans une petite ville. Rien ne s\'y passe comme prévu.'))
      .toEqual(['M. Smith arrive dans une petite ville.', 'Rien ne s\'y passe comme prévu.'])
    expect(splitLeadSentence('Paris, 1940. La ville est occupée depuis un mois. Une résistante entre en scène.'))
      .toEqual(['Paris, 1940. La ville est occupée depuis un mois.', 'Une résistante entre en scène.'])
  })

  it('sets nothing apart when nothing follows the lead', () => {
    expect(splitLeadSentence('Une seule phrase, sans rien derrière.')).toEqual(['', 'Une seule phrase, sans rien derrière.'])
    expect(splitLeadSentence('Sans aucun point final')).toEqual(['', 'Sans aucun point final'])
    // The short first sentence takes the only other one: nothing left after it
    expect(splitLeadSentence('2049. Le monde a changé.')).toEqual(['', '2049. Le monde a changé.'])
  })
})
