-- SÉCURITÉ-BASE: only LEON's server reaches the tables and the storage.
--
-- NOT APPLIED by the session that wrote it. Order, mandatory:
--   1. LEON-test first, then the end-to-end tests;
--   2. production only once the code of this change (branch
--      fix/server-only-database-access) is merged AND the new version is live
--      on leon.direct. Before that, the version online still reads the
--      catalogue with the public key and would show an empty catalogue.
--
-- The flaw: the public key (visible to anyone who opens leon.direct/login)
-- let anyone, by calling Supabase directly, read, change or delete media,
-- series, episodes, seasons, media_corrections, manual_matches,
-- series_credits_settings, the favourites without a user, and the files of
-- the custom-posters bucket. Causes: policies « to public using (true) » and
-- the full default rights of the anon role.
--
-- After this migration:
--   anon            no right on any table or view of public (the key is
--                   for signing in only: Supabase Auth is not affected);
--   authenticated   no write on the catalogue (media, series, episodes,
--                   seasons, media_corrections, manual_matches,
--                   series_credits_settings); keeps its owner-only rules on
--                   its own rows (positions, history, favourites, profiles,
--                   email preferences, requests, downloads);
--   service_role    unchanged: LEON's server (lib/supabase.ts) bypasses row
--                   level security and checks access in its own code.
--   custom-posters  no policy left and no public reading: nothing uses it
--                   (no code, no poster address in the database, checked on
--                   2026-12-11). Its files stay; only the service role
--                   reaches them.
--
-- Not touched: the auth schema, the trigger on_auth_user_created, the
-- function handle_new_user, and every owner-only policy.
--
-- The last block checks the result and cancels the whole migration if a
-- right or a rule is left.

begin;

-- 1. Rules that gave access without signing in ------------------------------

-- media: read, insert, change and delete for anyone
drop policy if exists "Allow all operations on media" on public.media;
drop policy if exists "Media lisible par tous" on public.media;

-- series and episodes: read, insert, change and delete for anyone
drop policy if exists "Allow read access to all users" on public.series;
drop policy if exists "Allow insert access to all users" on public.series;
drop policy if exists "Allow update access to all users" on public.series;
drop policy if exists "Allow delete access to all users" on public.series;
drop policy if exists "Allow read access to all users" on public.episodes;
drop policy if exists "Allow insert access to all users" on public.episodes;
drop policy if exists "Allow update access to all users" on public.episodes;
drop policy if exists "Allow delete access to all users" on public.episodes;

-- seasons: everything for anyone
drop policy if exists "Seasons are viewable by everyone" on public.seasons;
drop policy if exists "Seasons are editable by authenticated users" on public.seasons;

-- media_corrections: everything for anyone
drop policy if exists "Allow all for admin" on public.media_corrections;

-- manual_matches: read for anyone, change of the rows without a user for
-- anyone, insert for any signed-in person
drop policy if exists "Manual matches lisibles par tous" on public.manual_matches;
drop policy if exists "Manual matches modifiables par créateur" on public.manual_matches;
drop policy if exists "Manual matches créables par users authentifiés" on public.manual_matches;

-- favorites: the favourites without a user, for anyone
drop policy if exists "Favoris accessibles sans auth" on public.favorites;

-- 2. Catalogue: no write for signed-in people -------------------------------
-- (the rules below are moot once the rights are gone; dropped so that a right
-- given back by mistake does not reopen the write)
drop policy if exists manual_matches_authenticated_write on public.manual_matches;
drop policy if exists "Authenticated users can insert series_credits_settings" on public.series_credits_settings;
drop policy if exists "Authenticated users can update series_credits_settings" on public.series_credits_settings;
drop policy if exists "Authenticated users can delete series_credits_settings" on public.series_credits_settings;

revoke insert, update, delete, truncate, references, trigger
  on public.media, public.series, public.episodes, public.seasons,
     public.media_corrections, public.manual_matches, public.series_credits_settings
  from authenticated;

-- 3. The anon role: no right on any table, view or sequence of public --------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

-- Tables and sequences created later by migrations (role postgres) no longer
-- give anon every right by default
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;

-- 4. Bucket custom-posters: unused, closed ----------------------------------
drop policy if exists "Allow public uploads" on storage.objects;
drop policy if exists "Allow public updates" on storage.objects;
drop policy if exists "Allow public deletes" on storage.objects;
drop policy if exists "Allow public reads" on storage.objects;
update storage.buckets set public = false where id = 'custom-posters';

-- 5. Check: anything left cancels the migration -----------------------------
do $$
declare
  leftover text;
begin
  -- anon: no right on a table, view or sequence of public, nor on a column
  select string_agg(distinct c.relname, ', ') into leftover
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(c.relacl) a
  where n.nspname = 'public'
    and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
    and a.grantee = 'anon'::regrole;
  if leftover is not null then
    raise exception 'anon still has rights on: %', leftover;
  end if;

  select string_agg(distinct c.relname || '.' || at.attname, ', ') into leftover
  from pg_attribute at
  join pg_class c on c.oid = at.attrelid
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(at.attacl) a
  where n.nspname = 'public' and a.grantee = 'anon'::regrole;
  if leftover is not null then
    raise exception 'anon still has column rights on: %', leftover;
  end if;

  -- authenticated: no write on the catalogue
  select string_agg(distinct c.relname || ' ' || a.privilege_type, ', ') into leftover
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(c.relacl) a
  where n.nspname = 'public'
    and c.relname in ('media', 'series', 'episodes', 'seasons', 'media_corrections', 'manual_matches', 'series_credits_settings')
    and a.grantee = 'authenticated'::regrole
    and a.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');
  if leftover is not null then
    raise exception 'authenticated can still write: %', leftover;
  end if;

  -- no rule open to everyone, or to the rows without a user, in public
  select string_agg(tablename || ' "' || policyname || '"', ', ') into leftover
  from pg_policies
  where schemaname = 'public'
    and (roles && array['public', 'anon']::name[])
    and (qual = 'true' or with_check = 'true' or qual ilike '%user_id IS NULL%' or with_check ilike '%user_id IS NULL%');
  if leftover is not null then
    raise exception 'rules still open to everyone: %', leftover;
  end if;

  -- no rule left on the files of custom-posters, and no public reading
  select string_agg(policyname, ', ') into leftover
  from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
    and (qual ilike '%custom-posters%' or with_check ilike '%custom-posters%');
  if leftover is not null then
    raise exception 'custom-posters still has rules: %', leftover;
  end if;
  if exists (select 1 from storage.buckets where id = 'custom-posters' and public) then
    raise exception 'custom-posters is still public';
  end if;

  -- the account creation trigger is still there
  if not exists (select 1 from pg_trigger where tgname = 'on_auth_user_created' and not tgisinternal) then
    raise exception 'trigger on_auth_user_created is missing';
  end if;
end $$;

commit;
