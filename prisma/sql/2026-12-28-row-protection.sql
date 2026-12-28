-- Switch on row level security for every table in "public" that doesn't have it, so Supabase's
-- public key can't read or change them. Our server connects as a role this doesn't hold back.
-- Changes no data. Safe to run more than once: run it again after adding tables.
DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
  END LOOP;
END $$;
