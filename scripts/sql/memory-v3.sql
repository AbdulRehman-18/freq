-- FREQ schema 2 -> 3, reviewed operator migration only.
-- Apply in the dedicated FREQ Supabase project's SQL Editor immediately before
-- deploying the matching Phase 6A release. No existing recordings or captions
-- are copied; every memory permission starts absent. No API requests are made.
BEGIN;
SELECT pg_advisory_xact_lock(8142298);
DO $$
DECLARE
  expected_v2 text[] := ARRAY['profiles','stations','members','invites','drops','episodes','replies','garbage','schema_migrations','object_staging','upload_requests','service_status'];
  actual text[];
  versions integer[];
  all_rls boolean;
  r text;
  cols text[];
BEGIN
  IF to_regnamespace('freq') IS NULL THEN RAISE EXCEPTION 'FREQ schema missing; stop'; END IF;
  SELECT array_agg(c.relname::text), bool_and(c.relrowsecurity) INTO actual,all_rls
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='freq' AND c.relkind IN ('r','p');
  SELECT array_agg(version ORDER BY version) INTO versions FROM freq.schema_migrations;
  IF NOT coalesce(all_rls,false) THEN RAISE EXCEPTION 'FREQ RLS mismatch; stop'; END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_schema_privilege(r,'freq','USAGE,CREATE') OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='freq' AND c.relkind IN ('r','p') AND
      has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    ) THEN RAISE EXCEPTION 'FREQ direct-client grant found; stop'; END IF;
  END LOOP;
  IF versions=ARRAY[1,2] AND actual<@expected_v2 AND expected_v2<@actual THEN
    CREATE TABLE freq.story_memory (
      drop_id text PRIMARY KEY REFERENCES freq.drops(id) ON DELETE CASCADE,
      permission_id text NOT NULL,
      category text NOT NULL DEFAULT 'uncategorized',
      embedding_key text, embedding text, prism_key text, suggestion text
    );
    ALTER TABLE freq.story_memory ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE freq.story_memory FROM PUBLIC, anon, authenticated, service_role;
    INSERT INTO freq.schema_migrations VALUES (3,EXTRACT(EPOCH FROM clock_timestamp()));
  ELSIF versions=ARRAY[1,2,3] AND actual<@(expected_v2||ARRAY['story_memory']) AND (expected_v2||ARRAY['story_memory'])<@actual THEN
    -- Idempotent on the exact already-migrated manifest; do not rewrite rows.
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname='freq' AND tablename='story_memory') THEN
      RAISE EXCEPTION 'Unexpected story_memory policy; stop';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unexpected FREQ schema or migration ledger; stop';
  END IF;
  SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='story_memory';
  IF NOT (cols<@ARRAY['drop_id','permission_id','category','embedding_key','embedding','prism_key','suggestion'] AND ARRAY['drop_id','permission_id','category','embedding_key','embedding','prism_key','suggestion']<@cols)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.story_memory'::regclass AND contype='p')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.story_memory'::regclass AND confrelid='freq.drops'::regclass AND contype='f' AND confdeltype='c') THEN
    RAISE EXCEPTION 'Unexpected story memory schema; stop';
  END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_table_privilege(r,'freq.story_memory','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'Unexpected story memory grant; stop';
    END IF;
  END LOOP;
END $$;
COMMIT;
