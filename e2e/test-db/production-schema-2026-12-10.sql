-- LEON : structure de la base de production, relevée le 2026-12-10 (lecture seule)
-- et appliquée telle quelle au projet de test LEON-test (fhevztwtgpwyivjmfoih)
-- en trois migrations : baseline_1_tables_from_production,
-- baseline_2_security_from_production, baseline_3_storage_from_production.
-- Empreintes comparées après application : structure identique (17 tables,
-- 3 vues, 3 fonctions, 10 déclencheurs, 87 index, 69 contraintes, 42 règles,
-- droits par table et par colonne, seau custom-posters).
-- Retirées depuis de ce fichier, comme de la base : la table manual_matches et
-- la vue favorites_with_media (migration
-- 20261216_drop_manual_matches_and_favorites_with_media.sql). Le fichier compte
-- donc 16 tables, 2 vues, 9 déclencheurs, 82 index, 66 contraintes, 37 règles.
-- Ajoutées depuis, comme dans la base : les tables incidents et
-- release_announcements (migration 20261216_incidents.sql, ALERTES-1). Le
-- fichier compte donc 18 tables, 92 index, 80 contraintes, 37 règles.
-- Sert à recréer une base de test vide. NE PAS appliquer à la production.
-- Les règles « pour tous » sur media, series, episodes, seasons, etc. sont
-- copiées telles quelles : elles seront resserrées par SÉCURITÉ-BASE.

-- ===== Partie 1 : tables =====
set search_path = public, extensions;

create extension if not exists pg_trgm with schema public;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.profiles (id, username, display_name)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'display_name', split_part(NEW.email, '@', 1))
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- En cas d'erreur, on continue quand même (ne pas bloquer l'inscription)
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_playback_position_timestamp()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$function$;

create table public.downloads (
  id uuid default uuid_generate_v4() not null,
  user_id uuid,
  media_id uuid,
  downloaded_at timestamp with time zone default now(),
  file_size bigint,
  constraint downloads_pkey PRIMARY KEY (id)
);

create table public.email_digest_editions (
  id uuid default gen_random_uuid() not null,
  send_at timestamp with time zone not null,
  status text default 'draft'::text not null,
  adjustments jsonb default '{}'::jsonb not null,
  note text default ''::text not null,
  frozen jsonb,
  recipient_count integer,
  sent_count integer default 0 not null,
  refused_count integer default 0 not null,
  frozen_at timestamp with time zone,
  completed_at timestamp with time zone,
  lock_token uuid,
  locked_until timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint email_digest_editions_send_at_key UNIQUE (send_at),
  constraint email_digest_editions_pkey PRIMARY KEY (id),
  constraint email_digest_editions_adjustments_check CHECK ((jsonb_typeof(adjustments) = 'object'::text)),
  constraint email_digest_editions_frozen_check CHECK (((frozen IS NULL) OR (jsonb_typeof(frozen) = 'object'::text))),
  constraint email_digest_editions_note_check CHECK ((char_length(note) <= 500)),
  constraint email_digest_editions_recipient_count_check CHECK (((recipient_count IS NULL) OR (recipient_count >= 0))),
  constraint email_digest_editions_refused_count_check CHECK ((refused_count >= 0)),
  constraint email_digest_editions_sent_count_check CHECK ((sent_count >= 0)),
  constraint email_digest_editions_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'sending'::text, 'sent'::text, 'nothing_new'::text, 'suspended'::text, 'missed'::text])))
);

create table public.email_digest_deliveries (
  edition_id uuid not null,
  user_id uuid not null,
  status text default 'pending'::text not null,
  reason text,
  resend_id text,
  claimed_at timestamp with time zone,
  finished_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint email_digest_deliveries_pkey PRIMARY KEY (edition_id, user_id),
  constraint email_digest_deliveries_reason_check CHECK (((reason IS NULL) OR (reason ~ '^[a-z_]{1,40}$'::text))),
  constraint email_digest_deliveries_resend_id_check CHECK (((resend_id IS NULL) OR (char_length(resend_id) <= 100))),
  constraint email_digest_deliveries_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'refused'::text, 'skipped'::text])))
);

