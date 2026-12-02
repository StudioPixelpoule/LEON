/**
 * Playback positions: one row per (media, user), strictly personal.
 *
 * Every function takes the user id of the verified session (requireAuth).
 * Never pass an id received from the client: the routes ignore it.
 *
 * The routes use the service-role client (RLS bypassed), so every query here
 * MUST filter on user_id. Row-level security only lets a signed-in user reach
 * their own rows; the anonymous key gets nothing.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

/** Past this share of the duration, the media counts as watched. */
export const COMPLETION_THRESHOLD = 0.95

const UNIQUE_VIOLATION = '23505'

export type PlaybackMediaType = 'movie' | 'episode'

export interface PositionInput {
  mediaId: string
  /** Position in seconds. */
  time: number
  /** Total duration in seconds, when known. */
  duration: number | null
  mediaType: PlaybackMediaType
}

export interface StoredPosition {
  position: number
  duration: number | null
  updated_at: string | null
  media_type: string | null
}

export type PositionAction = 'completed' | 'deleted' | 'saved'

export function isMediaId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export function isPosition(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export function toMediaType(value: unknown): PlaybackMediaType {
  return value === 'episode' ? 'episode' : 'movie'
}

function toStoredDuration(duration: number | null): number | null {
  return duration != null && duration > 0 ? Math.floor(duration) : null
}

/** What a reported position means: media finished, position reset, or position to keep. */
export function resolvePositionAction(time: number, duration: number | null): PositionAction {
  if (duration != null && duration > 0 && time >= duration * COMPLETION_THRESHOLD) return 'completed'
  if (time === 0) return 'deleted'
  return 'saved'
}

export async function getPosition(
  supabase: SupabaseClient,
  userId: string,
  mediaId: string
): Promise<StoredPosition | null> {
  const { data, error } = await supabase
    .from('playback_positions')
    .select('position, duration, updated_at, media_type')
    .eq('media_id', mediaId)
    .eq('user_id', userId)
    .maybeSingle()

  if (error) throw error
  return (data as StoredPosition | null) ?? null
}

/**
 * Insert first, update on conflict: avoids the race of a separate
 * select-then-write. The unique index is on (media_id, user_id).
 */
export async function savePosition(
  supabase: SupabaseClient,
  userId: string,
  input: PositionInput
): Promise<void> {
  const now = new Date().toISOString()
  const values = {
    media_type: input.mediaType,
    position: Math.floor(input.time),
    duration: toStoredDuration(input.duration),
    updated_at: now,
  }

  const { error: insertError } = await supabase
    .from('playback_positions')
    .insert({ media_id: input.mediaId, user_id: userId, ...values })

  if (!insertError) return
  if (insertError.code !== UNIQUE_VIOLATION) throw insertError

  const { error: updateError } = await supabase
    .from('playback_positions')
    .update(values)
    .eq('media_id', input.mediaId)
    .eq('user_id', userId)

  if (updateError) throw updateError
}

/** Deletes the user's position for a media. Returns the number of rows deleted. */
export async function deletePosition(
  supabase: SupabaseClient,
  userId: string,
  mediaId: string
): Promise<number> {
  const { error, count } = await supabase
    .from('playback_positions')
    .delete({ count: 'exact' })
    .eq('media_id', mediaId)
    .eq('user_id', userId)

  if (error) throw error
  return count ?? 0
}

export async function recordWatchHistory(
  supabase: SupabaseClient,
  userId: string,
  entry: { mediaId: string; mediaType: string; watchDuration: number | null; completed: boolean }
): Promise<void> {
  // Best effort, as before: a failed history line must not block the position update.
  const { error } = await supabase.from('watch_history').insert({
    user_id: userId,
    media_id: entry.mediaId,
    media_type: entry.mediaType,
    watch_duration: entry.watchDuration,
    completed: entry.completed,
  })
  if (error) console.error('[DB] Watch history insert failed:', error.message)
}

/**
 * Applies a position reported by the player, the same way for every route:
 * finished media -> one history line and the position is cleared; position 0
 * -> cleared; anything else -> saved.
 */
export async function applyReportedPosition(
  supabase: SupabaseClient,
  userId: string,
  input: PositionInput
): Promise<PositionAction> {
  const action = resolvePositionAction(input.time, input.duration)

  if (action === 'completed') {
    await recordWatchHistory(supabase, userId, {
      mediaId: input.mediaId,
      mediaType: input.mediaType,
      watchDuration: Math.round(input.time),
      completed: true,
    })
    await deletePosition(supabase, userId, input.mediaId)
    return action
  }

  if (action === 'deleted') {
    await deletePosition(supabase, userId, input.mediaId)
    return action
  }

  await savePosition(supabase, userId, input)
  return action
}
