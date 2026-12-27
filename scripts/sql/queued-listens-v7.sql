-- FREQ schema 6 -> 7. Explicit reviewed operator migration; no historical grants,
-- media copies, provider requests or existing application row changes.
BEGIN;
SELECT pg_advisory_xact_lock(8142298);
DO $$
DECLARE
  expected text[]:=ARRAY['profiles','stations','members','invites','drops','episodes','replies','garbage','schema_migrations','object_staging','upload_requests','service_status','story_memory','private_notes','family_letters','localized_drops'];
  actual text[]; versions integer[]; all_rls boolean; r text; cols text[];
BEGIN
  IF to_regnamespace('freq') IS NULL THEN RAISE EXCEPTION 'FREQ schema missing; stop'; END IF;
  SELECT array_agg(c.relname::text),bool_and(c.relrowsecurity) INTO actual,all_rls FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='freq' AND c.relkind IN ('r','p');
  SELECT array_agg(version ORDER BY version) INTO versions FROM freq.schema_migrations;
  IF NOT coalesce(all_rls,false) THEN RAISE EXCEPTION 'FREQ RLS mismatch; stop';END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_schema_privilege(r,'freq','USAGE,CREATE') OR EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='freq' AND c.relkind IN ('r','p') AND has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) THEN RAISE EXCEPTION 'Direct-client FREQ grant; stop';END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname='freq' AND tablename IN ('story_memory','private_notes','family_letters','localized_drops','queued_listens')) OR has_table_privilege('service_role','freq.story_memory','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege('service_role','freq.private_notes','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege('service_role','freq.family_letters','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege('service_role','freq.localized_drops','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'Unexpected private data policy/grant; stop';END IF;
  SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='story_memory';
  IF NOT coalesce(cols<@ARRAY['drop_id','permission_id','category','embedding_key','embedding','prism_key','suggestion'] AND ARRAY['drop_id','permission_id','category','embedding_key','embedding','prism_key','suggestion']<@cols,false) OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.story_memory'::regclass AND contype='p') OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.story_memory'::regclass AND confrelid='freq.drops'::regclass AND contype='f' AND confdeltype='c') THEN RAISE EXCEPTION 'Unexpected private memory schema; stop';END IF;
  SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='private_notes';
  IF NOT coalesce(cols<@ARRAY['drop_id','version','note_text','generation','generation_until'] AND ARRAY['drop_id','version','note_text','generation','generation_until']<@cols,false) OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.private_notes'::regclass AND contype='p') OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.private_notes'::regclass AND confrelid='freq.drops'::regclass AND contype='f' AND confdeltype='c') THEN RAISE EXCEPTION 'Unexpected private note schema; stop';END IF;
  SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='family_letters';
  IF NOT coalesce(cols<@ARRAY['id','station','author','version','title','body','shared','scan_status','job_id','operation','poll_after','poll_count','created'] AND ARRAY['id','station','author','version','title','body','shared','scan_status','job_id','operation','poll_after','poll_count','created']<@cols,false) OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.family_letters'::regclass AND contype='p') OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.family_letters'::regclass AND confrelid='freq.stations'::regclass AND contype='f' AND confdeltype='c') THEN RAISE EXCEPTION 'Unexpected family letter schema; stop';END IF;
  SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='localized_drops';
  IF NOT coalesce(cols<@ARRAY['id','drop_id','version','target','status','job_id','operation','poll_after','poll_count','audio','captions','shared','source_duration','created'] AND ARRAY['id','drop_id','version','target','status','job_id','operation','poll_after','poll_count','audio','captions','shared','source_duration','created']<@cols,false)
     OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.localized_drops'::regclass AND contype='p')
     OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.localized_drops'::regclass AND contype='u')
     OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.localized_drops'::regclass AND confrelid='freq.drops'::regclass AND contype='f' AND confdeltype='c') THEN RAISE EXCEPTION 'Unexpected localized drop schema; stop';END IF;
  IF versions=ARRAY[1,2,3,4,5,6] AND actual<@expected AND expected<@actual THEN
    CREATE TABLE freq.queued_listens(drop_id text PRIMARY KEY REFERENCES freq.drops(id) ON DELETE CASCADE,permission_id text NOT NULL,granted double precision NOT NULL,expires double precision NOT NULL,CONSTRAINT queued_listens_expiry_check CHECK(expires>granted));
    ALTER TABLE freq.queued_listens ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE freq.queued_listens FROM PUBLIC,anon,authenticated,service_role;
    INSERT INTO freq.schema_migrations VALUES(7,EXTRACT(EPOCH FROM clock_timestamp()));
  ELSIF NOT (versions=ARRAY[1,2,3,4,5,6,7] AND actual<@(expected||ARRAY['queued_listens']) AND (expected||ARRAY['queued_listens'])<@actual) THEN
    RAISE EXCEPTION 'Unexpected FREQ schema or migration ledger; stop';
  END IF;
  SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='queued_listens';
  IF NOT coalesce(cols<@ARRAY['drop_id','permission_id','granted','expires'] AND ARRAY['drop_id','permission_id','granted','expires']<@cols,false)
     OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.queued_listens'::regclass AND contype='p')
     OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.queued_listens'::regclass AND confrelid='freq.drops'::regclass AND contype='f' AND confdeltype='c')
     OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.queued_listens'::regclass AND contype='c' AND conname='queued_listens_expiry_check') THEN RAISE EXCEPTION 'Unexpected queued-listen permission schema; stop';END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_table_privilege(r,'freq.queued_listens','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'Unexpected queued-listen grant; stop';END IF;
  END LOOP;
END $$;
COMMIT;
