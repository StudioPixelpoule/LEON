-- DISPONIBLE-1: when a film or an episode became watchable in LEON.
--
-- NOT APPLIED by the session that wrote it: the orchestration applies it with
-- Lionel's agreement. Until then LEON works as before: « Derniers ajouts »
-- and the Friday digest go by created_at, writes of the time are skipped, and
-- one warning is logged (lib/availability-store.ts). LEON looks for the
-- column again every 10 minutes: no restart is needed after applying it.
--
-- available_at   empty by default. Written by LEON's server when the title
--                becomes watchable (is_transcoded becomes true: end of a
--                conversion, finished folder found by the synchronisation,
--                import of a file already converted). Kept by a reconversion
--                of a title that was already watchable. Emptied, with
--                is_transcoded, when its converted folder is removed; written
--                again when it is watchable again. The titles already
--                watchable are filled by LEON itself after the migration, from
--                the end of their conversion read on disk, else created_at
--                (lib/availability-backfill.ts): nothing is filled here.
--
-- Access, following MÉNAGE-4: no new function, no trigger, no new policy and
-- nothing granted. The columns fall under the existing rules of media and
-- episodes; only LEON's server, with the service-role key, writes them.

alter table public.media add column if not exists available_at timestamptz;
alter table public.episodes add column if not exists available_at timestamptz;

comment on column public.media.available_at is
  'When the film became watchable in LEON (DISPONIBLE-1); empty while it is not watchable';
comment on column public.episodes.available_at is
  'When the episode became watchable in LEON (DISPONIBLE-1); empty while it is not watchable';

-- « Derniers ajouts » of Films: watchable films, latest available first
create index if not exists idx_media_available_at
  on public.media (available_at desc nulls last, created_at desc)
  where is_transcoded = true;

-- « Récemment ajoutées » of Séries: latest available episode of each series
create index if not exists idx_episodes_series_available_at
  on public.episodes (series_id, available_at desc nulls last)
  where is_transcoded = true;

-- What is left to fill: read at start-up and at each 5-minute synchronisation
create index if not exists idx_media_available_at_missing
  on public.media (id)
  where is_transcoded = true and available_at is null;
create index if not exists idx_episodes_available_at_missing
  on public.episodes (id)
  where is_transcoded = true and available_at is null;
