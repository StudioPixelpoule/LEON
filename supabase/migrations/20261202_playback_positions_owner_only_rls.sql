-- Playback positions: owner-only row level security.
--
-- APPLY ONLY AFTER the application code that reads and writes positions with
-- the service-role key is deployed (routes /api/playback-position* and
-- /api/media/in-progress). Before that, those routes use the anonymous key and
-- would stop working.
--
-- Before: public policies let anyone (even without a session) read, insert,
-- update and delete every position.
-- After: a signed-in user reaches only their own rows. The anonymous key gets
-- nothing. The service-role key (server routes, admin statistics) bypasses RLS.
-- Existing rows are not modified; rows with user_id NULL simply stop being
-- reachable through the public API.

ALTER TABLE public.playback_positions ENABLE ROW LEVEL SECURITY;

-- Drop every existing policy, whatever its name: the public ones were created
-- outside the repository and their names are not recorded here.
DO $$
DECLARE
  existing_policy record;
BEGIN
  FOR existing_policy IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'playback_positions'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.playback_positions', existing_policy.policyname);
  END LOOP;
END $$;

CREATE POLICY "Owner can manage own playback positions"
  ON public.playback_positions
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
