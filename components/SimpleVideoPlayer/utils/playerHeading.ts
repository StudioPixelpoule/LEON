/**
 * Line shown at the top of the video player.
 *
 * - a film: its title alone;
 * - an episode: « Série · S1 É3 · Titre de l'épisode ». The series sheet hands
 *   the episode as « S1E3 · Titre » (subtitle prop); only its code is spelled
 *   out here, the sheet itself is left as it is.
 */

/** « S1E3 » at the start of the episode line, as built by components/SeriesModal */
const EPISODE_CODE = /^S(\d+)E(\d+)\b/

export function playerHeading(
  title: string | undefined,
  subtitle: string | undefined,
  mediaType: 'movie' | 'episode',
): string {
  if (mediaType !== 'episode' || !subtitle) return title ?? ''
  const episode = subtitle.replace(EPISODE_CODE, 'S$1 É$2')
  return title ? `${title} · ${episode}` : episode
}
