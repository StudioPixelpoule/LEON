/**
 * The first words of the Friday digest (COURRIELS-2c): « Salut Marie, » when
 * the person's display name looks like a first name, « Salut, » otherwise.
 * Pure.
 *
 * A display name looks like a first name when it is one word or two, made of
 * letters only (accents, hyphen and apostrophe allowed), with no @ and no
 * digit: « Marie », « Jean-Pierre », « Marie Dupont ». The greeting keeps the
 * first word only (« Marie Dupont » → « Marie »), with a capital when the
 * name was typed all in lower case (« marie » → « Marie »). Anything else
 * (an address, « lionel42 », « Le salon de Marie ») greets without a name:
 * better no name than a wrong one.
 */

/** A word of a first name: letters, with inner hyphens or apostrophes (« Jean-Pierre », « N'Golo »). */
const NAME_WORD = /^\p{L}+(?:['’-]\p{L}+)*$/u
/** Longer than this is not a first name. */
const MAX_NAME_LENGTH = 40

/** « jean-pierre » → « Jean-Pierre »; a name with any capital is kept as typed. */
function capitalized(word: string): string {
  if (word !== word.toLocaleLowerCase('fr-FR')) return word
  return word.replace(/(^|['’-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toLocaleUpperCase('fr-FR'))
}

/** The first name to greet with, or null when the display name does not look like one. */
export function greetingName(displayName: string | null | undefined): string | null {
  const text = (displayName ?? '').normalize('NFC').trim().replace(/\s+/g, ' ')
  if (!text || text.length > MAX_NAME_LENGTH || /[@\d]/.test(text)) return null
  const words = text.split(' ')
  if (words.length > 2 || !words.every((word) => NAME_WORD.test(word))) return null
  return capitalized(words[0])
}

/** « Salut Marie, » or « Salut, ». */
export function greeting(displayName: string | null | undefined): string {
  const name = greetingName(displayName)
  return name ? `Salut ${name},` : 'Salut,'
}
