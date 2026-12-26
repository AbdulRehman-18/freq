-- FREQ schema 3 -> 4; explicit reviewed operator migration. No recordings
-- copied, no provider requests, no indexing or retroactive consent.
BEGIN;
SELECT pg_advisory_xact_lock(8142298);
DO $$
DECLARE
  expected text[]:=ARRAY['profiles','stations','members','invites','drops','episodes','replies','garbage','schema_migrations','object_staging','upload_requests','service_status','story_memory'];
  actual text[]; versions integer[]; all_rls boolean; r text; cols text[];
BEGIN
  IF to_regnamespace('freq') IS NULL THEN RAISE EXCEPTION 'FREQ schema missing; stop'; END IF;
  SELECT array_agg(c.relname::text),bool_and(c.relrowsecurity) INTO actual,all_rls FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='freq' AND c.relkind IN ('r','p');
  SELECT array_agg(version ORDER BY version) INTO versions FROM freq.schema_migrations;
  IF NOT coalesce(all_rls,false) THEN RAISE EXCEPTION 'FREQ RLS mismatch; stop';END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_schema_privilege(r,'freq','USAGE,CREATE') OR EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='freq' AND c.relkind IN ('r','p') AND has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) THEN RAISE EXCEPTION 'Direct-client FREQ grant; stop';END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname='freq' AND tablename IN ('story_memory','private_notes')) OR has_table_privilege('service_role','freq.story_memory','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'Unexpected private data policy/grant; stop';END IF;
  SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='story_memory';
  IF NOT coalesce(cols<@ARRAY['drop_id','permission_id','category','embedding_key','embedding','prism_key','suggestion'] AND ARRAY['drop_id','permission_id','category','embedding_key','embedding','prism_key','suggestion']<@cols,false) OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.story_memory'::regclass AND contype='p') OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.story_memory'::regclass AND confrelid='freq.drops'::regclass AND contype='f' AND confdeltype='c') THEN RAISE EXCEPTION 'Unexpected v3 private memory schema; stop';END IF;
  IF versions=ARRAY[1,2,3] AND actual<@expected AND expected<@actual THEN
    CREATE TABLE freq.private_notes(drop_id text PRIMARY KEY REFERENCES freq.drops(id) ON DELETE CASCADE,version text NOT NULL,note_text text NOT NULL DEFAULT '',generation text,generation_until double precision NOT NULL DEFAULT 0);
    ALTER TABLE freq.private_notes ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE freq.private_notes FROM PUBLIC,anon,authenticated,service_role;
    INSERT INTO freq.schema_migrations VALUES(4,EXTRACT(EPOCH FROM clock_timestamp()));
  ELSIF NOT (versions=ARRAY[1,2,3,4] AND actual<@(expected||ARRAY['private_notes']) AND (expected||ARRAY['private_notes'])<@actual) THEN
    RAISE EXCEPTION 'Unexpected FREQ schema or migration ledger; stop';
  END IF;
  SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='private_notes';
  IF NOT coalesce(cols<@ARRAY['drop_id','version','note_text','generation','generation_until'] AND ARRAY['drop_id','version','note_text','generation','generation_until']<@cols,false) OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.private_notes'::regclass AND contype='p') OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.private_notes'::regclass AND confrelid='freq.drops'::regclass AND contype='f' AND confdeltype='c') THEN RAISE EXCEPTION 'Unexpected private note schema; stop';END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_table_privilege(r,'freq.private_notes','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'Unexpected private note grant; stop';END IF;
  END LOOP;
END $$;
COMMIT;
