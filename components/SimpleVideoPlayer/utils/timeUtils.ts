/**
 * Utilitaires de formatage temporel pour le lecteur vidéo
 */

/** Formate un temps en secondes en chaîne lisible (H:MM:SS ou M:SS) */
export function formatTime(time: number): string {
  if (!isFinite(time) || time < 0) return '0:00'
  
  const hours = Math.floor(time / 3600)
  const minutes = Math.floor((time % 3600) / 60)
  const seconds = Math.floor(time % 60)
  
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
  }
  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

/**
 * Time left before the end, after a minus sign (« −1:02:03 »). « 0:00 » while
 * the duration is not known yet.
 */
export function formatRemaining(currentTime: number, duration: number): string {
  if (!isFinite(duration) || duration <= 0) return '0:00'
  const left = Math.max(0, duration - (isFinite(currentTime) ? currentTime : 0))
  // U+2212 MINUS SIGN: as wide as the digits, unlike the hyphen
  return `−${formatTime(left)}`
}
