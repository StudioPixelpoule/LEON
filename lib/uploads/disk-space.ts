/**
 * Free space of a volume, for the upload (lib/uploads/store.ts).
 * Kept apart so that tests can simulate a full disk.
 */

import { statfs } from 'fs/promises'

/** Bytes an unprivileged process may still write on the volume holding `dir` */
export async function freeBytes(dir: string): Promise<number> {
  const stats = await statfs(dir)
  return stats.bavail * stats.bsize
}