create table public.email_digest_titles (
  id bigint generated always as identity not null,
  edition_id uuid not null,
  mark text not null,
  kind text not null,
  db_key text not null,
  tmdb_key text,
  created_at timestamp with time zone default now() not null,
  constraint email_digest_titles_edition_id_mark_kind_db_key_key UNIQUE (edition_id, mark, kind, db_key),
  constraint email_digest_titles_pkey PRIMARY KEY (id),
  constraint email_digest_titles_db_key_check CHECK (((char_length(db_key) >= 1) AND (char_length(db_key) <= 200))),
  constraint email_digest_titles_kind_check CHECK ((kind = ANY (ARRAY['film'::text, 'series'::text, 'episode'::text]))),
  constraint email_digest_titles_mark_check CHECK ((mark = ANY (ARRAY['announced'::text, 'discovery'::text, 'removed'::text]))),
  constraint email_digest_titles_tmdb_key_check CHECK (((tmdb_key IS NULL) OR ((char_length(tmdb_key) >= 1) AND (char_length(tmdb_key) <= 100))))
);

create table public.email_preferences (
  user_id uuid not null,
  weekly_digest boolean default true not null,
  unsubscribe_token text default encode(gen_random_bytes(32), 'hex'::text) not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint email_preferences_unsubscribe_token_key UNIQUE (unsubscribe_token),
  constraint email_preferences_pkey PRIMARY KEY (user_id),
  constraint email_preferences_unsubscribe_token_check CHECK ((unsubscribe_token ~ '^[0-9a-f]{64}$'::text))
);

create table public.series (
  id uuid default gen_random_uuid() not null,
  tmdb_id integer,
  title text not null,
  original_title text,
  overview text,
  poster_url text,
  backdrop_url text,
  rating double precision,
  first_air_date text,
  last_air_date text,
  number_of_seasons integer,
  number_of_episodes integer,
  status text,
  genres text[],
  created_by text[],
  networks text[],
  created_at timestamp without time zone default now(),
  updated_at timestamp without time zone default now(),
  local_folder_path text,
  is_miniseries boolean default false,
  trailer_url text,
  constraint series_tmdb_id_key UNIQUE (tmdb_id),
  constraint series_pkey PRIMARY KEY (id)
);

create table public.episodes (
  id uuid default gen_random_uuid() not null,
  series_id uuid,
  tmdb_series_id integer,
  tmdb_episode_id integer,
  season_number integer not null,
  episode_number integer not null,
  title text not null,
  overview text,
  still_url text,
  rating double precision,
  pcloud_fileid text,
  duration integer,
  air_date text,
  created_at timestamp without time zone default now(),
  updated_at timestamp without time zone default now(),
  filepath text,
  runtime integer,
  is_transcoded boolean default true,
  available_at timestamp with time zone,
  constraint episodes_series_id_season_number_episode_number_key UNIQUE (series_id, season_number, episode_number),
  constraint episodes_pkey PRIMARY KEY (id)
);

create table public.favorites (
  id uuid default gen_random_uuid() not null,
  user_id uuid,
  media_id text not null,
  media_type text default 'movie'::text,
  created_at timestamp with time zone default now(),
  constraint favorites_user_id_media_id_media_type_key UNIQUE (user_id, media_id, media_type),
  constraint favorites_pkey PRIMARY KEY (id)
);

