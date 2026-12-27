"""Real local PostgreSQL tests; Vault and pg_net are inert fixture substitutes.

No user database, external connection or credentials. Skip when a local
PostgreSQL server toolchain isn't installed, or if running as root.
"""
from datetime import datetime, timezone
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from zoneinfo import ZoneInfo

import pytest
from backend.server_security import scheduler_signature_valid

ROOT = Path(__file__).resolve().parents[2]

@pytest.fixture(scope="module")
def pg():
    if getattr(os, "geteuid", lambda: 1)() == 0 or not shutil.which("pg_config"):
        pytest.skip("Local non-root PostgreSQL server toolchain required")
    bindir = Path(subprocess.check_output(["pg_config","--bindir"], text=True).strip())
    if not all((bindir/name).is_file() for name in ("initdb","pg_ctl","postgres")):
        pytest.skip("Local PostgreSQL server executables unavailable")
    import psycopg
    with tempfile.TemporaryDirectory(prefix="freq-cron-pg-", dir="/tmp") as work:
        root = Path(work)
        data = root/"data"
        socket = root/"sock"
        socket.mkdir(mode=0o700)
        # Unique private Unix socket path, no TCP listener.
        subprocess.run([bindir/"initdb","-D",data,"--auth-local=trust",
            "--auth-host=reject","--no-locale","--encoding=UTF8","--username=freq_fixture",
            "--no-sync"],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
        subprocess.run([bindir/"pg_ctl","-D",data,"-l",root/"postgres.log","-w","start",
            "-o",f"-c listen_addresses='' -p 55491 -k {socket}"],check=True,
            stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
        try:
            with psycopg.connect(host=str(socket),port=55491,user="freq_fixture",dbname="postgres",
                                 autocommit=True,connect_timeout=5) as conn:
                conn.execute("""
                create role anon nologin;
                create role authenticated nologin;
                create role service_role nologin;
                create schema freq;
                create schema extensions;
                create extension pgcrypto with schema extensions;
                create schema vault;
                create table vault.decrypted_secrets(name text,decrypted_secret text);
                create schema net;
                create table net.requests(id bigserial primary key,url text,body jsonb,headers jsonb,timeout integer);
                create function net.http_post(url text,body jsonb default '{}',params jsonb default '{}',
                    headers jsonb default '{}',timeout_milliseconds integer default 2000)
                    returns bigint language sql as $$
                    insert into net.requests(url,body,headers,timeout) values ($1,$2,$4,$5) returning id
                    $$;
                create table freq.stations(id text primary key,zone text,alarm text);
                create table freq.drops(id text primary key,station text,episode text,created double precision);
                create table freq.episodes(id text primary key,station text,day text,status text,
                    attempts integer,lease double precision,unique(station,day));
                create table freq.service_status(name text primary key,updated double precision,status text);
                """)
                conn.execute((ROOT/"scripts/sql/supabase-cron.sql").read_text())
                yield conn
        finally:
            subprocess.run([bindir/"pg_ctl","-D",data,"-m","fast","-w","stop"],check=True,
                           stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)


def test_sql_cutoff_matches_python_zoneinfo(pg):
    # Includes a spring gap, autumn repeat, half-hour change, and standard
    # offset cases. Compare the exact instant, not only formatted local time.
    cases = [
        ("UTC",datetime(2027,1,1,20)),
        ("Asia/Kolkata",datetime(2027,1,1,20)),
        ("America/New_York",datetime(2027,3,14,2,30)),
        ("America/New_York",datetime(2027,11,7,1,30)),
        ("Australia/Lord_Howe",datetime(2027,4,4,1,45)),
        ("Europe/London",datetime(2027,10,31,1,30)),
    ]
    for zone,wall in cases:
        actual=pg.execute("select freq.cron_wall_time(%s,%s)",(wall,zone)).fetchone()[0]
        assert actual.timestamp()==wall.replace(tzinfo=ZoneInfo(zone),fold=0).timestamp()
    for role in ("anon","authenticated","service_role"):
        assert pg.execute("select has_function_privilege(%s,'freq.cron_wake_due()','EXECUTE')",(role,)).fetchone()==(False,)


def test_sql_due_data_and_recovery_only(pg):
    pg.execute("truncate freq.stations,freq.drops,freq.episodes")
    at=lambda h,m:datetime(2027,1,1,h,m,tzinfo=timezone.utc)
    due=lambda t:pg.execute("select freq.cron_has_due(%s)",(t,)).fetchone()[0]
    pg.execute("insert into freq.stations values ('fixture','Asia/Kolkata','20:00')")
    assert not due(at(14,30))
    pg.execute("insert into freq.drops values ('drop','fixture',null,%s)",(at(14,20).timestamp(),))
    assert not due(at(14,29)) and due(at(14,30))
    pg.execute("insert into freq.episodes values ('e','fixture','2027-01-01','ready',1,0)")
    assert not due(at(14,30))  # same local day never triggers again
    assert due(datetime(2027,1,2,14,30,tzinfo=timezone.utc))
    pg.execute("update freq.drops set episode='e'")
    pg.execute("update freq.episodes set status='queued',attempts=1,lease=%s",(at(15,0).timestamp(),))
    assert not due(at(14,30)) and due(at(15,1))
    pg.execute("update freq.episodes set status='working',attempts=3")
    assert due(at(15,1))  # expired final attempt must be marked failed
    pg.execute("update freq.episodes set status='failed'")
    assert not due(at(15,1))


def test_sql_wake_is_throttled_signed_and_idle_only(pg):
    pg.execute("truncate freq.stations,freq.drops,freq.episodes,freq.service_status,net.requests,vault.decrypted_secrets")
    key="ab"*32
    target="https://freq-fixture.onrender.com/internal/scheduler/wake"
    pg.execute("insert into vault.decrypted_secrets values ('freq_scheduler_url',%s),('freq_scheduler_secret',%s)",(target,key))
    wake=lambda:pg.execute("select freq.cron_wake_due()").fetchone()[0]
    assert wake() is None
    pg.execute("insert into freq.stations values ('fixture','UTC','00:00')")
    pg.execute("insert into freq.drops values ('drop','fixture',null,extract(epoch from now())-86400)")
    pg.execute("insert into freq.service_status values ('worker',extract(epoch from now()),'online')")
    assert wake() is None
    pg.execute("update freq.service_status set updated=updated-300 where name='worker'")
    req=wake();assert isinstance(req,int)
    assert wake() is None
    assert pg.execute("select count(*) from net.requests").fetchone()==(1,)
    actual,body,headers,timeout=pg.execute("select url,body,headers,timeout from net.requests where id=%s",(req,)).fetchone()
    assert actual==target and body=={} and timeout==120000
    assert set(headers)=={"Content-Type","X-Freq","X-Freq-Scheduler-Timestamp","X-Freq-Scheduler-Signature"}
    assert key not in str(headers) and headers["X-Freq"]=="1"
    assert scheduler_signature_valid(key,headers["X-Freq-Scheduler-Timestamp"],headers["X-Freq-Scheduler-Signature"],datetime.now(timezone.utc).timestamp())
    assert pg.execute("select count(*) from freq.episodes").fetchone()==(0,) # DB Cron does not claim jobs
    pg.execute("update freq.service_status set updated=updated-181 where name='cron-wake'")
    assert isinstance(wake(),int) # retry only when still due
    pg.execute("update freq.service_status set updated=updated-181 where name='cron-wake'")
    pg.execute("update vault.decrypted_secrets set decrypted_secret='https://example.invalid/internal/scheduler/wake' where name='freq_scheduler_url'")
    with pytest.raises(Exception,match="configuration missing or invalid"):
        wake()
    assert pg.execute("select count(*) from net.requests").fetchone()==(2,)


def test_private_memory_v3_migration_is_additive_idempotent_and_fail_closed(pg):
    """Run real PostgreSQL migration in a separate disposable database."""
    import psycopg
    from psycopg.rows import dict_row
    from backend.server_security import verify_existing_freq_schema
    from uuid import uuid4
    database="freq_memory_"+uuid4().hex[:12]
    pg.execute("create database "+database)
    try:
        with psycopg.connect(host=pg.info.host,port=pg.info.port,user=pg.info.user,dbname=database,autocommit=True,row_factory=dict_row) as db:
            db.execute("create schema freq")
            expected={"profiles","stations","members","invites","drops","episodes","replies","garbage","schema_migrations","object_staging","upload_requests","service_status"}
            for name in sorted(expected):
                fields="version integer primary key, applied double precision" if name=="schema_migrations" else "id text primary key"
                db.execute(f"create table freq.{name} ({fields}); alter table freq.{name} enable row level security")
            db.execute("revoke all on schema freq from public,anon,authenticated,service_role")
            db.execute("revoke all on all tables in schema freq from public,anon,authenticated,service_role")
            db.execute("insert into freq.schema_migrations values (1,0),(2,0); insert into freq.drops values ('existing-fictional-recording')")
            sql=(ROOT/"scripts/sql/memory-v3.sql").read_text()
            db.execute("create table freq.unexpected(id text); alter table freq.unexpected enable row level security")
            with pytest.raises(psycopg.Error): db.execute(sql)
            db.execute("rollback")
            assert db.execute("select max(version) as v from freq.schema_migrations").fetchone()["v"]==2
            assert db.execute("select to_regclass('freq.story_memory') as n").fetchone()["n"] is None
            db.execute("drop table freq.unexpected")
            db.execute(sql);db.execute(sql)
            assert db.execute("select count(*) as n from freq.story_memory").fetchone()["n"]==0
            assert db.execute("select count(*) as n from freq.drops").fetchone()["n"]==1
            def q(query,**args):return db.execute(query.replace(":role","%(role)s"),args).fetchall()
            verify_existing_freq_schema(q,expected|{"story_memory"},3)
            db.execute("grant select on freq.story_memory to authenticated")
            with pytest.raises(RuntimeError): verify_existing_freq_schema(q,expected|{"story_memory"},3)
            with pytest.raises(psycopg.Error): db.execute(sql)
            db.execute("rollback");db.execute("revoke select on freq.story_memory from authenticated")
            verify_existing_freq_schema(q,expected|{"story_memory"},3)
            db.execute("insert into freq.story_memory(drop_id,permission_id) values ('existing-fictional-recording','fixture')")
            db.execute("delete from freq.drops where id='existing-fictional-recording'")
            assert db.execute("select count(*) as n from freq.story_memory").fetchone()["n"]==0
    finally:
        pg.execute("drop database "+database)


def test_private_realtime_routes_only_committed_opaque_user_refreshes(pg):
    """Real disposable PostgreSQL RLS and triggers, inert realtime.send stub."""
    import psycopg
    from psycopg.rows import dict_row
    from backend.server_security import realtime_ready
    from uuid import uuid4
    dbname="freq_realtime_"+uuid4().hex[:12]
    A="a3409651-17b3-4578-8f71-394e5c4f7b30";B="b3409651-17b3-4578-8f71-394e5c4f7b30";C="c3409651-17b3-4578-8f71-394e5c4f7b30"
    pg.execute("create database "+dbname)
    try:
        with psycopg.connect(host=pg.info.host,port=pg.info.port,user=pg.info.user,dbname=dbname,autocommit=True,row_factory=dict_row) as db:
            db.execute("""
                create schema freq; create schema auth; create schema realtime;
                create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
                create function realtime.topic() returns text language sql stable as $$select current_setting('realtime.topic',true)$$;
                create table realtime.messages(id bigserial primary key, topic text, extension text, event text, payload jsonb, private boolean);
                alter table realtime.messages enable row level security;
                grant usage on schema auth,realtime to anon,authenticated;
                grant select,insert on realtime.messages to anon,authenticated;
                grant usage on sequence realtime.messages_id_seq to anon,authenticated;
                create function realtime.send(payload jsonb,event text,topic text,private boolean) returns void language plpgsql as $$
                begin
                 if current_setting('fixture.signal_failure',true)='1' then raise exception 'Synthetic failure';end if;
                 insert into realtime.messages(topic,extension,event,payload,private) values($3,'broadcast',$2,$1,$4);
                end$$;
                create table freq.profiles(id text primary key,name text);
                create table freq.stations(id text primary key,owner text,name text,freq text,zone text,alarm text,lang text);
                create table freq.members(station text,person text,primary key(station,person));
                create table freq.invites(token text primary key,station text,remaining integer,expires bigint);
                create table freq.drops(id text primary key,station text,author text,episode text,consent integer,captions text);
                create table freq.episodes(id text primary key,station text,status text,revision integer,calls integer,sent integer);
                create table freq.replies(id text primary key,sender text,recipient text,source text,audio text);
                create table freq.story_memory(drop_id text primary key,category text,embedding text);
                create table freq.schema_migrations(version integer primary key,applied double precision);
                insert into freq.schema_migrations values (1,0),(2,0),(3,0);
            """)
            expected={"profiles","stations","members","invites","drops","episodes","replies","garbage","schema_migrations","object_staging","upload_requests","service_status","story_memory"}
            for name in sorted(expected):
                if name in {"garbage","object_staging","upload_requests","service_status"}:db.execute(f"create table freq.{name}(id text primary key)")
                db.execute(f"alter table freq.{name} enable row level security")
            db.execute("revoke all on schema freq from public,anon,authenticated,service_role; revoke all on all tables in schema freq from public,anon,authenticated,service_role")
            for person in (A,B,C):db.execute("insert into freq.profiles values (%s,'Fictional')",(person,))
            db.execute("insert into freq.stations values ('s',%s,'Fixture Family','98.3','UTC','20:00','en-IN'),('other',%s,'Other','101.1','UTC','20:00','en-IN')",(A,C))
            db.execute("insert into freq.members values ('s',%s),('s',%s),('other',%s)",(A,B,C))
            db.execute("insert into freq.drops values ('d','s',%s,'e',1,'private caption never broadcast')",(A,))
            db.execute("insert into freq.episodes values ('e','s','ready',1,0,0)")
            def q(sql,**args):return db.execute(sql,args or None).fetchall()
            assert not realtime_ready(q)
            script=(ROOT/"scripts/sql/supabase-realtime.sql").read_text()
            db.execute("create policy broad_fixture on realtime.messages for select to authenticated using(true)")
            with pytest.raises(psycopg.Error):db.execute(script)
            db.execute("rollback;drop policy broad_fixture on realtime.messages")
            db.execute(script);db.execute(script)
            assert realtime_ready(q)
            assert not db.execute("select * from realtime.messages").fetchall()
            def events():
                rows=db.execute("select topic,event,payload,private from realtime.messages order by id").fetchall()
                assert all(r["event"]=="refresh" and r["payload"]=={"type":"refresh"} and r["private"] is True for r in rows)
                return [r["topic"] for r in rows]
            def clear():db.execute("truncate realtime.messages")
            def topics(*people):return sorted("freq:user:"+p for p in people)
            with db.transaction():
                db.execute("update freq.stations set name='Changed' where id='s'")
                db.execute("update freq.episodes set status='working',revision=2 where id='e'")
                db.execute("update freq.episodes set status='ready' where id='e'")
            assert sorted(events())==topics(A,B) # exactly once per user/transaction, no outsider
            clear();db.execute("update freq.episodes set calls=10,sent=2 where id='e'");assert events()==[]
            db.execute("update freq.drops set captions='changed private caption' where id='d'");assert events()==[]
            db.execute("insert into freq.replies values ('r',%s,%s,'d','PRIVATE-OBJECT-KEY')",(A,B));assert events()==topics(B)
            clear();db.execute("delete from freq.replies where id='r'");assert events()==topics(B)
            clear();db.execute("insert into freq.invites values ('secret-digest','s',5,99)");assert events()==topics(A)
            clear();db.execute("insert into freq.story_memory values ('d','uncategorized','private embedding')");assert sorted(events())==topics(A,B)
            clear();db.execute("update freq.story_memory set embedding='new cache' where drop_id='d'");assert events()==[]
            db.execute("update freq.story_memory set category='memories' where drop_id='d'");assert sorted(events())==topics(A,B)
            clear()
            with pytest.raises(RuntimeError):
                with db.transaction():
                    db.execute("update freq.stations set name='Rolled back' where id='s'")
                    raise RuntimeError("fixture rollback")
            assert events()==[]
            with db.transaction():
                db.execute("select set_config('fixture.signal_failure','1',true)")
                db.execute("update freq.stations set name='Safe even without signal' where id='s'")
            assert events()==[] and db.execute("select name from freq.stations where id='s'").fetchone()["name"]=="Safe even without signal"
            db.execute("delete from freq.members where station='s' and person=%s",(B,));assert sorted(events())==topics(A,B)
            clear();db.execute("update freq.stations set name='Only current member' where id='s'");assert events()==topics(A)
            # Bounded global fan-out across different trigger targets, not merely one station.
            clear()
            with db.transaction():
                for i in range(140):
                    db.execute("select freq.realtime_refresh_user(%s)",(str(uuid4()),))
            assert len(events())==128 and len(set(events()))==128
            clear();db.execute("update freq.stations set name='Other changes' where id='other'");assert events()==topics(C)
            db.execute("update freq.stations set name='Owner changes' where id='s'");assert sorted(events())==topics(A,C)
            def read_as(person,topic):
                with db.transaction():
                    db.execute("set local role authenticated")
                    db.execute("select set_config('request.jwt.claim.sub',%s,true),set_config('realtime.topic',%s,true)",(person,topic))
                    return [r["topic"] for r in db.execute("select topic from realtime.messages order by id").fetchall()]
            assert read_as(A,"freq:user:"+A)==topics(A)
            assert read_as(B,"freq:user:"+A)==[] and read_as(C,"freq:user:"+A)==[]
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                with db.transaction():
                    db.execute("set local role authenticated")
                    db.execute("select set_config('request.jwt.claim.sub',%s,true),set_config('realtime.topic',%s,true)",(A,"freq:user:"+A))
                    db.execute("insert into realtime.messages(topic,extension,event,payload,private) values (%s,'broadcast','refresh','{}',true)",("freq:user:"+A,))
            db.execute("create policy broad_fixture on realtime.messages for select to authenticated using(true)")
            assert not realtime_ready(q) # capability fails closed even with unexpected policy
            assert read_as(B,"freq:user:"+A)==[] # restrictive guard still prevents cross-user read
            db.execute("drop policy broad_fixture on realtime.messages")
            assert realtime_ready(q)
            for role in ("anon","authenticated","service_role"):
                assert not db.execute("select has_function_privilege(%s,'freq.realtime_refresh_user(text)','EXECUTE') as yes",(role,)).fetchone()["yes"]
            # Installing Phase 6B's optional transport on v4 must not send
            # private note text or any note-update hint to station members.
            db.execute("create table freq.private_notes(drop_id text primary key,note_text text);alter table freq.private_notes enable row level security;insert into freq.schema_migrations values(4,0)")
            db.execute(script);assert realtime_ready(q)
            clear();db.execute("insert into freq.private_notes values ('d','Private note not broadcast')");assert events()==[]
            db.execute("create table freq.family_letters(id text primary key,body text);alter table freq.family_letters enable row level security;insert into freq.schema_migrations values(5,0)")
            db.execute(script)
            clear();db.execute("insert into freq.family_letters values ('l','Private letter not broadcast')");assert events()==[]
            db.execute("create table freq.localized_drops(id text primary key,audio text);alter table freq.localized_drops enable row level security;insert into freq.schema_migrations values(6,0)")
            db.execute(script)
            clear();db.execute("insert into freq.localized_drops values ('l','opaque-audio')");assert events()==[]
            # v7 grants/revocations deliver only the same opaque account refresh.
            db.execute("create table freq.queued_listens(drop_id text primary key,permission_id text,expires double precision);alter table freq.queued_listens enable row level security;insert into freq.schema_migrations values(7,0)")
            assert not realtime_ready(q) # old eight triggers are not enough
            db.execute(script);assert realtime_ready(q)
            clear();db.execute("insert into freq.queued_listens values ('d','opaque-permission',99)")
            assert sorted(events())==topics(A) # B was removed earlier; C is another station
            clear();db.execute("delete from freq.queued_listens where drop_id='d'");assert sorted(events())==topics(A)
            db.execute("alter table freq.queued_listens disable trigger freq_refresh_queued_listens");assert not realtime_ready(q)
            db.execute("alter table freq.queued_listens enable trigger freq_refresh_queued_listens");assert realtime_ready(q)
            # v8 private audio events notify only an authorized recipient.
            db.execute("create table freq.broadcast_requests(id text primary key);alter table freq.broadcast_requests enable row level security;create table freq.private_voice_messages(id text primary key,station text,sender text,recipient text,audio text);alter table freq.private_voice_messages enable row level security;insert into freq.schema_migrations values(8,0)")
            assert not realtime_ready(q)
            db.execute(script);assert realtime_ready(q)
            db.execute("insert into freq.members values ('s',%s)",(B,))
            clear();db.execute("insert into freq.private_voice_messages values ('p','s',%s,%s,'private-object')",(A,B))
            assert events()==topics(B)
            clear();db.execute("delete from freq.private_voice_messages where id='p'");assert events()==topics(B)
            clear();db.execute("insert into freq.private_voice_messages values ('x','s',%s,%s,'unrelated-object')",(A,C))
            assert events()==[]
            db.execute("alter table freq.private_voice_messages disable trigger freq_refresh_private_voices");assert not realtime_ready(q)
            db.execute("alter table freq.private_voice_messages enable trigger freq_refresh_private_voices");assert realtime_ready(q)
            db.execute("alter table freq.members disable trigger freq_refresh_members");assert not realtime_ready(q)
    finally:
        pg.execute("drop database "+dbname)


def test_private_notes_v4_migration_preserves_existing_private_data_and_fails_closed(pg):
    import psycopg
    from psycopg.rows import dict_row
    from backend.server_security import verify_existing_freq_schema
    from uuid import uuid4
    database="freq_notes_"+uuid4().hex[:12];pg.execute("create database "+database)
    try:
        with psycopg.connect(host=pg.info.host,port=pg.info.port,user=pg.info.user,dbname=database,autocommit=True,row_factory=dict_row) as db:
            db.execute("create schema freq")
            expected={"profiles","stations","members","invites","drops","episodes","replies","garbage","schema_migrations","object_staging","upload_requests","service_status"}
            for name in sorted(expected):
                fields="version integer primary key, applied double precision" if name=="schema_migrations" else "id text primary key"
                db.execute(f"create table freq.{name} ({fields});alter table freq.{name} enable row level security")
            db.execute("revoke all on schema freq from public,anon,authenticated,service_role;revoke all on all tables in schema freq from public,anon,authenticated,service_role")
            db.execute("insert into freq.schema_migrations values(1,0),(2,0);insert into freq.drops values('existing-recording')")
            db.execute((ROOT/"scripts/sql/memory-v3.sql").read_text());db.execute("insert into freq.story_memory(drop_id,permission_id) values('existing-recording','permission')")
            script=(ROOT/"scripts/sql/private-notes-v4.sql").read_text();db.execute("grant select on freq.story_memory to service_role")
            with pytest.raises(psycopg.Error):db.execute(script)
            db.execute("rollback;revoke select on freq.story_memory from service_role")
            assert db.execute("select max(version) as v from freq.schema_migrations").fetchone()["v"]==3
            db.execute(script);db.execute(script)
            assert db.execute("select count(*) as n from freq.story_memory").fetchone()["n"]==1
            assert db.execute("select count(*) as n from freq.private_notes").fetchone()["n"]==0
            def q(query,**args):return db.execute(query.replace(":role","%(role)s"),args or None).fetchall()
            verify_existing_freq_schema(q,expected|{"story_memory","private_notes"},4)
            db.execute("grant select on freq.private_notes to service_role")
            with pytest.raises(RuntimeError):verify_existing_freq_schema(q,expected|{"story_memory","private_notes"},4)
            with pytest.raises(psycopg.Error):db.execute(script)
            db.execute("rollback;revoke select on freq.private_notes from service_role")
            db.execute("insert into freq.private_notes(drop_id,version,note_text) values('existing-recording','fixture-version','Author-only note')")
            db.execute(script);assert db.execute("select note_text from freq.private_notes").fetchone()["note_text"]=="Author-only note"
            db.execute("delete from freq.drops where id='existing-recording'")
            assert not db.execute("select * from freq.private_notes").fetchall() and not db.execute("select * from freq.story_memory").fetchall()
    finally:pg.execute("drop database "+database)


def test_family_letters_v5_additive_migration_and_private_grants(pg):
    import psycopg
    from psycopg.rows import dict_row
    from backend.server_security import verify_existing_freq_schema
    from uuid import uuid4
    database="freq_letters_"+uuid4().hex[:12];pg.execute("create database "+database)
    try:
        with psycopg.connect(host=pg.info.host,port=pg.info.port,user=pg.info.user,dbname=database,autocommit=True,row_factory=dict_row) as db:
            db.execute("create schema freq")
            expected={"profiles","stations","members","invites","drops","episodes","replies","garbage","schema_migrations","object_staging","upload_requests","service_status"}
            for name in sorted(expected):
                fields="version integer primary key, applied double precision" if name=="schema_migrations" else "id text primary key"
                db.execute(f"create table freq.{name} ({fields});alter table freq.{name} enable row level security")
            db.execute("revoke all on schema freq from public,anon,authenticated,service_role;revoke all on all tables in schema freq from public,anon,authenticated,service_role")
            db.execute("insert into freq.schema_migrations values(1,0),(2,0);insert into freq.drops values('fictional-recording');insert into freq.stations values('fictional-station')")
            db.execute((ROOT/"scripts/sql/memory-v3.sql").read_text())
            db.execute((ROOT/"scripts/sql/private-notes-v4.sql").read_text())
            db.execute("insert into freq.private_notes(drop_id,version,note_text) values('fictional-recording','v','Fictional note')")
            script=(ROOT/"scripts/sql/family-letters-v5.sql").read_text()
            db.execute("grant select on freq.private_notes to service_role")
            with pytest.raises(psycopg.Error):db.execute(script)
            db.execute("rollback;revoke select on freq.private_notes from service_role")
            assert db.execute("select max(version) as v from freq.schema_migrations").fetchone()["v"]==4
            db.execute(script);db.execute(script)
            assert db.execute("select count(*) as n from freq.family_letters").fetchone()["n"]==0
            assert db.execute("select note_text from freq.private_notes").fetchone()["note_text"]=="Fictional note"
            def q(query,**args):return db.execute(query.replace(":role","%(role)s"),args or None).fetchall()
            current=expected|{"story_memory","private_notes","family_letters"}
            verify_existing_freq_schema(q,current,5)
            db.execute("grant select on freq.family_letters to service_role")
            with pytest.raises(RuntimeError):verify_existing_freq_schema(q,current,5)
            with pytest.raises(psycopg.Error):db.execute(script)
            db.execute("rollback;revoke select on freq.family_letters from service_role")
            db.execute("insert into freq.family_letters(id,station,author,version,title,scan_status,created) values('l','fictional-station','a','v','Fictional letter','saved',0)")
            db.execute(script);assert db.execute("select title from freq.family_letters").fetchone()["title"]=="Fictional letter"
            db.execute("delete from freq.stations where id='fictional-station'")
            assert not db.execute("select * from freq.family_letters").fetchall()
    finally:pg.execute("drop database "+database)


def test_localized_drops_v6_additive_migration_and_private_grants(pg):
    import psycopg
    from psycopg.rows import dict_row
    from backend.server_security import verify_existing_freq_schema
    from uuid import uuid4
    database="freq_localized_"+uuid4().hex[:12];pg.execute("create database "+database)
    try:
        with psycopg.connect(host=pg.info.host,port=pg.info.port,user=pg.info.user,dbname=database,autocommit=True,row_factory=dict_row) as db:
            db.execute("create schema freq")
            expected={"profiles","stations","members","invites","drops","episodes","replies","garbage","schema_migrations","object_staging","upload_requests","service_status"}
            for name in sorted(expected):
                fields="version integer primary key, applied double precision" if name=="schema_migrations" else "id text primary key"
                db.execute(f"create table freq.{name} ({fields});alter table freq.{name} enable row level security")
            db.execute("revoke all on schema freq from public,anon,authenticated,service_role;revoke all on all tables in schema freq from public,anon,authenticated,service_role")
            db.execute("insert into freq.schema_migrations values(1,0),(2,0);insert into freq.drops values('fictional-recording');insert into freq.stations values('fictional-station')")
            for filename in ("memory-v3.sql","private-notes-v4.sql","family-letters-v5.sql"):
                db.execute((ROOT/"scripts/sql"/filename).read_text())
            db.execute("insert into freq.family_letters(id,station,author,version,title,scan_status,created) values('l','fictional-station','a','v','Fictional letter','saved',0)")
            script=(ROOT/"scripts/sql/localized-drops-v6.sql").read_text()
            db.execute("grant select on freq.family_letters to service_role")
            with pytest.raises(psycopg.Error):db.execute(script)
            db.execute("rollback;revoke select on freq.family_letters from service_role")
            assert db.execute("select max(version) as v from freq.schema_migrations").fetchone()["v"]==5
            db.execute(script);db.execute(script)
            assert db.execute("select title from freq.family_letters").fetchone()["title"]=="Fictional letter"
            def q(query,**args):return db.execute(query.replace(":role","%(role)s"),args or None).fetchall()
            current=expected|{"story_memory","private_notes","family_letters","localized_drops"}
            verify_existing_freq_schema(q,current,6)
            db.execute("grant select on freq.localized_drops to service_role")
            with pytest.raises(RuntimeError):verify_existing_freq_schema(q,current,6)
            with pytest.raises(psycopg.Error):db.execute(script)
            db.execute("rollback;revoke select on freq.localized_drops from service_role")
            db.execute("insert into freq.localized_drops(id,drop_id,version,target,status,source_duration,created) values('c','fictional-recording','v','hi-IN','pending',5,0)")
            with pytest.raises(psycopg.errors.UniqueViolation):
                db.execute("insert into freq.localized_drops(id,drop_id,version,target,status,source_duration,created) values('c2','fictional-recording','v','hi-IN','pending',5,0)")
            db.execute(script);db.execute("delete from freq.drops where id='fictional-recording'")
            assert not db.execute("select * from freq.localized_drops").fetchall()
    finally:pg.execute("drop database "+database)


def test_queued_listens_v7_no_backfill_private_grants_and_cascade(pg):
    import psycopg
    from psycopg.rows import dict_row
    from backend.server_security import verify_existing_freq_schema
    from uuid import uuid4
    database="freq_queued_"+uuid4().hex[:12];pg.execute("create database "+database)
    try:
        with psycopg.connect(host=pg.info.host,port=pg.info.port,user=pg.info.user,dbname=database,autocommit=True,row_factory=dict_row) as db:
            db.execute("create schema freq")
            expected={"profiles","stations","members","invites","drops","episodes","replies","garbage","schema_migrations","object_staging","upload_requests","service_status"}
            for name in sorted(expected):
                fields="version integer primary key, applied double precision" if name=="schema_migrations" else "id text primary key"
                db.execute(f"create table freq.{name} ({fields});alter table freq.{name} enable row level security")
            db.execute("revoke all on schema freq from public,anon,authenticated,service_role;revoke all on all tables in schema freq from public,anon,authenticated,service_role")
            db.execute("insert into freq.schema_migrations values(1,0),(2,0);insert into freq.drops values('historical-recording');insert into freq.stations values('fixture-station')")
            for filename in ("memory-v3.sql","private-notes-v4.sql","family-letters-v5.sql","localized-drops-v6.sql"):
                db.execute((ROOT/"scripts/sql"/filename).read_text())
            db.execute("insert into freq.private_notes(drop_id,version,note_text) values('historical-recording','v','Fictional note')")
            script=(ROOT/"scripts/sql/queued-listens-v7.sql").read_text()
            db.execute("grant select on freq.localized_drops to service_role")
            with pytest.raises(psycopg.Error):db.execute(script)
            db.execute("rollback;revoke select on freq.localized_drops from service_role")
            assert db.execute("select max(version) as v from freq.schema_migrations").fetchone()["v"]==6
            db.execute(script);db.execute(script)
            assert db.execute("select note_text from freq.private_notes").fetchone()["note_text"]=="Fictional note"
            assert not db.execute("select * from freq.queued_listens").fetchall() # no implicit permission for historical rows
            def q(query,**args):return db.execute(query.replace(":role","%(role)s"),args or None).fetchall()
            current=expected|{"story_memory","private_notes","family_letters","localized_drops","queued_listens"}
            verify_existing_freq_schema(q,current,7)
            db.execute("grant select on freq.queued_listens to service_role")
            with pytest.raises(RuntimeError):verify_existing_freq_schema(q,current,7)
            with pytest.raises(psycopg.Error):db.execute(script)
            db.execute("rollback;revoke select on freq.queued_listens from service_role")
            with pytest.raises(psycopg.errors.CheckViolation):db.execute("insert into freq.queued_listens values('historical-recording','p',10,9)")
            db.execute("insert into freq.queued_listens values('historical-recording','p',10,12)")
            assert db.execute("select count(*) as n from freq.queued_listens").fetchone()["n"]==1
            db.execute("delete from freq.drops where id='historical-recording'")
            assert not db.execute("select * from freq.queued_listens").fetchall()
    finally:pg.execute("drop database "+database)


def test_editions_private_voices_v8_additive_migration_and_private_grants(pg):
    import psycopg
    from psycopg.rows import dict_row
    from backend.server_security import verify_existing_freq_schema
    from uuid import uuid4
    database="freq_editions_"+uuid4().hex[:12];pg.execute("create database "+database)
    try:
        with psycopg.connect(host=pg.info.host,port=pg.info.port,user=pg.info.user,dbname=database,autocommit=True,row_factory=dict_row) as db:
            db.execute("create schema freq")
            expected={"profiles","stations","members","invites","drops","episodes","replies","garbage","schema_migrations","object_staging","upload_requests","service_status"}
            for name in sorted(expected):
                fields="version integer primary key, applied double precision" if name=="schema_migrations" else "id text primary key"
                if name=="episodes":
                    fields+=" ,station text,day text,status text,audio text,manifest text,attempts integer,lease double precision,revision integer,calls integer,listens integer,sent integer,unique(station,day)"
                db.execute(f"create table freq.{name} ({fields});alter table freq.{name} enable row level security")
            db.execute("revoke all on schema freq from public,anon,authenticated,service_role;revoke all on all tables in schema freq from public,anon,authenticated,service_role")
            db.execute("insert into freq.schema_migrations values(1,0),(2,0);insert into freq.drops values('fixture-drop');insert into freq.stations values('fixture-station')")
            for filename in ("memory-v3.sql","private-notes-v4.sql","family-letters-v5.sql","localized-drops-v6.sql","queued-listens-v7.sql"):
                db.execute((ROOT/"scripts/sql"/filename).read_text())
            db.execute("insert into freq.episodes values('historic','fixture-station','2030-01-01','ready','fixture-audio','fixture-manifest',1,0,2,3,4,5)")
            old=db.execute("select * from freq.episodes").fetchone()
            script=(ROOT/"scripts/sql/editions-private-voices-v8.sql").read_text()
            db.execute("grant select on freq.queued_listens to service_role")
            with pytest.raises(psycopg.Error):db.execute(script)
            db.execute("rollback;revoke select on freq.queued_listens from service_role")
            assert db.execute("select max(version) as v from freq.schema_migrations").fetchone()["v"]==7
            db.execute(script);db.execute(script)
            assert db.execute("select * from freq.episodes").fetchone()==dict(old,edition=1)
            assert not db.execute("select * from freq.broadcast_requests").fetchall()
            assert not db.execute("select * from freq.private_voice_messages").fetchall()
            def q(query,**args):return db.execute(query.replace(":role","%(role)s").replace(":name","%(name)s"),args or None).fetchall()
            current=expected|{"story_memory","private_notes","family_letters","localized_drops","queued_listens","broadcast_requests","private_voice_messages"}
            verify_existing_freq_schema(q,current,8)
            db.execute("insert into freq.episodes(id,station,day,edition) values('second','fixture-station','2030-01-01',2)")
            with pytest.raises(psycopg.errors.UniqueViolation):
                db.execute("insert into freq.episodes(id,station,day,edition) values('duplicate','fixture-station','2030-01-01',2)")
            with pytest.raises(psycopg.errors.CheckViolation):
                db.execute("insert into freq.episodes(id,station,day,edition) values('invalid','fixture-station','2030-01-01',0)")
            db.execute("insert into freq.broadcast_requests values('request','a','fixture-station','second','2030-01-01','created',0)")
            with pytest.raises(psycopg.errors.CheckViolation):db.execute("insert into freq.private_voice_messages values('invalid','fixture-station','a','a','object',0,3)")
            with pytest.raises(psycopg.errors.CheckViolation):db.execute("insert into freq.private_voice_messages values('invalid','fixture-station','a','b','object',0,61)")
            db.execute("insert into freq.private_voice_messages values('private','fixture-station','a','b','object',0,3)")
            for table in ("broadcast_requests","private_voice_messages"):
                db.execute(f"grant select on freq.{table} to service_role")
                with pytest.raises(RuntimeError):verify_existing_freq_schema(q,current,8)
                with pytest.raises(psycopg.Error):db.execute(script)
                db.execute(f"rollback;revoke select on freq.{table} from service_role")
                assert not db.execute(f"select has_table_privilege('authenticated','freq.{table}','SELECT') as exposed").fetchone()["exposed"]
            db.execute(script)
            db.execute("delete from freq.stations where id='fixture-station'")
            assert not db.execute("select * from freq.broadcast_requests").fetchall()
            assert not db.execute("select * from freq.private_voice_messages").fetchall()
    finally:pg.execute("drop database "+database)
