-- MÉNAGE-4: unused functions removed, remaining functions locked down,
-- watch_history reduced to a single owner policy.
-- Applied in production on 2026-12-03 (migration menage4_functions_and_watch_history_rls).

-- 1. Unused functions (no caller in the code, no scheduled job)
drop function if exists public.record_watch_completion(uuid, text, text, integer, boolean);
drop function if exists public.get_series_episodes(text);
drop function if exists public.get_credits_duration(text, integer);
drop function if exists public.cleanup_old_optimization_logs();

-- 2. Trigger functions: fixed search path; the profile trigger cannot be called directly
alter function public.handle_new_user() set search_path = '';
revoke execute on function public.handle_new_user() from public, anon, authenticated;
alter function public.update_updated_at_column() set search_path = '';
alter function public.update_playback_position_timestamp() set search_path = '';

-- 3. watch_history: each signed-in user reaches only their own rows
-- (LEON reads and writes this table with the service role, which bypasses RLS)
drop policy if exists "Users can insert own watch history" on public.watch_history;
drop policy if exists "Users can view own watch history" on public.watch_history;
drop policy if exists "Service role full access" on public.watch_history;
create policy "Owner can manage own watch history" on public.watch_history
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 4. Data (run once in production on 2026-12-03): three playback positions
-- without a user, left by old tests
delete from public.playback_positions where user_id is null;