create table public.incidents (
  id bigint generated always as identity not null,
  occurred_at timestamp with time zone default now() not null,
  day date default ((now() AT TIME ZONE 'America/Toronto'::text))::date not null,
  kind text not null,
  source text not null,
  media_id uuid,
  episode_id uuid,
  series_id uuid,
  title_label text,
  title_key text default ''::text not null,
  user_id uuid,
  detail text,
  emailed_at timestamp with time zone,
  resolved_at timestamp with time zone,
  constraint incidents_pkey PRIMARY KEY (id),
  constraint incidents_detail_check CHECK (((detail IS NULL) OR (char_length(detail) <= 500))),
  constraint incidents_kind_check CHECK ((kind = ANY (ARRAY['playback_start'::text, 'playback_stopped'::text, 'segment_missing'::text, 'audio_track'::text, 'subtitles'::text, 'track_list'::text, 'sheet'::text, 'page'::text, 'other'::text]))),
  constraint incidents_one_title_check CHECK (((media_id IS NULL) OR (episode_id IS NULL))),
  constraint incidents_source_check CHECK ((source = ANY (ARRAY['browser'::text, 'server'::text]))),
  constraint incidents_title_key_check CHECK (((title_key = ''::text) OR (title_key ~ '^(film|episode):[0-9a-f-]{36}$'::text))),
  constraint incidents_title_label_check CHECK (((title_label IS NULL) OR ((char_length(title_label) >= 1) AND (char_length(title_label) <= 300))))
);

create table public.media (
  id uuid default uuid_generate_v4() not null,
  pcloud_fileid text not null,
  title text not null,
  original_title text,
  year integer,
  duration integer,
  formatted_runtime text,
  file_size text,
  quality text,
  tmdb_id integer,
  poster_url text,
  backdrop_url text,
  overview text,
  genres text[],
  movie_cast jsonb,
  director jsonb,
  rating numeric(3,1),
  vote_count integer,
  tagline text,
  trailer_url text,
  watch_providers jsonb,
  release_date timestamp with time zone,
  subtitles jsonb,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  show_name text,
  number_of_seasons integer,
  number_of_episodes integer,
  media_type text default 'movie'::text,
  credits_start_time integer,
  chapters jsonb,
  credits_timing_source text default 'auto'::text,
  is_transcoded boolean default true,
  available_at timestamp with time zone,
  constraint media_pcloud_fileid_key UNIQUE (pcloud_fileid),
  constraint media_pkey PRIMARY KEY (id),
  constraint media_credits_timing_source_check CHECK ((credits_timing_source = ANY (ARRAY['auto'::text, 'manual'::text, 'chapters'::text])))
);

create table public.media_corrections (
  id uuid default gen_random_uuid() not null,
  media_id uuid,
  old_tmdb_id integer,
  old_poster_url text,
  old_title text,
  new_tmdb_id integer,
  new_poster_url text,
  new_title text,
  correction_reason text,
  source text,
  confidence_before double precision,
  corrected_at timestamp without time zone default now(),
  corrected_by text default 'admin'::text,
  constraint media_corrections_pkey PRIMARY KEY (id)
);

create table public.media_requests (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  tmdb_id integer,
  media_type text,
  title text not null,
  year integer,
  poster_url text,
  comment text,
  status text default 'pending'::text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  matched_kind text,
  matched_id text,
  notify_status text,
  notify_reason text,
  notify_claimed_at timestamp with time zone,
  notified_at timestamp with time zone,
  notify_resend_id text,
  constraint media_requests_pkey PRIMARY KEY (id),
  constraint media_requests_matched_id_check CHECK (((matched_id IS NULL) OR ((char_length(matched_id) >= 1) AND (char_length(matched_id) <= 64)))),
  constraint media_requests_matched_kind_check CHECK (((matched_kind IS NULL) OR (matched_kind = ANY (ARRAY['film'::text, 'series'::text])))),
  constraint media_requests_matched_pair_check CHECK (((matched_kind IS NULL) = (matched_id IS NULL))),
  constraint media_requests_media_type_check CHECK ((media_type = ANY (ARRAY['movie'::text, 'tv'::text]))),
  constraint media_requests_notify_reason_check CHECK (((notify_reason IS NULL) OR (notify_reason ~ '^[a-z_]{1,40}$'::text))),
  constraint media_requests_notify_resend_id_check CHECK (((notify_resend_id IS NULL) OR (char_length(notify_resend_id) <= 100))),
  constraint media_requests_notify_status_check CHECK (((notify_status IS NULL) OR (notify_status = ANY (ARRAY['sending'::text, 'sent'::text, 'refused'::text, 'skipped'::text])))),
  constraint media_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'added'::text, 'rejected'::text])))
);

