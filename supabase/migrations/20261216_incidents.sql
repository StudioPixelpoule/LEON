-- ALERTES-1: what LEON remembers of the error messages a member sees, and of
-- the versions of LEON it announced to Lionel by email.
--
-- NOT APPLIED by the session that wrote it: the orchestration applies it to
-- LEON-test, then to production after the code is online. Until then LEON
-- notes nothing (one warning in the logs) and sends no « LEON est à jour »
-- email (lib/incidents/store.ts, lib/incidents/release.ts).
--
-- incidents   one row per error message seen by a member (or refusal of a
--   playback route noted by the server), written by LEON's server only.
--   occurred_at  when it happened
--   day          the day in Toronto (Lionel's), computed here: the email
--                rule is « one email per title and kind of problem a day »
--   kind         the problem, from a closed list (lib/incidents/kinds.ts):
--                playback_start    la lecture ne démarre pas
--                playback_stopped  la lecture s'arrête en cours de route
--                segment_missing   un morceau de la vidéo est introuvable
--                audio_track       la piste de langue ne fonctionne pas
--                subtitles         les sous-titres ne s'affichent pas
--                track_list        la liste des langues ne se charge pas
--                sheet             la fiche d'un titre ne s'affiche pas
--                page              une page de LEON ne s'affiche pas
--                other             un autre message d'erreur
--   source       browser (reported by the page) or server (a playback route
--                refused or failed)
--   media_id     the film, when it is one
--   episode_id, series_id   the episode and its series, when it is one
--   title_label  the readable title at the time (« Dune », « Kaamelott
--                (S1E3) »): it stays when the title is renamed or removed
--   title_key    « film:<id> », « episode:<id> » or '' (no title): the key of
--                the email rule. A plain column, not computed from the ids,
--                so that removing a film (ids set to null) never changes it
--   user_id      the member concerned, when there is one
--   detail       a short technical detail (500 characters at most)
--   emailed_at   when the email of this row was sent; at most one emailed row
--                per day, kind and title (unique index below), which is how
--                two incidents at the same instant never send two emails
--   resolved_at  « réglé le », set by Lionel from the admin (ALERTES-3)
--
-- release_announcements   the versions of LEON seen at start-up on the NAS.
--   The newest row is « the last version announced ». A row is written once
--   the « LEON est à jour » email left, or without an email the very first
--   time (no previous version known). A separate table rather than rows of
--   incidents: another shape, another life (never « réglée »), and the list
--   of ALERTES-3 must not see it.
--
-- Access, following SÉCURITÉ-BASE: RLS on, no policy, nothing granted to the
-- anonymous key nor to signed-in people. Only LEON's server, with the
-- service-role key, reads and writes. No function, no trigger.

create table if not exists public.incidents (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  day date not null default ((now() at time zone 'America/Toronto')::date),
  kind text not null
    check (kind in ('playback_start', 'playback_stopped', 'segment_missing', 'audio_track',
                    'subtitles', 'track_list', 'sheet', 'page', 'other')),
  source text not null check (source in ('browser', 'server')),
  media_id uuid references public.media (id) on delete set null,
  episode_id uuid references public.episodes (id) on delete set null,
  series_id uuid references public.series (id) on delete set null,
  title_label text check (title_label is null or char_length(title_label) between 1 and 300),
  title_key text not null default ''
    check (title_key = '' or title_key ~ '^(film|episode):[0-9a-f-]{36}$'),
  user_id uuid references auth.users (id) on delete set null,
  detail text check (detail is null or char_length(detail) <= 500),
  emailed_at timestamptz,
  resolved_at timestamptz,
  constraint incidents_one_title_check check (media_id is null or episode_id is null)
);

comment on table public.incidents is
  'Error messages seen by members and playback refusals, one email per title, kind and day (ALERTES-1). Server only.';

-- The email rule: at most one emailed row per day, kind and title
create unique index if not exists incidents_one_email_a_day_idx
  on public.incidents (day, kind, title_key) where emailed_at is not null;

-- Grouping: how many times today for this title and kind
create index if not exists incidents_day_kind_title_idx
  on public.incidents (day, kind, title_key);

-- The list of what is not settled yet (ALERTES-3), newest first
create index if not exists incidents_unresolved_idx
  on public.incidents (occurred_at desc) where resolved_at is null;

-- Foreign keys: removing a title or an account stays quick
create index if not exists incidents_user_idx on public.incidents (user_id) where user_id is not null;
create index if not exists incidents_media_idx on public.incidents (media_id) where media_id is not null;
create index if not exists incidents_episode_idx on public.incidents (episode_id) where episode_id is not null;
create index if not exists incidents_series_idx on public.incidents (series_id) where series_id is not null;

create table if not exists public.release_announcements (
  id bigint generated always as identity primary key,
  version text not null check (version ~ '^[0-9a-f]{7,40}$'),
  previous_version text check (previous_version is null or previous_version ~ '^[0-9a-f]{7,40}$'),
  recorded_at timestamptz not null default now(),
  emailed_at timestamptz
);

comment on table public.release_announcements is
  'Versions of LEON seen at start-up on the NAS; the newest is the last one announced by email (ALERTES-1). Server only.';

create index if not exists release_announcements_recorded_idx
  on public.release_announcements (recorded_at desc);

alter table public.incidents enable row level security;
alter table public.release_announcements enable row level security;

-- No policy: neither the anonymous key nor a signed-in person can read or write
revoke all on table public.incidents from anon, authenticated;
revoke all on table public.release_announcements from anon, authenticated;
grant all on table public.incidents to service_role;
grant all on table public.release_announcements to service_role;
