-- FREQ private realtime refresh signals (optional operator installation).
-- Requires the reviewed FREQ schema v3 through v8 and Supabase Realtime. This file does
-- not add app tables, expose rows, alter Auth/Storage, or create scheduled pings.
-- Use only in the dedicated FREQ project after reviewing existing policies.
BEGIN;
SELECT pg_advisory_xact_lock(8142298);
DO $$
DECLARE
  expected text[] := ARRAY['profiles','stations','members','invites','drops','episodes','replies','garbage','schema_migrations','object_staging','upload_requests','service_status','story_memory'];
  actual text[];
  versions integer[];
  rls boolean;
BEGIN
  IF to_regnamespace('freq') IS NULL OR to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NULL
    OR to_regprocedure('realtime.topic()') IS NULL THEN RAISE EXCEPTION 'Expected FREQ and Supabase Realtime are unavailable'; END IF;
  SELECT array_agg(c.relname::text),bool_and(c.relrowsecurity) INTO actual,rls FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='freq' AND c.relkind IN ('r','p');
  SELECT array_agg(version ORDER BY version) INTO versions FROM freq.schema_migrations;
  IF versions=ARRAY[1,2,3,4,5,6,7,8] THEN expected:=expected||ARRAY['private_notes','family_letters','localized_drops','queued_listens','broadcast_requests','private_voice_messages']; ELSIF versions=ARRAY[1,2,3,4,5,6,7] THEN expected:=expected||ARRAY['private_notes','family_letters','localized_drops','queued_listens']; ELSIF versions=ARRAY[1,2,3,4,5,6] THEN expected:=expected||ARRAY['private_notes','family_letters','localized_drops']; ELSIF versions=ARRAY[1,2,3,4,5] THEN expected:=expected||ARRAY['private_notes','family_letters']; ELSIF versions=ARRAY[1,2,3,4] THEN expected:=expected||ARRAY['private_notes']; ELSIF versions IS DISTINCT FROM ARRAY[1,2,3] THEN RAISE EXCEPTION 'Unexpected FREQ schema version; stop'; END IF;
  IF NOT coalesce(rls,false) OR NOT coalesce(actual<@expected AND expected<@actual,false) THEN RAISE EXCEPTION 'Unexpected FREQ manifest; stop'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='realtime' AND c.relname='messages' AND c.relrowsecurity) THEN RAISE EXCEPTION 'Realtime messages RLS unavailable'; END IF;
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname='realtime' AND tablename='messages'
    AND roles && ARRAY['anon','authenticated','public']::name[] AND policyname NOT IN ('freq_refresh_read','freq_refresh_guard','freq_refresh_no_client_send')) THEN
    RAISE EXCEPTION 'Unexpected client Realtime policies; review without weakening or deleting them';
  END IF;
END $$;

-- Subscribe only to your own opaque Auth UUID topic. Restrictive guards are
-- scoped to FREQ's prefix; they do not authorize or modify unrelated topics.
DROP POLICY IF EXISTS freq_refresh_read ON realtime.messages;
DROP POLICY IF EXISTS freq_refresh_guard ON realtime.messages;
DROP POLICY IF EXISTS freq_refresh_no_client_send ON realtime.messages;
CREATE POLICY freq_refresh_read ON realtime.messages FOR SELECT TO authenticated USING (
  extension::text='broadcast' AND topic=(select realtime.topic()) AND
  topic=('freq:user:'||(select auth.uid())::text)
);
CREATE POLICY freq_refresh_guard ON realtime.messages AS RESTRICTIVE FOR SELECT TO public USING (
  (coalesce(topic,'') NOT LIKE 'freq:user:%' AND coalesce((select realtime.topic()),'') NOT LIKE 'freq:user:%') OR
  (extension::text='broadcast' AND topic=(select realtime.topic()) AND topic=('freq:user:'||(select auth.uid())::text))
);
CREATE POLICY freq_refresh_no_client_send ON realtime.messages AS RESTRICTIVE FOR INSERT TO public WITH CHECK (
  coalesce(topic,'') NOT LIKE 'freq:user:%' AND coalesce((select realtime.topic()),'') NOT LIKE 'freq:user:%'
);

