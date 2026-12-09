/**
 * Limits of the upload protocol (TÉLÉVERSEMENT, lib/uploads/store.ts).
 */

import { MIN_FILE_SIZE } from '@/lib/watcher/types'

/**
 * Largest chunk one PUT may carry: 25 MiB. Cloudflare refuses a request
 * body above 100 MB and cuts a request after about 100 s; 25 MiB passes
 * both with room to spare on a slow connection. Next.js 14 also holds the
 * body of a request that crosses the middleware in memory: one chunk at a
 * time per upload keeps that small.
 */
export const UPLOAD_CHUNK_SIZE = 25 * 1024 * 1024

/**
 * Free space that must remain on the volume once the file is there: 20 GiB.
 * The transcoder writes its output next to the films, and a full NAS
 * stops everything (playback included).
 */
export const UPLOAD_FREE_SPACE_MARGIN = 20 * 1024 * 1024 * 1024

/** An upload with no activity for longer than this is erased: 48 hours */
export const UPLOAD_STALE_AFTER_MS = 48 * 60 * 60 * 1000

/**
 * Smallest file accepted: the watcher ignores any video under this size
 * (taken for an incomplete copy), so a smaller file would never be imported.
 */
export const UPLOAD_MIN_FILE_SIZE = MIN_FILE_SIZE

/** Largest file accepted: 500 GiB, far above any film, a guard against nonsense */
export const UPLOAD_MAX_FILE_SIZE = 500 * 1024 * 1024 * 1024

/** Longest file or series name, in characters (and never above 255 bytes on disk) */
export const UPLOAD_MAX_NAME_LENGTH = 200
export const UPLOAD_MAX_SERIES_NAME_LENGTH = 100

/** Most files one request of POST /api/admin/uploads/present may ask about (a whole series, with room) */
export const UPLOAD_PRESENCE_MAX_FILES = 500
