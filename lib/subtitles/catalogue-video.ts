/**
 * Where /api/subtitles/fetch may write a subtitle file (SOUS-TITRES-SÛRS).
 *
 * The route keeps a downloaded subtitle next to the video, as a cache. It may
 * only write next to a video that:
 * - belongs to the catalogue: a film (`media.pcloud_fileid`) or an episode
 *   (`episodes.filepath`), found by the exact path, under any of its Unicode
 *   forms (see lib/unicode-forms.ts);
 * - lies in the films folder or the series folder (PCLOUD_LOCAL_PATH,
 *   PCLOUD_SERIES_PATH), never under /Volumes nor /tmp, even if a setting
 *   points there;
 * - exists on disk as a regular file.
 *
 * The path the caller sends is only a key to look the video up: every path
 * used afterwards is the one stored in the catalogue, as found on disk. The
 * name of the subtitle file is built here, from the video name and a known
 * language code, never from the request.
 */

import path from 'path'
import { stat } from 'fs/promises'
import { validateMediaPath } from '@/lib/path-validator'
import { unicodeForms } from '@/lib/unicode-forms'

type Environment = Readonly<Record<string, string | undefined>>

/** Default folders, as on the NAS (Dockerfile, docker-compose.nas.yml). */
const DEFAULT_FILMS_DIR = '/leon/media/films'
const DEFAULT_SERIES_DIR = '/leon/media/series'

/** Folders where a subtitle is never written, whatever the settings say. */
const FORBIDDEN_ROOTS = ['/Volumes', '/tmp']

/** Language codes a subtitle file may carry in its name (the route's list). */
const SUBTITLE_LANGS = new Set(['fr', 'en', 'es', 'de', 'it', 'pt', 'nl', 'ja', 'ko', 'zh'])

function isUnder(target: string, root: string): boolean {
  const resolvedTarget = path.resolve(target)
  const resolvedRoot = path.resolve(root)
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(resolvedRoot + path.sep)
}

/** The films and series folders, without any folder under /Volumes or /tmp. */
export function subtitleRoots(env: Environment = process.env): string[] {
  const configured = [
    env.PCLOUD_LOCAL_PATH?.trim() || DEFAULT_FILMS_DIR,
    env.PCLOUD_SERIES_PATH?.trim() || DEFAULT_SERIES_DIR,
  ]
  return configured.filter(root =>
    path.isAbsolute(root) && !FORBIDDEN_ROOTS.some(forbidden => isUnder(root, forbidden))
  )
}

/** The part of the Supabase client used here: two exact lookups by path. */
export interface CatalogueVideoClient {
  from(table: 'media' | 'episodes'): {
    select(columns: string): {
      in(column: string, values: string[]): {
        limit(count: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>
      }
    }
  }
}

export type CatalogueVideoLookup =
  | { ok: true; videoPath: string; kind: 'film' | 'episode' }
  | { ok: false; reason: 'forbidden' | 'not-in-catalogue' | 'missing' }

/**
 * Find the video a subtitle may be written next to.
 *
 * `requested` is the path sent by the player. It is refused before any
 * database read when it lies outside `roots`. Then it must match a film or an
 * episode exactly, and the stored path must itself lie in `roots` and be a
 * file on disk.
 */
export async function findCatalogueVideo(
  client: CatalogueVideoClient,
  requested: string,
  roots: string[] = subtitleRoots(),
): Promise<CatalogueVideoLookup> {
  if (roots.length === 0) return { ok: false, reason: 'forbidden' }

  const checked = validateMediaPath(requested, { allowedRoots: roots, checkDisk: false })
  if (!checked.valid) return { ok: false, reason: 'forbidden' }

  const forms = unicodeForms(requested)
  const [films, episodes] = await Promise.all([
    client.from('media').select('pcloud_fileid').in('pcloud_fileid', forms).limit(1),
    client.from('episodes').select('filepath').in('filepath', forms).limit(1),
  ])
  if (films.error) throw new Error(films.error.message)
  if (episodes.error) throw new Error(episodes.error.message)

  const film = (films.data ?? []) as Array<{ pcloud_fileid?: string | null }>
  const episode = (episodes.data ?? []) as Array<{ filepath?: string | null }>
  const stored = film[0]?.pcloud_fileid
    ? { value: film[0].pcloud_fileid, kind: 'film' as const }
    : episode[0]?.filepath
      ? { value: episode[0].filepath, kind: 'episode' as const }
      : null
  if (!stored) return { ok: false, reason: 'not-in-catalogue' }

  // The stored path goes through the same checks, and is looked up on disk
  // under each of its Unicode forms (the form that exists is returned).
  const onDisk = validateMediaPath(stored.value, { allowedRoots: roots, requireExists: true })
  if (!onDisk.valid || !onDisk.normalized) {
    return { ok: false, reason: onDisk.error === 'Fichier non trouvé' ? 'missing' : 'forbidden' }
  }

  const info = await stat(onDisk.normalized).catch(() => null)
  if (!info?.isFile()) return { ok: false, reason: 'missing' }

  return { ok: true, videoPath: onDisk.normalized, kind: stored.kind }
}

/**
 * The subtitle file kept next to a video: « <video name>.<lang>.srt », or
 * « <video name>.<lang>.forced.srt ». Null for an unknown language, or when
 * the result would not be a direct neighbour of the video.
 */
export function subtitleCachePath(videoPath: string, lang: string, forced: boolean): string | null {
  if (!SUBTITLE_LANGS.has(lang)) return null
  const videoDir = path.dirname(path.resolve(videoPath))
  const videoName = path.basename(videoPath, path.extname(videoPath))
  const fileName = `${videoName}.${lang}${forced ? '.forced' : ''}.srt`
  const target = path.resolve(videoDir, fileName)
  return path.dirname(target) === videoDir && path.basename(target) === fileName ? target : null
}
