/**
 * Dates as Lionel reads them: Toronto time, in French (« le 16 décembre 2026
 * à 14 h 32 »). Pure.
 */

export const TORONTO_TIME_ZONE = 'America/Toronto'

const dateFormatter = new Intl.DateTimeFormat('fr-FR', {
  timeZone: TORONTO_TIME_ZONE,
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

const timeFormatter = new Intl.DateTimeFormat('fr-FR', {
  timeZone: TORONTO_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** « 14 h 32 » */
export function torontoTime(at: Date): string {
  const parts = timeFormatter.formatToParts(at)
  const hour = parts.find((part) => part.type === 'hour')?.value ?? '00'
  const minute = parts.find((part) => part.type === 'minute')?.value ?? '00'
  return `${hour} h ${minute}`
}

/** « 16 décembre 2026 » */
export function torontoDate(at: Date): string {
  return dateFormatter.format(at)
}

/** « le 16 décembre 2026 à 14 h 32 » */
export function torontoDateTime(at: Date): string {
  return `le ${torontoDate(at)} à ${torontoTime(at)}`
}
