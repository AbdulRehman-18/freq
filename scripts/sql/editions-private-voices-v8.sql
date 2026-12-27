-- FREQ schema 7 -> 8. Explicit reviewed operator migration. Existing cassette
-- IDs, audio, manifests, revisions and reply anchors stay immutable (edition 1).
-- No new shares, provider requests, copies or historical private messages.
BEGIN;
SELECT pg_advisory_xact_lock(8142298);
DO $$
DECLARE
  expected text[]:=ARRAY['profiles','stations','members','invites','drops','episodes','replies','garbage','schema_migrations','object_staging','upload_requests','service_status','story_memory','private_notes','family_letters','localized_drops','queued_listens'];
  actual text[]; versions integer[]; all_rls boolean; r text; cols text[]; prior_unique text; unique_count integer;
BEGIN
  IF to_regnamespace('freq') IS NULL THEN RAISE EXCEPTION 'FREQ schema missing; stop'; END IF;
  SELECT array_agg(c.relname::text),bool_and(c.relrowsecurity) INTO actual,all_rls FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='freq' AND c.relkind IN ('r','p');
  SELECT array_agg(version ORDER BY version) INTO versions FROM freq.schema_migrations;
  IF NOT coalesce(all_rls,false) THEN RAISE EXCEPTION 'FREQ RLS mismatch; stop';END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF has_schema_privilege(r,'freq','USAGE,CREATE') OR EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='freq' AND c.relkind IN ('r','p') AND has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) THEN RAISE EXCEPTION 'Direct-client FREQ grant; stop';END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname='freq' AND tablename IN ('story_memory','private_notes','family_letters','localized_drops','queued_listens','broadcast_requests','private_voice_messages')) OR has_table_privilege('service_role','freq.story_memory','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege('service_role','freq.private_notes','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege('service_role','freq.family_letters','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege('service_role','freq.localized_drops','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege('service_role','freq.queued_listens','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'Unexpected private data policy/grant; stop';END IF;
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
  SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='queued_listens';
  IF NOT coalesce(cols<@ARRAY['drop_id','permission_id','granted','expires'] AND ARRAY['drop_id','permission_id','granted','expires']<@cols,false)
     OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.queued_listens'::regclass AND contype='p')
     OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.queued_listens'::regclass AND confrelid='freq.drops'::regclass AND contype='f' AND confdeltype='c')
     OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.queued_listens'::regclass AND contype='c' AND conname='queued_listens_expiry_check') THEN RAISE EXCEPTION 'Unexpected queued-listen permission schema; stop';END IF;
  IF versions=ARRAY[1,2,3,4,5,6,7] AND actual<@expected AND expected<@actual THEN
    SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='episodes';
    IF NOT coalesce(cols<@ARRAY['id','station','day','status','audio','manifest','attempts','lease','revision','calls','listens','sent'] AND ARRAY['id','station','day','status','audio','manifest','attempts','lease','revision','calls','listens','sent']<@cols,false) THEN RAISE EXCEPTION 'Unexpected prior episode columns; stop';END IF;
    SELECT count(*),min(name) INTO unique_count,prior_unique FROM (
      SELECT c.conname::text AS name,array_agg(a.attname::text ORDER BY k.ord) AS names
      FROM pg_catalog.pg_constraint c CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY k(attnum,ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum
      WHERE c.conrelid='freq.episodes'::regclass AND c.contype='u' GROUP BY c.oid,c.conname
    ) k WHERE names=ARRAY['station','day'];
    IF unique_count<>1 OR (SELECT count(*) FROM pg_catalog.pg_constraint WHERE conrelid='freq.episodes'::regclass AND contype='u')<>1 THEN RAISE EXCEPTION 'Unexpected prior daily constraint; stop';END IF;
    ALTER TABLE freq.episodes ADD COLUMN edition integer NOT NULL DEFAULT 1;
    ALTER TABLE freq.episodes ADD CONSTRAINT episodes_edition_check CHECK(edition>=1);
    ALTER TABLE freq.episodes ADD CONSTRAINT episodes_station_day_edition_key UNIQUE(station,day,edition);
    EXECUTE format('ALTER TABLE freq.episodes DROP CONSTRAINT %I',prior_unique);
    CREATE TABLE freq.broadcast_requests(id text PRIMARY KEY,actor text NOT NULL,station text NOT NULL REFERENCES freq.stations(id) ON DELETE CASCADE,episode text,day text NOT NULL,outcome text NOT NULL CHECK(outcome IN ('created','reused','empty','retried')),created double precision NOT NULL);
    CREATE TABLE freq.private_voice_messages(id text PRIMARY KEY,station text NOT NULL REFERENCES freq.stations(id) ON DELETE CASCADE,sender text NOT NULL,recipient text NOT NULL,audio text NOT NULL,created double precision NOT NULL,duration double precision NOT NULL,CONSTRAINT private_voice_recipient_check CHECK(sender<>recipient),CONSTRAINT private_voice_duration_check CHECK(duration>=0.1 AND duration<=60.1));
    ALTER TABLE freq.broadcast_requests ENABLE ROW LEVEL SECURITY;
    ALTER TABLE freq.private_voice_messages ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE freq.broadcast_requests,freq.private_voice_messages FROM PUBLIC,anon,authenticated,service_role;
    CREATE INDEX broadcast_request_actor_idx ON freq.broadcast_requests(actor,station,created);
    CREATE INDEX private_voice_sender_idx ON freq.private_voice_messages(sender,created);
    CREATE INDEX private_voice_recipient_idx ON freq.private_voice_messages(recipient,created);
    INSERT INTO freq.schema_migrations VALUES(8,EXTRACT(EPOCH FROM clock_timestamp()));
  ELSIF NOT (versions=ARRAY[1,2,3,4,5,6,7,8] AND actual<@(expected||ARRAY['broadcast_requests','private_voice_messages']) AND (expected||ARRAY['broadcast_requests','private_voice_messages'])<@actual) THEN
    RAISE EXCEPTION 'Unexpected FREQ schema or migration ledger; stop';
  END IF;
  SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='episodes';
  IF NOT coalesce(cols<@ARRAY['id','station','day','status','audio','manifest','attempts','lease','revision','calls','listens','sent','edition'] AND ARRAY['id','station','day','status','audio','manifest','attempts','lease','revision','calls','listens','sent','edition']<@cols,false)
     OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.episodes'::regclass AND contype='c' AND conname='episodes_edition_check')
     OR (SELECT count(*) FROM pg_catalog.pg_constraint WHERE conrelid='freq.episodes'::regclass AND contype='u')<>1
     OR NOT EXISTS(SELECT 1 FROM (
       SELECT array_agg(a.attname::text ORDER BY k.ord) AS names FROM pg_catalog.pg_constraint c CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY k(attnum,ord)
       JOIN pg_catalog.pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum WHERE c.conrelid='freq.episodes'::regclass AND c.contype='u' GROUP BY c.oid
     ) x WHERE names=ARRAY['station','day','edition']) THEN RAISE EXCEPTION 'Unexpected edition constraint; stop';END IF;
  SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='broadcast_requests';
  IF NOT coalesce(cols<@ARRAY['id','actor','station','episode','day','outcome','created'] AND ARRAY['id','actor','station','episode','day','outcome','created']<@cols,false)
    OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.broadcast_requests'::regclass AND contype='p')
    OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.broadcast_requests'::regclass AND confrelid='freq.stations'::regclass AND contype='f' AND confdeltype='c')
    OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.broadcast_requests'::regclass AND contype='c' AND conname='broadcast_requests_outcome_check') THEN RAISE EXCEPTION 'Unexpected broadcast request schema; stop';END IF;
  SELECT array_agg(column_name::text) INTO cols FROM information_schema.columns WHERE table_schema='freq' AND table_name='private_voice_messages';
  IF NOT coalesce(cols<@ARRAY['id','station','sender','recipient','audio','created','duration'] AND ARRAY['id','station','sender','recipient','audio','created','duration']<@cols,false)
    OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.private_voice_messages'::regclass AND contype='p')
    OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.private_voice_messages'::regclass AND confrelid='freq.stations'::regclass AND contype='f' AND confdeltype='c')
    OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.private_voice_messages'::regclass AND contype='c' AND conname='private_voice_recipient_check')
    OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='freq.private_voice_messages'::regclass AND contype='c' AND conname='private_voice_duration_check') THEN RAISE EXCEPTION 'Unexpected private voice schema; stop';END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_table_privilege(r,'freq.broadcast_requests','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege(r,'freq.private_voice_messages','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN RAISE EXCEPTION 'Unexpected v8 private grant; stop';END IF;
  END LOOP;
END $$;
COMMIT;
