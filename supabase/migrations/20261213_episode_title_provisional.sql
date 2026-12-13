-- TITRES-ÉPISODES (decision of 2026-12-13 in DECISIONS.md): provisional
-- episode titles.
--
-- NOT APPLIED by the session that wrote it: the orchestration applies it to
-- LEON-test first, then to the production just before the merge. Until then
-- the import still works (the mark is left out, one warning in the logs) and
-- the daily refresh does nothing (one warning in the logs).
--
-- episodes.title_provisional
--   false  the title is final: French from TMDB, or written by somebody
--   true   no French title yet on TMDB: the title shown is the English one,
--          or the one of the series' original language, or « Épisode N ».
--          LEON's refresh (lib/episode-titles/refresh.ts, NAS only, once a
--          day) takes the French title as soon as TMDB has one, then sets
--          false. It only ever writes rows that are still true.
--
-- Backfill of the existing rows, no language being known for them: a generic
-- title (« Épisode N », « Episode N », with or without spaces, whatever the
-- case: the rule of lib/episode-titles/rule.ts) counts as provisional, any
-- other title as French.
--
-- Access: unchanged. The column follows the grants and policies of the table
-- (MÉNAGE-4: only LEON's server, with the service-role key, writes the
-- catalogue). No new function, no trigger.

alter table public.episodes
  add column if not exists title_provisional boolean not null default false;

comment on column public.episodes.title_provisional is
  'True while TMDB has no French title for the episode (TITRES-ÉPISODES): LEON looks again once a day.';

update public.episodes
set title_provisional = true
where title_provisional = false
  and title ~* '^[[:space:] ]*[ÉéEe]́?pisode[[:space:] ]*[0-9]+[[:space:] ]*$';

-- The refresh reads only these rows
create index if not exists episodes_title_provisional_idx
  on public.episodes (series_id)
  where title_provisional;
