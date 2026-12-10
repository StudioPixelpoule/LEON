-- COURRIELS-2b: the Friday digest, one edition per week, what it announced,
-- and one delivery line per person.
--
-- NOT APPLIED by the session that wrote it: the orchestration applies it with
-- Lionel's agreement. Until then LEON's timer does nothing (one warning in the
-- logs) and the admin's Courriel screen says the setup is not finished
-- (lib/email/edition-store.ts).
--
-- email_digest_editions   one row per Friday 17:00 (Toronto time), its key.
--   status       draft        being prepared (recomputed until Lionel adjusts it)
--                sending      frozen, emails leaving (resumed after a restart)
--                sent         done
--                nothing_new  nothing to announce: nothing was sent
--                suspended    suspended by Lionel for that week
--                missed       LEON was off from Friday 17:00 to Saturday's end:
--                             nothing sent, its titles wait for the next week
--   adjustments  Lionel's choices: order of the new titles, titles he added,
--                « À découvrir » (jsonb written by LEON only)
--   note         a short word from Lionel, plain text, 500 characters at most
--   frozen       the content as it was sent, so that a restart in the middle of
--                the sending sends the same email, and for the history
--   lock_token, locked_until   a lock against two simultaneous sendings
--
-- email_digest_titles     what an edition did with a title of the catalogue
--   mark         announced    shown as new (counts while its edition is sending or sent)
--                discovery    shown under « À découvrir » (not twice in 8 weeks)
--                removed      removed by Lionel: never proposed as new again
--   kind, db_key   film (media.id), series (series.id), episode
--                  (series.id:season:episode)
--   tmdb_key       the same title on TMDB, so that a title recreated in the
--                  database is not announced again
--
-- email_digest_deliveries one row per edition and person: the journal of the
--   sending (sent, refused with its reason, skipped). Its primary key forbids
--   two rows, hence two emails, for the same person in the same edition. No
--   address is stored: the account id only.
--
-- Access, following MÉNAGE-4: RLS on, no policy, nothing granted to the
-- anonymous key nor to signed-in people. Only LEON's server, with the
-- service-role key, reads and writes. No new function: the updated_at
-- triggers reuse public.update_updated_at_column(), whose search path is
-- already fixed (MÉNAGE-4).

create table if not exists public.email_digest_editions (
  id uuid primary key default gen_random_uuid(),
  send_at timestamptz not null unique,
  status text not null default 'draft'
    check (status in ('draft', 'sending', 'sent', 'nothing_new', 'suspended', 'missed')),
  adjustments jsonb not null default '{}'::jsonb
    check (jsonb_typeof(adjustments) = 'object'),
  note text not null default ''
    check (char_length(note) <= 500),
  frozen jsonb
    check (frozen is null or jsonb_typeof(frozen) = 'object'),
  recipient_count integer check (recipient_count is null or recipient_count >= 0),
  sent_count integer not null default 0 check (sent_count >= 0),
  refused_count integer not null default 0 check (refused_count >= 0),
  frozen_at timestamptz,
  completed_at timestamptz,
  lock_token uuid,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.email_digest_editions is
  'Friday digest, one edition per week (COURRIELS-2b). Server only.';

create table if not exists public.email_digest_titles (
  id bigint generated always as identity primary key,
  edition_id uuid not null references public.email_digest_editions (id) on delete cascade,
  mark text not null check (mark in ('announced', 'discovery', 'removed')),
  kind text not null check (kind in ('film', 'series', 'episode')),
  db_key text not null check (char_length(db_key) between 1 and 200),
  tmdb_key text check (tmdb_key is null or char_length(tmdb_key) between 1 and 100),
  created_at timestamptz not null default now(),
  unique (edition_id, mark, kind, db_key)
);

comment on table public.email_digest_titles is
  'Titles announced, suggested or removed by each digest edition (COURRIELS-2b). Server only.';

create index if not exists email_digest_titles_edition_idx
  on public.email_digest_titles (edition_id);

create table if not exists public.email_digest_deliveries (
  edition_id uuid not null references public.email_digest_editions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'sent', 'refused', 'skipped')),
  reason text check (reason is null or reason ~ '^[a-z_]{1,40}$'),
  resend_id text check (resend_id is null or char_length(resend_id) <= 100),
  claimed_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (edition_id, user_id)
);

comment on table public.email_digest_deliveries is
  'One line per digest edition and person: sent, refused (with its reason) or skipped (COURRIELS-2b). Server only.';

create index if not exists email_digest_deliveries_user_idx
  on public.email_digest_deliveries (user_id);

alter table public.email_digest_editions enable row level security;
alter table public.email_digest_titles enable row level security;
alter table public.email_digest_deliveries enable row level security;

-- No policy: neither the anonymous key nor a signed-in person can read or write
revoke all on table public.email_digest_editions from anon, authenticated;
revoke all on table public.email_digest_titles from anon, authenticated;
revoke all on table public.email_digest_deliveries from anon, authenticated;
grant all on table public.email_digest_editions to service_role;
grant all on table public.email_digest_titles to service_role;
grant all on table public.email_digest_deliveries to service_role;

drop trigger if exists update_email_digest_editions_updated_at on public.email_digest_editions;
create trigger update_email_digest_editions_updated_at
  before update on public.email_digest_editions
  for each row
  execute function public.update_updated_at_column();

drop trigger if exists update_email_digest_deliveries_updated_at on public.email_digest_deliveries;
create trigger update_email_digest_deliveries_updated_at
  before update on public.email_digest_deliveries
  for each row
  execute function public.update_updated_at_column();
