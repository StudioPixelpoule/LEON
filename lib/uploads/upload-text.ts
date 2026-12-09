/**
 * Words of the upload screen (TÉLÉVERSEMENT-2): the state of a line of the
 * queue, its figures, and the indicator in the column of the admin shell.
 */

import { formatRemaining, formatSpeed, percentOf } from './prepare'
import { secondsUntil, type QueueItem } from './queue'

/** State of a line, as shown at its right */
export function statusText(item: QueueItem, now: number): string {
  switch (item.status) {
    case 'waiting':
      return 'En attente'
    case 'sending':
      return 'Envoi'
    case 'paused':
      return 'En pause'
    case 'retrying':
      return `Nouvel essai dans ${secondsUntil(item.retryAt, now)} s`
    case 'done':
      return 'Terminé'
    case 'refused':
      return 'Refusé'
    case 'cancelling':
      return 'Annulation…'
  }
}

/** « 43 % · 3,2 Mo/s · environ 12 min restantes », while a file is being sent */
export function progressText(item: QueueItem): string {
  const parts = [`${percentOf(item.received, item.size)} %`]
  if (item.status === 'sending' && item.bytesPerSecond !== null && item.bytesPerSecond > 0) {
    parts.push(formatSpeed(item.bytesPerSecond))
    const left = formatRemaining((item.size - item.received) / item.bytesPerSecond)
    if (left) parts.push(left === 'moins d\'une minute' ? 'moins d\'une minute restante' : `environ ${left} restantes`)
  }
  return parts.join(' · ')
}

/**
 * The indicator in the column of the admin shell: « Envoi 2 sur 5, 43 % »
 * while a file is sent, the wait before a new try, the pause, or what came
 * out of it once nothing is left to send. Null with an empty queue.
 */
export function indicatorText(items: readonly QueueItem[], now: number): string | null {
  if (items.length === 0) return null
  const activeIndex = items.findIndex((item) => item.status === 'sending' || item.status === 'retrying')
  if (activeIndex >= 0) {
    const active = items[activeIndex]
    if (active.status === 'retrying') return `Envoi en attente, nouvel essai dans ${secondsUntil(active.retryAt, now)} s`
    const percent = percentOf(active.received, active.size)
    return items.length === 1 ? `Envoi en cours, ${percent} %` : `Envoi ${activeIndex + 1} sur ${items.length}, ${percent} %`
  }
  if (items.some((item) => item.status === 'cancelling')) return 'Annulation en cours'
  if (items.some((item) => item.status === 'waiting')) return 'Envoi en attente'
  const paused = items.filter((item) => item.status === 'paused').length
  if (paused > 0) return paused === 1 ? 'Envoi en pause' : `${paused} envois en pause`
  const done = items.filter((item) => item.status === 'done').length
  const refused = items.filter((item) => item.status === 'refused').length
  const parts: string[] = []
  if (done > 0) parts.push(done === 1 ? '1 envoi terminé' : `${done} envois terminés`)
  if (refused > 0) {
    const noun = done > 0 ? '' : refused === 1 ? 'envoi ' : 'envois '
    parts.push(refused === 1 ? `1 ${noun}refusé` : `${refused} ${noun}refusés`)
  }
  return parts.join(', ')
}

/** The small indicator in the header of the site (TÉLÉVERSEMENT-4) */
export interface HeaderIndicator {
  /** A few characters: « 43 % », « 2/7 · 43 % », « En pause » */
  short: string
  /** Whole sentence for screen readers and the tooltip, as in the shell of the admin */
  label: string
  /** Percentage of the file being sent, null when none is */
  percent: number | null
  /** Nothing moves: paused or waiting */
  still: boolean
}

/**
 * The indicator of the header, only while something is under way or paused;
 * null once every file is arrived or refused (the panel says how it ended).
 */
export function headerIndicator(items: readonly QueueItem[], now: number): HeaderIndicator | null {
  const open = items.filter((item) => item.status !== 'done' && item.status !== 'refused')
  if (open.length === 0) return null
  const label = indicatorText(items, now) ?? ''
  const activeIndex = items.findIndex((item) => item.status === 'sending' || item.status === 'retrying')
  if (activeIndex >= 0) {
    const percent = percentOf(items[activeIndex].received, items[activeIndex].size)
    const short = items.length > 1 ? `${activeIndex + 1}/${items.length} · ${percent} %` : `${percent} %`
    return { short, label, percent, still: false }
  }
  if (open.some((item) => item.status === 'cancelling')) return { short: 'Annulation…', label, percent: null, still: false }
  if (open.some((item) => item.status === 'waiting')) return { short: 'En attente', label, percent: null, still: true }
  return { short: 'En pause', label, percent: null, still: true }
}
