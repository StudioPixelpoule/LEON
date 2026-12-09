-- COURRIELS-1: email preferences, one row per account.
--
-- NOT APPLIED by the session that wrote it: the orchestration applies it with
-- Lionel's agreement. Until then LEON treats everyone as subscribed and the
-- unsubscribe page answers "temporarily unavailable" (lib/email/preferences.ts).
--
-- - weekly_digest: the Friday digest (COURRIELS-2), on by default. A person
--   without a row is subscribed; the row is created the first time it is needed.
-- - unsubscribe_token: 32 random bytes from pgcrypto, written as 64 hexadecimal
--   characters. It is the only thing the unsubscribe links carry. Unique, and
--   never chosen by the person: the column is not writable with their session.
--
-- Access, following MÉNAGE-4: a signed-in person reads and changes only their
-- own row, and only the weekly_digest column; nothing for the anonymous key;
-- LEON's server uses the service-role key, which bypasses RLS. No new function:
-- the updated_at trigger reuses public.update_updated_at_column(), whose search
-- path is already fixed (MÉNAGE-4).

create table if not exists public.email_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  weekly_digest boolean not null default true,
  unsubscribe_token text not null unique
    default encode(extensions.gen_random_bytes(32), 'hex')
    check (unsubscribe_token ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.email_preferences is
  'Email preferences of each account (COURRIELS-1). No row means subscribed.';

alter table public.email_preferences enable row level security;

create policy "Owner can read own email preferences"
  on public.email_preferences
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Owner can create own email preferences"
  on public.email_preferences
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Owner can update own email preferences"
  on public.email_preferences
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Column privileges: the token and the dates are written by the database only
revoke all on table public.email_preferences from anon, authenticated;
grant select on table public.email_preferences to authenticated;
grant insert (user_id, weekly_digest) on table public.email_preferences to authenticated;
grant update (weekly_digest) on table public.email_preferences to authenticated;
grant all on table public.email_preferences to service_role;

drop trigger if exists update_email_preferences_updated_at on public.email_preferences;
create trigger update_email_preferences_updated_at
  before update on public.email_preferences
  for each row
  execute function public.update_updated_at_column();