create table public.playback_positions (
  id uuid default gen_random_uuid() not null,
  media_id text not null,
  media_type text default 'movie'::text not null,
  "position" integer default 0 not null,
  duration integer default 0 not null,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  user_id uuid,
  constraint playback_positions_pkey PRIMARY KEY (id),
  constraint playback_positions_media_type_check CHECK ((media_type = ANY (ARRAY['movie'::text, 'episode'::text])))
);

create table public.profiles (
  id uuid not null,
  username text,
  display_name text,
  created_at timestamp with time zone default now(),
  constraint profiles_username_key UNIQUE (username),
  constraint profiles_pkey PRIMARY KEY (id)
);

create table public.release_announcements (
  id bigint generated always as identity not null,
  version text not null,
  previous_version text,
  recorded_at timestamp with time zone default now() not null,
  emailed_at timestamp with time zone,
  constraint release_announcements_pkey PRIMARY KEY (id),
  constraint release_announcements_previous_version_check CHECK (((previous_version IS NULL) OR (previous_version ~ '^[0-9a-f]{7,40}$'::text))),
  constraint release_announcements_version_check CHECK ((version ~ '^[0-9a-f]{7,40}$'::text))
);

create table public.seasons (
  id uuid default uuid_generate_v4() not null,
  series_id uuid not null,
  season_number integer not null,
  tmdb_season_id integer,
  name text,
  overview text,
  poster_url text,
  air_date date,
  episode_count integer default 0,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  constraint seasons_series_id_season_number_key UNIQUE (series_id, season_number),
  constraint seasons_pkey PRIMARY KEY (id)
);

create table public.series_credits_settings (
  id uuid default uuid_generate_v4() not null,
  show_name text not null,
  season_number integer,
  credits_duration integer default 45 not null,
  timing_source text default 'manual'::text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  constraint series_credits_settings_show_name_season_number_key UNIQUE (show_name, season_number),
  constraint series_credits_settings_pkey PRIMARY KEY (id),
  constraint series_credits_settings_timing_source_check CHECK ((timing_source = ANY (ARRAY['manual'::text, 'auto'::text, 'chapters'::text])))
);

create table public.watch_history (
  id uuid default gen_random_uuid() not null,
  user_id uuid,
  media_id text not null,
  media_type text default 'movie'::text not null,
  watched_at timestamp with time zone default now(),
  watch_duration integer,
  completed boolean default false,
  created_at timestamp with time zone default now(),
  constraint watch_history_pkey PRIMARY KEY (id)
);

