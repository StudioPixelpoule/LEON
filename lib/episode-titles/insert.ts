/**
 * Insertion of a new episode with the provisional mark of its title
 * (TITRES-ÉPISODES).
 *
 * The column title_provisional comes with the migration
 * 20261213_episode_title_provisional. Should the code run before it is
 * applied, the episode is still imported, without the mark, and the logs say
 * so: a missing column must never stop an import.
 */

import type { createSupabaseAdmin } from '@/lib/supabase'

type Admin = ReturnType<typeof createSupabaseAdmin>

/** Undefined column, from PostgreSQL or from PostgREST's schema cache. */
export function isMissingTitleColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  if (error.code === '42703' || error.code === 'PGRST204') return true
  return Boolean(error.message?.includes('title_provisional'))
}

export async function insertEpisode(
  supabase: Admin,
  row: Record<string, unknown>
): Promise<{ error: { message: string } | null }> {
  const { error } = await supabase.from('episodes').insert(row)
  if (!error || !('title_provisional' in row) || !isMissingTitleColumn(error)) return { error }
  console.warn('[DB] episodes.title_provisional missing (migration 20261213_episode_title_provisional not applied): episode imported without it')
  const { title_provisional: _ignored, ...withoutMark } = row
  const retry = await supabase.from('episodes').insert(withoutMark)
  return { error: retry.error }
}
