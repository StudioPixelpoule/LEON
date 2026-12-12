/**
 * Extrait l'ID vidéo YouTube depuis n'importe quel format d'URL.
 * Supporte: youtube.com/watch?v=XXX, youtu.be/XXX, youtube.com/embed/XXX
 */
export function extractYoutubeId(url: string): string | null {
  const patterns = [
    /[?&]v=([^&]+)/,
    /youtu\.be\/([^?&]+)/,
    /youtube\.com\/embed\/([^?&]+)/,
  ]

  for (const pattern of patterns) {
    const match = url.match(pattern)
    if (match?.[1]) return match[1]
  }

  return null
}

/** Shape of a YouTube trailer: the frame keeps it, so the picture is never stretched */
const TRAILER_RATIO = 16 / 9

/**
 * Height of the band YouTube draws its own things in, at the top (channel
 * name, title, "Watch later") and at the bottom (logo, bar). Pushed out of
 * the visible area. YouTube enlarges these on a big player, hence a share
 * of the height above a floor.
 */
export const TRAILER_CROP_MIN_PX = 80
export const TRAILER_CROP_SHARE = 0.08

export interface TrailerFrameSize {
  width: number
  height: number
}

/**
 * Size of the YouTube frame for a visible area of `width` x `height`: 16/9,
 * centred, at least as large as the area (no black band on any side), and
 * taller than it by a crop band above and below, which overflow: hidden cuts.
 */
export function trailerFrameSize(width: number, height: number): TrailerFrameSize {
  const coverHeight = Math.max(height, width / TRAILER_RATIO)
  const crop = Math.max(TRAILER_CROP_MIN_PX, coverHeight * TRAILER_CROP_SHARE)
  const frameHeight = Math.max(height + 2 * crop, width / TRAILER_RATIO)
  return {
    width: Math.ceil(frameHeight * TRAILER_RATIO),
    height: Math.ceil(frameHeight),
  }
}