alter table public.downloads add constraint downloads_media_id_fkey FOREIGN KEY (media_id) REFERENCES public.media(id) ON DELETE CASCADE;
alter table public.downloads add constraint downloads_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
alter table public.email_digest_deliveries add constraint email_digest_deliveries_edition_id_fkey FOREIGN KEY (edition_id) REFERENCES public.email_digest_editions(id) ON DELETE CASCADE;
alter table public.email_digest_deliveries add constraint email_digest_deliveries_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.email_digest_titles add constraint email_digest_titles_edition_id_fkey FOREIGN KEY (edition_id) REFERENCES public.email_digest_editions(id) ON DELETE CASCADE;
alter table public.email_preferences add constraint email_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.episodes add constraint episodes_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.favorites add constraint favorites_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.incidents add constraint incidents_episode_id_fkey FOREIGN KEY (episode_id) REFERENCES public.episodes(id) ON DELETE SET NULL;
alter table public.incidents add constraint incidents_media_id_fkey FOREIGN KEY (media_id) REFERENCES public.media(id) ON DELETE SET NULL;
alter table public.incidents add constraint incidents_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE SET NULL;
alter table public.incidents add constraint incidents_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
alter table public.media_corrections add constraint media_corrections_media_id_fkey FOREIGN KEY (media_id) REFERENCES public.media(id) ON DELETE CASCADE;
alter table public.media_requests add constraint media_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
alter table public.playback_positions add constraint playback_positions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.profiles add constraint profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.seasons add constraint seasons_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.watch_history add constraint watch_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE INDEX email_digest_deliveries_user_idx ON public.email_digest_deliveries USING btree (user_id);
CREATE INDEX email_digest_titles_edition_idx ON public.email_digest_titles USING btree (edition_id);
CREATE INDEX idx_downloads_downloaded_at ON public.downloads USING btree (downloaded_at DESC);
CREATE INDEX idx_downloads_media_id ON public.downloads USING btree (media_id);
CREATE INDEX idx_downloads_user_id ON public.downloads USING btree (user_id);
CREATE INDEX idx_episodes_available_at_missing ON public.episodes USING btree (id) WHERE ((is_transcoded = true) AND (available_at IS NULL));
CREATE INDEX idx_episodes_filepath ON public.episodes USING btree (filepath) WHERE (filepath IS NOT NULL);
CREATE INDEX idx_episodes_is_transcoded ON public.episodes USING btree (is_transcoded) WHERE (is_transcoded = true);
CREATE INDEX idx_episodes_series ON public.episodes USING btree (series_id);
CREATE INDEX idx_episodes_series_available_at ON public.episodes USING btree (series_id, available_at DESC NULLS LAST) WHERE (is_transcoded = true);
CREATE INDEX idx_episodes_series_season ON public.episodes USING btree (series_id, season_number, episode_number);
CREATE INDEX idx_episodes_tmdb ON public.episodes USING btree (tmdb_series_id, season_number, episode_number);
CREATE INDEX idx_favorites_created_at ON public.favorites USING btree (created_at DESC);
CREATE INDEX idx_favorites_media_id ON public.favorites USING btree (media_id);
CREATE INDEX idx_favorites_user_id ON public.favorites USING btree (user_id);
CREATE INDEX idx_favorites_user_media_type ON public.favorites USING btree (user_id, media_id, media_type);
CREATE INDEX incidents_day_kind_title_idx ON public.incidents USING btree (day, kind, title_key);
CREATE INDEX incidents_episode_idx ON public.incidents USING btree (episode_id) WHERE (episode_id IS NOT NULL);
CREATE INDEX incidents_media_idx ON public.incidents USING btree (media_id) WHERE (media_id IS NOT NULL);
CREATE UNIQUE INDEX incidents_one_email_a_day_idx ON public.incidents USING btree (day, kind, title_key) WHERE (emailed_at IS NOT NULL);
CREATE INDEX incidents_series_idx ON public.incidents USING btree (series_id) WHERE (series_id IS NOT NULL);
CREATE INDEX incidents_unresolved_idx ON public.incidents USING btree (occurred_at DESC) WHERE (resolved_at IS NULL);
CREATE INDEX incidents_user_idx ON public.incidents USING btree (user_id) WHERE (user_id IS NOT NULL);
CREATE INDEX idx_media_available_at ON public.media USING btree (available_at DESC NULLS LAST, created_at DESC) WHERE (is_transcoded = true);
CREATE INDEX idx_media_available_at_missing ON public.media USING btree (id) WHERE ((is_transcoded = true) AND (available_at IS NULL));
CREATE INDEX idx_media_corrections_date ON public.media_corrections USING btree (corrected_at DESC);
CREATE INDEX idx_media_corrections_media_id ON public.media_corrections USING btree (media_id);
CREATE INDEX idx_media_created_at ON public.media USING btree (created_at DESC);
CREATE INDEX idx_media_credits_timing ON public.media USING btree (credits_start_time) WHERE (credits_start_time IS NOT NULL);
CREATE INDEX idx_media_director ON public.media USING gin (((director ->> 'name'::text)) gin_trgm_ops);
CREATE INDEX idx_media_genres ON public.media USING gin (genres);
CREATE INDEX idx_media_is_transcoded ON public.media USING btree (is_transcoded) WHERE (is_transcoded = true);
CREATE INDEX idx_media_rating ON public.media USING btree (rating DESC);
CREATE INDEX idx_media_release_date ON public.media USING btree (release_date DESC);
CREATE INDEX idx_media_requests_created_at ON public.media_requests USING btree (created_at DESC);
CREATE INDEX idx_media_requests_status ON public.media_requests USING btree (status);
CREATE INDEX idx_media_requests_user_id ON public.media_requests USING btree (user_id);
CREATE INDEX idx_media_title ON public.media USING btree (title);
CREATE INDEX idx_media_title_trgm ON public.media USING gin (title gin_trgm_ops);
CREATE INDEX idx_media_tmdb_id ON public.media USING btree (tmdb_id);
CREATE INDEX idx_media_year ON public.media USING btree (year);
CREATE INDEX idx_playback_composite ON public.playback_positions USING btree (user_id, media_id, media_type);
CREATE INDEX idx_playback_media ON public.playback_positions USING btree (media_id);
CREATE INDEX idx_playback_positions_media ON public.playback_positions USING btree (media_id, media_type);
CREATE INDEX idx_playback_positions_media_id ON public.playback_positions USING btree (media_id);
CREATE INDEX idx_playback_positions_updated_at ON public.playback_positions USING btree (updated_at DESC);
CREATE INDEX idx_playback_positions_user_id ON public.playback_positions USING btree (user_id);
CREATE INDEX idx_playback_updated ON public.playback_positions USING btree (user_id, updated_at DESC);
CREATE INDEX idx_profiles_username ON public.profiles USING btree (username);
CREATE INDEX release_announcements_recorded_idx ON public.release_announcements USING btree (recorded_at DESC);
CREATE INDEX idx_seasons_season_number ON public.seasons USING btree (season_number);
CREATE INDEX idx_seasons_series_id ON public.seasons USING btree (series_id);
CREATE INDEX idx_series_credits_season ON public.series_credits_settings USING btree (show_name, season_number);
CREATE INDEX idx_series_credits_show_name ON public.series_credits_settings USING btree (show_name);
CREATE INDEX idx_series_first_air_date ON public.series USING btree (first_air_date DESC NULLS LAST);
CREATE INDEX idx_series_title_trgm ON public.series USING gin (title gin_trgm_ops);
CREATE INDEX idx_series_tmdb ON public.series USING btree (tmdb_id);
CREATE INDEX idx_watch_history_composite ON public.watch_history USING btree (user_id, media_id, media_type);
CREATE INDEX idx_watch_history_date ON public.watch_history USING btree (user_id, created_at DESC);
CREATE INDEX idx_watch_history_media_id ON public.watch_history USING btree (media_id);
CREATE INDEX idx_watch_history_user_id ON public.watch_history USING btree (user_id);
CREATE INDEX idx_watch_history_watched_at ON public.watch_history USING btree (watched_at DESC);
CREATE UNIQUE INDEX idx_playback_positions_media_user ON public.playback_positions USING btree (media_id, COALESCE(user_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE UNIQUE INDEX idx_series_local_folder_path_unique ON public.series USING btree (local_folder_path) WHERE (local_folder_path IS NOT NULL);

-- ===== Partie 2 : vues, déclencheurs, règles d'accès, droits =====
set search_path = public, extensions;

create view public.media_in_progress with (security_invoker=true) as
 SELECT p.id AS progress_id,
    p."position" AS playback_position,
    p.duration AS playback_duration,
    p.updated_at AS last_watched,
        CASE
            WHEN (p.duration > 0) THEN round((((p."position")::numeric / (p.duration)::numeric) * (100)::numeric), 1)
            ELSE (0)::numeric
        END AS watch_percentage,
    m.id AS media_id,
    m.title,
    m.original_title,
    m.year,
    m.duration AS media_duration,
    m.poster_url,
    m.backdrop_url,
    m.overview,
    m.rating
   FROM (public.playback_positions p
     JOIN public.media m ON (((p.media_id)::uuid = m.id)))
  WHERE ((p."position" > 60) AND ((p.duration = 0) OR (((p."position")::numeric / (p.duration)::numeric) < 0.95)));

create view public.media_stats with (security_invoker=true) as
 SELECT count(*) AS total_count,
    count(
        CASE
            WHEN ((poster_url IS NOT NULL) AND (poster_url <> ''::text)) THEN 1
            ELSE NULL::integer
        END) AS with_poster,
    count(
        CASE
            WHEN ((poster_url IS NULL) OR (poster_url = ''::text)) THEN 1
            ELSE NULL::integer
        END) AS without_poster
   FROM public.media;

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
CREATE TRIGGER series_credits_settings_updated_at BEFORE UPDATE ON public.series_credits_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_email_digest_deliveries_updated_at BEFORE UPDATE ON public.email_digest_deliveries FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_email_digest_editions_updated_at BEFORE UPDATE ON public.email_digest_editions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_email_preferences_updated_at BEFORE UPDATE ON public.email_preferences FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_episodes_updated_at BEFORE UPDATE ON public.episodes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_media_updated_at BEFORE UPDATE ON public.media FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_playback_positions_timestamp BEFORE UPDATE ON public.playback_positions FOR EACH ROW EXECUTE FUNCTION public.update_playback_position_timestamp();
CREATE TRIGGER update_series_updated_at BEFORE UPDATE ON public.series FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

alter table public.downloads enable row level security;
alter table public.email_digest_deliveries enable row level security;
alter table public.email_digest_editions enable row level security;
alter table public.email_digest_titles enable row level security;
alter table public.email_preferences enable row level security;
alter table public.episodes enable row level security;
alter table public.favorites enable row level security;
alter table public.incidents enable row level security;
alter table public.media enable row level security;
alter table public.media_corrections enable row level security;
alter table public.media_requests enable row level security;
alter table public.playback_positions enable row level security;
alter table public.profiles enable row level security;
alter table public.release_announcements enable row level security;
alter table public.seasons enable row level security;
alter table public.series enable row level security;
alter table public.series_credits_settings enable row level security;
alter table public.watch_history enable row level security;

create policy "Allow all for admin" on public.media_corrections as PERMISSIVE for ALL to public using (true);
create policy "Allow all operations on media" on public.media as PERMISSIVE for ALL to public using (true) with check (true);
create policy "Allow delete access to all users" on public.episodes as PERMISSIVE for DELETE to public using (true);
create policy "Allow delete access to all users" on public.series as PERMISSIVE for DELETE to public using (true);
create policy "Allow insert access to all users" on public.episodes as PERMISSIVE for INSERT to public with check (true);
create policy "Allow insert access to all users" on public.series as PERMISSIVE for INSERT to public with check (true);
create policy "Allow read access to all users" on public.episodes as PERMISSIVE for SELECT to public using (true);
create policy "Allow read access to all users" on public.series as PERMISSIVE for SELECT to public using (true);
create policy "Allow update access to all users" on public.episodes as PERMISSIVE for UPDATE to public using (true) with check (true);
create policy "Allow update access to all users" on public.series as PERMISSIVE for UPDATE to public using (true) with check (true);
create policy "Authenticated users can delete series_credits_settings" on public.series_credits_settings as PERMISSIVE for DELETE to authenticated using (true);
create policy "Authenticated users can insert series_credits_settings" on public.series_credits_settings as PERMISSIVE for INSERT to authenticated with check (true);
create policy "Authenticated users can read series_credits_settings" on public.series_credits_settings as PERMISSIVE for SELECT to authenticated using (true);
create policy "Authenticated users can update series_credits_settings" on public.series_credits_settings as PERMISSIVE for UPDATE to authenticated using (true) with check (true);
create policy "Downloads créables par propriétaire" on public.downloads as PERMISSIVE for INSERT to public with check ((auth.uid() = user_id));
create policy "Downloads lisibles par propriétaire" on public.downloads as PERMISSIVE for SELECT to public using ((auth.uid() = user_id));
create policy "Favoris accessibles sans auth" on public.favorites as PERMISSIVE for ALL to public using ((user_id IS NULL)) with check ((user_id IS NULL));
create policy "Favoris créables par propriétaire" on public.favorites as PERMISSIVE for INSERT to public with check ((auth.uid() = user_id));
create policy "Favoris lisibles par propriétaire" on public.favorites as PERMISSIVE for SELECT to public using ((auth.uid() = user_id));
create policy "Favoris supprimables par propriétaire" on public.favorites as PERMISSIVE for DELETE to public using ((auth.uid() = user_id));
create policy "Media lisible par tous" on public.media as PERMISSIVE for SELECT to public using (true);
create policy "Owner can create own email preferences" on public.email_preferences as PERMISSIVE for INSERT to authenticated with check ((( SELECT auth.uid() AS uid) = user_id));
create policy "Owner can manage own playback positions" on public.playback_positions as PERMISSIVE for ALL to authenticated using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
create policy "Owner can manage own watch history" on public.watch_history as PERMISSIVE for ALL to authenticated using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));
create policy "Owner can read own email preferences" on public.email_preferences as PERMISSIVE for SELECT to authenticated using ((( SELECT auth.uid() AS uid) = user_id));
create policy "Owner can update own email preferences" on public.email_preferences as PERMISSIVE for UPDATE to authenticated using ((( SELECT auth.uid() AS uid) = user_id)) with check ((( SELECT auth.uid() AS uid) = user_id));
create policy "Profils lisibles par propriétaire" on public.profiles as PERMISSIVE for SELECT to public using ((auth.uid() = id));
create policy "Profils modifiables par propriétaire" on public.profiles as PERMISSIVE for UPDATE to public using ((auth.uid() = id));
create policy "Seasons are editable by authenticated users" on public.seasons as PERMISSIVE for ALL to public using (true) with check (true);
create policy "Seasons are viewable by everyone" on public.seasons as PERMISSIVE for SELECT to public using (true);
create policy "Users can insert own requests" on public.media_requests as PERMISSIVE for INSERT to public with check ((auth.uid() = user_id));
create policy "Users can view own requests" on public.media_requests as PERMISSIVE for SELECT to public using ((auth.uid() = user_id));
create policy downloads_own_only on public.downloads as PERMISSIVE for ALL to authenticated using ((auth.uid() = user_id)) with check ((auth.uid() = user_id));