-- Per-transaction deduplication is bounded and local to the DB transaction.
-- Realtime's WAL only emits a committed message. If the optional provider or
-- its partition is unavailable, a failed refresh signal never blocks a write.
CREATE OR REPLACE FUNCTION freq.realtime_refresh_user(person_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE seen text;
BEGIN
  IF person_id IS NULL OR person_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN; END IF;
  seen:=coalesce(current_setting('freq.refresh_recipients',true),'');
  IF person_id=ANY(string_to_array(seen,',')) OR length(seen)>=128*37-1 THEN RETURN; END IF;
  PERFORM set_config('freq.refresh_recipients',concat_ws(',',nullif(seen,''),person_id),true);
  BEGIN
    PERFORM realtime.send(payload=>'{"type":"refresh"}'::jsonb,event=>'refresh',topic=>'freq:user:'||person_id,private=>true);
  EXCEPTION WHEN OTHERS THEN
    -- Never include a user ID, SQL error or private content in logs. REST
    -- reconciliation is canonical when this best-effort signal is lost.
    RETURN;
  END;
END $$;
REVOKE ALL ON FUNCTION freq.realtime_refresh_user(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION freq.realtime_refresh_station(station_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE recipient text;
BEGIN
  IF station_id IS NULL THEN RETURN; END IF;
  FOR recipient IN SELECT person FROM freq.members WHERE station=station_id ORDER BY person LIMIT 128 LOOP
    PERFORM freq.realtime_refresh_user(recipient);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION freq.realtime_refresh_station(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION freq.realtime_refresh_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE station_id text; recipient_id text; source_id text; person_id text;
BEGIN
  IF TG_TABLE_SCHEMA <> 'freq' THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME='members' THEN
    IF TG_OP='DELETE' THEN
      station_id:=OLD.station;
      -- The removed listener gets one last private refresh to clear access.
      PERFORM freq.realtime_refresh_user(OLD.person);
    ELSE station_id:=NEW.station; END IF;
    PERFORM freq.realtime_refresh_station(station_id);
  ELSIF TG_TABLE_NAME='stations' THEN
    IF TG_OP='UPDATE' AND (OLD.name,OLD.freq,OLD.zone,OLD.alarm,OLD.lang) IS DISTINCT FROM (NEW.name,NEW.freq,NEW.zone,NEW.alarm,NEW.lang) THEN
      PERFORM freq.realtime_refresh_station(NEW.id);
    END IF;
  ELSIF TG_TABLE_NAME='drops' THEN
    IF TG_OP='DELETE' THEN station_id:=OLD.station;
    ELSIF TG_OP='INSERT' THEN station_id:=NEW.station;
    ELSIF (OLD.episode,OLD.consent) IS DISTINCT FROM (NEW.episode,NEW.consent) THEN station_id:=NEW.station; END IF;
    PERFORM freq.realtime_refresh_station(station_id);
  ELSIF TG_TABLE_NAME='episodes' THEN
    IF TG_OP='DELETE' THEN station_id:=OLD.station;
    ELSIF TG_OP='INSERT' THEN station_id:=NEW.station;
    ELSIF (OLD.status,OLD.revision) IS DISTINCT FROM (NEW.status,NEW.revision) THEN station_id:=NEW.station; END IF;
    PERFORM freq.realtime_refresh_station(station_id);
  ELSIF TG_TABLE_NAME='replies' THEN
    -- Not a station broadcast. The sender has their own successful REST
    -- mutation response; only the intended recipient receives this hint.
    IF TG_OP='DELETE' THEN recipient_id:=OLD.recipient;source_id:=OLD.source;
    ELSE recipient_id:=NEW.recipient;source_id:=NEW.source;END IF;
    IF EXISTS(SELECT 1 FROM freq.drops d JOIN freq.members m ON m.station=d.station WHERE d.id=source_id AND m.person=recipient_id) THEN
      PERFORM freq.realtime_refresh_user(recipient_id);
    END IF;
  ELSIF TG_TABLE_NAME='invites' THEN
    IF TG_OP='DELETE' THEN station_id:=OLD.station;
    ELSIF TG_OP='INSERT' THEN station_id:=NEW.station;
    ELSIF (OLD.remaining,OLD.expires) IS DISTINCT FROM (NEW.remaining,NEW.expires) THEN station_id:=NEW.station; END IF;
    SELECT s.owner INTO recipient_id FROM freq.stations s JOIN freq.members m ON m.station=s.id AND m.person=s.owner WHERE s.id=station_id;
    PERFORM freq.realtime_refresh_user(recipient_id);
  ELSIF TG_TABLE_NAME='profiles' THEN
    IF OLD.name IS DISTINCT FROM NEW.name THEN
      FOR station_id IN SELECT station FROM freq.members WHERE person=NEW.id ORDER BY station LIMIT 128 LOOP
        PERFORM freq.realtime_refresh_station(station_id);
      END LOOP;
    END IF;
  ELSIF TG_TABLE_NAME='private_voice_messages' THEN
    -- Direct recipient only. No message IDs, names, text, audio or public
    -- station refresh. The sender has their own confirmed REST response.
    IF TG_OP='DELETE' THEN recipient_id:=OLD.recipient;station_id:=OLD.station;
    ELSE recipient_id:=NEW.recipient;station_id:=NEW.station;END IF;
    IF EXISTS(SELECT 1 FROM freq.members WHERE station=station_id AND person=recipient_id) THEN
      PERFORM freq.realtime_refresh_user(recipient_id);
    END IF;
  ELSIF TG_TABLE_NAME='queued_listens' THEN
    IF TG_OP='DELETE' THEN source_id:=OLD.drop_id;ELSE source_id:=NEW.drop_id;END IF;
    SELECT station INTO station_id FROM freq.drops WHERE id=source_id;
    PERFORM freq.realtime_refresh_station(station_id);
  ELSIF TG_TABLE_NAME='story_memory' THEN
    IF TG_OP='UPDATE' AND OLD.category IS NOT DISTINCT FROM NEW.category THEN RETURN NULL;END IF;
    IF TG_OP='DELETE' THEN source_id:=OLD.drop_id;ELSE source_id:=NEW.drop_id;END IF;
    SELECT station INTO station_id FROM freq.drops WHERE id=source_id;
    PERFORM freq.realtime_refresh_station(station_id);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION freq.realtime_refresh_change() FROM PUBLIC,anon,authenticated,service_role;

-- Only these explicitly named triggers are owned by this optional feature.
DROP TRIGGER IF EXISTS freq_refresh_members ON freq.members;
CREATE TRIGGER freq_refresh_members AFTER INSERT OR DELETE ON freq.members FOR EACH ROW EXECUTE FUNCTION freq.realtime_refresh_change();
DROP TRIGGER IF EXISTS freq_refresh_stations ON freq.stations;
CREATE TRIGGER freq_refresh_stations AFTER UPDATE OF name,freq,zone,alarm,lang ON freq.stations FOR EACH ROW EXECUTE FUNCTION freq.realtime_refresh_change();
DROP TRIGGER IF EXISTS freq_refresh_drops ON freq.drops;
CREATE TRIGGER freq_refresh_drops AFTER INSERT OR DELETE OR UPDATE OF episode,consent ON freq.drops FOR EACH ROW EXECUTE FUNCTION freq.realtime_refresh_change();
DROP TRIGGER IF EXISTS freq_refresh_episodes ON freq.episodes;
CREATE TRIGGER freq_refresh_episodes AFTER INSERT OR DELETE OR UPDATE OF status,revision ON freq.episodes FOR EACH ROW EXECUTE FUNCTION freq.realtime_refresh_change();
DROP TRIGGER IF EXISTS freq_refresh_replies ON freq.replies;
CREATE TRIGGER freq_refresh_replies AFTER INSERT OR DELETE ON freq.replies FOR EACH ROW EXECUTE FUNCTION freq.realtime_refresh_change();
DROP TRIGGER IF EXISTS freq_refresh_invites ON freq.invites;
CREATE TRIGGER freq_refresh_invites AFTER INSERT OR DELETE OR UPDATE OF remaining,expires ON freq.invites FOR EACH ROW EXECUTE FUNCTION freq.realtime_refresh_change();
DROP TRIGGER IF EXISTS freq_refresh_profiles ON freq.profiles;
CREATE TRIGGER freq_refresh_profiles AFTER UPDATE OF name ON freq.profiles FOR EACH ROW EXECUTE FUNCTION freq.realtime_refresh_change();
DROP TRIGGER IF EXISTS freq_refresh_memory ON freq.story_memory;
CREATE TRIGGER freq_refresh_memory AFTER INSERT OR DELETE OR UPDATE OF category ON freq.story_memory FOR EACH ROW EXECUTE FUNCTION freq.realtime_refresh_change();
-- v7 adds only an opaque refresh signal; v3-v6 remain supported.
DO $$ BEGIN
  IF to_regclass('freq.queued_listens') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS freq_refresh_queued_listens ON freq.queued_listens;
    CREATE TRIGGER freq_refresh_queued_listens AFTER INSERT OR UPDATE OR DELETE ON freq.queued_listens FOR EACH ROW EXECUTE FUNCTION freq.realtime_refresh_change();
  END IF;
END $$;
-- v8 private voice grants refresh the recipient only, never the station.
DO $$ BEGIN
  IF to_regclass('freq.private_voice_messages') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS freq_refresh_private_voices ON freq.private_voice_messages;
    CREATE TRIGGER freq_refresh_private_voices AFTER INSERT OR DELETE ON freq.private_voice_messages FOR EACH ROW EXECUTE FUNCTION freq.realtime_refresh_change();
  END IF;
END $$;
COMMIT;
