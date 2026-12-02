-- Playback positions: one row per media AND per user.
--
-- Already applied in production on 2026-12-01 (Supabase migration
-- "drop_playback_positions_media_id_media_type_unique"). This file only makes
-- the repository reflect production; running it again is harmless.
--
-- The UNIQUE (media_id, media_type) constraint allowed a single position per
-- title for all users: only the first viewer of a title had their position
-- saved. Uniqueness per (media_id, user) stays enforced by the unique index
-- idx_playback_positions_media_user.

ALTER TABLE public.playback_positions
  DROP CONSTRAINT IF EXISTS playback_positions_media_id_media_type_key;