revoke all on public.email_digest_deliveries, public.email_digest_editions, public.email_digest_titles from anon, authenticated;
revoke all on public.email_preferences from anon, authenticated;
revoke all on public.incidents, public.release_announcements from anon, authenticated;
grant select on public.email_preferences to authenticated;
grant insert (user_id, weekly_digest) on public.email_preferences to authenticated;
grant update (weekly_digest) on public.email_preferences to authenticated;
revoke all on public.media_requests from anon, authenticated;
grant select on public.media_requests to authenticated;
grant insert (comment, media_type, poster_url, title, tmdb_id, user_id, year) on public.media_requests to authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.handle_new_user() to service_role;

-- ===== Partie 3 : seau des affiches =====
insert into storage.buckets (id, name, public) values ('custom-posters', 'custom-posters', true) on conflict (id) do nothing;
create policy "Allow public deletes" on storage.objects as PERMISSIVE for DELETE to public using ((bucket_id = 'custom-posters'::text));
create policy "Allow public reads" on storage.objects as PERMISSIVE for SELECT to public using ((bucket_id = 'custom-posters'::text));
create policy "Allow public updates" on storage.objects as PERMISSIVE for UPDATE to public using ((bucket_id = 'custom-posters'::text));
create policy "Allow public uploads" on storage.objects as PERMISSIVE for INSERT to public with check ((bucket_id = 'custom-posters'::text));
