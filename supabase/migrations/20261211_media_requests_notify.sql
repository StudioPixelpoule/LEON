-- COURRIELS-3: « Ta demande est arrivée ». What LEON remembers, on each film
-- request, of the title it found and of the email it sent.
--
-- NOT APPLIED by the session that wrote it: the orchestration applies it with
-- Lionel's agreement. Until then LEON's check does nothing (one warning in
-- the logs), the admin shows no line about the email, and requests work as
-- before (lib/email/request-arrived-store.ts).
--
-- media_requests, new columns, written by LEON's server only:
--   matched_kind, matched_id   the title of the catalogue found for the
--                              request: film (media.id) or series (series.id)
--   notify_status    null       nothing sent yet: sent once the request is
--                               « added » (by LEON or by Lionel)
--                    sending    reserved before the email leaves (the
--                               reservation time is notify_claimed_at); after
--                               a restart it is sent again with the same
--                               Resend idempotency key, so never twice
--                    sent       sent, at notified_at
--                    refused    Resend refused it (notify_reason says why)
--                    skipped    not sent on purpose (notify_reason: account
--                               deleted or not confirmed, request added before
--                               the launch of this email, free message…)
--   notify_reason    a short code, letters and underscores
--   notify_resend_id the id Resend gave to the email
--
-- Requests already « added » before this migration never get an email: they
-- are marked skipped, reason before_launch, here.
--
-- Access, following MÉNAGE-4: RLS stays on with its two policies (a
-- signed-in person inserts and reads their own requests). Nothing for the
-- anonymous key. A signed-in person may only insert the columns of a request
-- (not its status nor anything about the email); LEON writes everything else
-- with the service-role key, as it already does for every request. No new
-- function, no trigger.

alter table public.media_requests
  add column if not exists matched_kind text
    check (matched_kind is null or matched_kind in ('film', 'series')),
  add column if not exists matched_id text
    check (matched_id is null or char_length(matched_id) between 1 and 64),
  add column if not exists notify_status text
    check (notify_status is null or notify_status in ('sending', 'sent', 'refused', 'skipped')),
  add column if not exists notify_reason text
    check (notify_reason is null or notify_reason ~ '^[a-z_]{1,40}$'),
  add column if not exists notify_claimed_at timestamptz,
  add column if not exists notified_at timestamptz,
  add column if not exists notify_resend_id text
    check (notify_resend_id is null or char_length(notify_resend_id) <= 100);

alter table public.media_requests
  drop constraint if exists media_requests_matched_pair_check;
alter table public.media_requests
  add constraint media_requests_matched_pair_check
    check ((matched_kind is null) = (matched_id is null));

comment on column public.media_requests.notify_status is
  'COURRIELS-3: email « Ta demande est arrivée »: null (to send once added), sending, sent, refused, skipped. Server only.';

-- Requests added before this email existed: never notified
update public.media_requests
  set notify_status = 'skipped', notify_reason = 'before_launch'
  where status = 'added' and notify_status is null;

-- Signed-in people insert the request itself, nothing else; no anonymous access
revoke all on table public.media_requests from anon;
revoke all on table public.media_requests from authenticated;
grant select on table public.media_requests to authenticated;
grant insert (user_id, tmdb_id, media_type, title, year, poster_url, comment)
  on table public.media_requests to authenticated;
grant all on table public.media_requests to service_role;
