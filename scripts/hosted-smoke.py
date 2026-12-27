"""Explicitly authorized migration or empty-schema synthetic hosted proof.

Run only against an absent or verified empty, dedicated FREQ namespace before
public launch. Auth uses reserved fictional emails and admin confirmation;
no actual email/OTP delivery or AI calls. Track each fixture-owned object and
row, never start a global worker/cleanup cycle or overwrite existing records.
"""
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import httpx
import psycopg
from sqlalchemy.engine import make_url

migrate_new = sys.argv[1:] == ["--migrate-new"]
verify_empty = sys.argv[1:] == ["--verify-empty-existing"]
if os.environ.get("FREQ_ALLOW_HOSTED_SYNTHETIC") != "1" or not (migrate_new or verify_empty):
    raise SystemExit("Explicit hosted synthetic opt-in and exactly one migration/empty-schema mode required.")
ref = os.environ.get("FREQ_EXPECT_PROJECT", "")
if not re.fullmatch(r"[a-z0-9]{20}", ref):
    raise SystemExit("Expected exact Supabase project reference.")
root=Path(__file__).resolve().parents[1]
os.chdir(root)
sys.path.insert(0,str(root))
p=root/".env.supabase.local"
if not p.is_file() or p.is_symlink() or p.stat().st_mode & 0o777 != 0o600:
    raise SystemExit("Expected private FREQ configuration.")
cfg=dict(line.split("=",1) for line in p.read_text().splitlines() if line and not line.startswith("#") and "=" in line)
project=urlsplit(cfg["SUPABASE_URL"])
u=make_url(cfg["DATABASE_URL"])
if not (
    project.scheme=="https" and project.hostname==ref+".supabase.co" and not project.username and not project.path.strip("/") and not project.query and not project.fragment
    and u.username=="postgres."+ref and u.host.endswith(".pooler.supabase.com") and u.port==5432 and u.database=="postgres"
    and u.drivername=="postgresql+psycopg" and u.query.get("sslmode") in ("require","verify-ca","verify-full")
    and cfg["SUPABASE_SERVICE_KEY"].startswith("sb_secret_") and cfg["SUPABASE_ANON_KEY"].startswith("sb_publishable_")
):
    raise SystemExit("Configuration does not match the exact project/session-pooler/TLS target.")

class SmokeStop(Exception):
    pass

def require(ok, stage):
    if not ok:
        raise SmokeStop(stage)

def status(response, label, expected=None):
    if expected is None: require(response.is_success,label+" HTTP "+str(response.status_code))
    else: require(response.status_code==expected,label+" HTTP "+str(response.status_code))
    return response

# A repeat proof cannot operate on any existing listener or media state.
try:
    with psycopg.connect(host=u.host,port=u.port,user=u.username,password=u.password,dbname=u.database,
                         sslmode=u.query["sslmode"],connect_timeout=8,application_name="freq_fixture_preflight") as db:
        require(db.pgconn.ssl_in_use,"TLS not present")
        db.execute("set transaction read only")
        name,role=db.execute("select current_database(), current_user").fetchone()
        require(name=="postgres" and role in ("postgres",u.username),"Wrong DB identity")
        exists=db.execute("select to_regnamespace('freq') is not null").fetchone()[0]
        require(exists == verify_empty,"Namespace does not match the selected migration/empty-existing mode")
        if verify_empty:
            expected={"profiles","stations","members","invites","drops","episodes","replies","garbage","schema_migrations","object_staging","upload_requests","service_status","story_memory","private_notes","family_letters","localized_drops","queued_listens","broadcast_requests","private_voice_messages"}
            metadata=db.execute("select c.relname,c.relrowsecurity from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='freq' and c.relkind in ('r','p')").fetchall()
            require({name for name,_ in metadata}==expected and all(rls for _,rls in metadata),"Unexpected existing schema/RLS")
            require(db.execute("select version from freq.schema_migrations order by version").fetchall()==[(1,),(2,),(3,),(4,),(5,),(6,),(7,),(8,)],"Unexpected existing schema version")
            for table in sorted(expected-{"schema_migrations","service_status"}):
                require(db.execute("select count(*) from freq."+table).fetchone()[0]==0,"Existing FREQ records; fixture refused")
        rls=db.execute("select relrowsecurity from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='storage' and c.relname='objects'").fetchone()
        broad=db.execute("select count(*) from pg_catalog.pg_policies where schemaname='storage' and tablename='objects' and ('public'=any(roles) or 'anon'=any(roles) or 'authenticated'=any(roles))").fetchone()[0]
        require(rls and rls[0] and broad==0,"Unexpected Storage RLS policy")
    print("Exact TLS DB and "+("empty existing v8 namespace" if verify_empty else "fresh dedicated namespace")+" verified",flush=True)
except (SmokeStop,psycopg.Error) as exc:
    print("Stopped before hosted fixture:",str(exc) if isinstance(exc,SmokeStop) else type(exc).__name__)
    raise SystemExit(1)

# Isolate client origin, files and API credentials in this process only.
# Explicitly NO Sarvam calls: already validated in prior five-call smoke.
for name in ("HOSTED","DATABASE_URL","SUPABASE_URL","SUPABASE_SERVICE_KEY","SUPABASE_ANON_KEY","PUBLIC_ORIGIN","SARVAM_API_KEY","FREQ_ALLOW_HOSTED_MIGRATION","FREQ_RENDER_PROFILE"):
    os.environ.pop(name,None)
for name in ("DATABASE_URL","SUPABASE_URL","SUPABASE_SERVICE_KEY","SUPABASE_ANON_KEY"):
    os.environ[name]=cfg[name]
os.environ["HOSTED"]="1"
os.environ["FREQ_RENDER_PROFILE"]="1"
if migrate_new:os.environ["FREQ_ALLOW_HOSTED_MIGRATION"]="1"
os.environ["PUBLIC_ORIGIN"]="https://freq.test"

created_users=[]
created_keys=set()
fixture_station=None
profile_ids=[]
run_id=uuid4().hex[:12]
normalized_base=cfg["SUPABASE_URL"].rstrip("/")
admin={"apikey":cfg["SUPABASE_SERVICE_KEY"]}
public={"apikey":cfg["SUPABASE_ANON_KEY"]}
fixture_name="FREQ smoke "+run_id
cleanup_ok=True
failed=False
api=None
with tempfile.TemporaryDirectory(prefix="freq-hosted-smoke-") as temp:
    os.environ["DATA_DIR"]=str(Path(temp)/"local")
    os.environ["DIST_DIR"]=str(Path(temp)/"none")
    with httpx.Client(timeout=10,follow_redirects=False,trust_env=False) as net:
        def create_fixture(label):
            email="freq-smoke-"+run_id+"-"+label+"@example.invalid"
            password="A!a1"+secrets.token_urlsafe(22)
            response=net.post(normalized_base+"/auth/v1/admin/users",headers=admin,
                json={"email":email,"password":password,"email_confirm":True,
                      "user_metadata":{"freq_fixture":run_id}})
            status(response,"Synthetic admin-created user")
            obj=response.json()
            obj=obj.get("user",obj)
            require(obj.get("email")==email,"Unexpected newly-created user identity")
            identifier=str(UUID(obj["id"]))
            created_users.append((identifier,email))
            grant=net.post(normalized_base+"/auth/v1/token?grant_type=password",headers=public,
                json={"email":email,"password":password})
            status(grant,"Synthetic password authentication")
            session=grant.json()
            require(session.get("user",{}).get("id")==identifier and bool(session.get("access_token")),"Unexpected synthetic token identity")
            from fastapi.testclient import TestClient
            client=TestClient(api.app,base_url="https://freq.test",
                    headers={"Authorization":"Bearer "+session["access_token"],"X-Freq":"1","Origin":"https://freq.test"})
            status(client.post("/profile",data={"name":"Fictional "+label}),"Authenticated profile")
            profile_ids.append(identifier)
            return client,identifier,session["access_token"]

        def join(owner,guest,sid):
            token=status(owner.post(f"/stations/{sid}/invites"),"Fixture invite").json()
            result=status(guest.post("/invites/redeem",data={"token":token}),"Fixture redeem").json()
            require(result==sid,"Invite resolved wrong station")
            return token

        try:
            # The existing additive startup path is the actual migration.
            from backend import api as api_module
            from backend import worker
            api=api_module
            original_obj=api.obj
            with api.transaction(write=False) as q:
                ledger=q("select version from schema_migrations order by version")
                tables=q("select c.relname as name,c.relrowsecurity as rls from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='freq' and c.relkind='r'")
                expected=set(api.schema)|set(api.additional_schema)
                require({r["name"] for r in tables}==expected and all(r["rls"] for r in tables),"Unexpected FREQ table manifest/RLS")
                require([r["version"] for r in ledger]==list(range(1,api.SCHEMA_VERSION+1)),"Unexpected migration ledger")
                for role in ("anon","authenticated"):
                    grant=q("select has_schema_privilege(cast(:role as name),'freq','USAGE') as permitted",role=role)[0]["permitted"]
                    require(not grant,"Direct client schema grant")
                    for table in expected:
                        allowed=q("select has_table_privilege(cast(:role as name),cast(:table as text),'SELECT') as allowed",role=role,table="freq."+table)[0]["allowed"]
                        require(not allowed,"Direct client table grant")
            print(f"Schema v{api.SCHEMA_VERSION} verified: {len(expected)} exact FREQ tables, all RLS enabled; no anon/authenticated grants",flush=True)

            def tracked_obj(key,method="GET",data=None):
                if method=="POST":created_keys.add(key)
                return original_obj(key,method,data)
            api.obj=tracked_obj
            # Never write a global worker health signal or invoke the global
            # cleaner while manually producing only the fixture episode.
            # The production cleaner is covered by offline regression tests.
            worker.heartbeat=lambda *_:None
            def fixture_clean():
                for key in tuple(created_keys):
                    with api.transaction(write=False) as q:
                        queued=q("select 1 from garbage where audio=:k",k=key)
                    if queued:
                        original_obj(key,"DELETE")
                        with api.transaction() as q:
                            q("delete from garbage where audio=:k",k=key)
            api.clean=fixture_clean
            require(worker.KEY is None,"Sarvam must be disabled for this hosted fixture")

            host,host_id,host_token=create_fixture("host")
            member,member_id,member_token=create_fixture("member")
            observer,observer_id,observer_token=create_fixture("observer")
            print("Three disposable confirmed Auth users authenticated; no signup email sent",flush=True)
            from fastapi.testclient import TestClient
            anonymous=TestClient(api.app,base_url="https://freq.test")
            status(anonymous.get("/state"),"Anonymous FREQ API",401)
            exposed=status(anonymous.get("/config"),"Public config").json()
            require(exposed=={"mode":"hosted","url":cfg["SUPABASE_URL"],"key":cfg["SUPABASE_ANON_KEY"],"ai_configured":False},"Unexpected config payload")
            require(status(host.get("/state"),"New hosted identity").json()["stations"]==[],"Hosted fresh account must not seed demo data")
            payload={"name":fixture_name,"freq":99.8,"zone":"UTC","alarm":"20:00","lang":"hi-IN","request_id":str(uuid4())}
            fixture_station=status(host.post("/stations",json=payload),"Create fixture station").json()
            require(status(host.post("/stations",json=payload),"Repeat fixture station").json()==fixture_station,"Create retry not idempotent")
            require(re.fullmatch(r"[0-9a-f]{32}",fixture_station),"Unexpected station ID")
            base=f"/stations/{fixture_station}"
            status(observer.get(base+"/episodes"),"Outsider blocked",403)
            old_invite=join(host,member,fixture_station)
            require(status(member.post("/invites/redeem",data={"token":old_invite}),"Existing member invite retry").json()==fixture_station,"Invite retry failed")
            req=str(uuid4())
            sample=(root/"samples/mum.mp3").read_bytes()
            def recording(client,path,request_id,consent=False):
                return status(client.post(path,files={"audio":("fictional.mp3",sample,"audio/mpeg")},data={"request_id":request_id,"consent":str(consent).lower(),"lang":"en-IN","offset":"0.25"}),"Synthetic recording")
            # Consent is saved but AI is deliberately disabled in this fixture.
            drop=recording(host,base+"/drops",req,True).json()
            require(recording(host,base+"/drops",req,True).json()==drop,"Upload retry was not idempotent")
            print("Private raw/normalized object upload and idempotent repeat passed",flush=True)
            eid=status(host.post(base+"/episodes"),"Queue fixture broadcast").json()
            require(re.fullmatch(r"[0-9a-f]{32}",eid),"Unexpected episode ID")
            def produce_fixture():
                with api.transaction() as q:
                    pending=q("select id from episodes where id=:e and station=:s and status='queued'",e=eid,s=fixture_station)
                    require(len(pending)==1,"Expected exact queued fixture episode")
                    # Claim only this station's episode, never global work.
                    claimed=q("update episodes set status='working',attempts=attempts+1,lease=:lease where id=:e and station=:s and status='queued' returning *",lease=9999999999,e=eid,s=fixture_station)
                    require(len(claimed)==1,"Fixture claim failed")
                worker.produce(claimed[0])
            produce_fixture()
            detail=status(host.get("/episodes/"+eid),"Fixture episode detail").json()
            require(detail["status"]=="ready","Fixture worker did not publish")
            parts=json.loads(detail["manifest"])
            require(len(parts)==1 and parts[0]["id"]==drop and not parts[0]["captions"],"AI-disabled original-voice manifest mismatch")
            payload=status(member.get("/audio/"+eid),"Authorized media").content
            decoded=subprocess.run(["ffmpeg","-v","error","-nostdin","-i","pipe:0","-f","null","-"],input=payload,capture_output=True,timeout=25)
            require(decoded.returncode==0 and len(payload)>0,"Episode did not decode")
            status(observer.get("/audio/"+eid),"Outsider media blocked",403)
            with api.transaction(write=False) as q:
                key=q("select audio from episodes where id=:e and station=:s",e=eid,s=fixture_station)[0]["audio"]
            require(key in created_keys,"Episode object not tracked as fixture")
            exact=normalized_base+"/storage/v1/object/"
            require(not net.get(exact+"public/freq/"+key).is_success,"Actual private object unexpectedly public")
            require(not net.get(exact+"authenticated/freq/"+key,headers=public).is_success,"Anonymous direct object unexpectedly readable")
            require(not net.get(exact+"authenticated/freq/"+key,headers={**public,"Authorization":"Bearer "+member_token}).is_success,"Signed-in direct object unexpectedly readable")
            print("Actual broadcast MP3 decoded; outsider and direct Storage reads of real fixture object denied",flush=True)
            status(member.post("/drops/"+drop+"/withdraw-consent"),"Non-author consent withdrawal denied",403)
            status(host.post("/drops/"+drop+"/withdraw-consent"),"Author withdraws consent")
            status(member.get("/audio/"+eid),"Invalidated broadcast bytes denied",403)
            produce_fixture()
            rebuilt=status(member.get("/audio/"+eid),"Private original-only rebuilt broadcast").content
            require(bool(rebuilt),"Missing rebuilt audio")
            with api.transaction(write=False) as q:
                row=q("select consent,captions from drops where id=:d and station=:s",d=drop,s=fixture_station)[0]
                require(row["consent"]==0 and json.loads(row["captions"])=={},"Withdrawal failed")
            print("Consent withdrawal revoked prior audio and rebuilt the original without AI",flush=True)
            join(host,observer,fixture_station)
            status(observer.get("/audio/"+eid),"Authorized third listener media",200)
            reply=recording(member,f"/segments/{drop}/replies",str(uuid4())).json()
            status(host.get("/audio/"+reply),"Private reply recipient playback")
            status(member.get("/audio/"+reply),"Private reply sender playback")
            status(observer.get("/audio/"+reply),"Private reply nonparticipant denied",403)
            status(host.delete("/replies/"+reply),"Recipient cannot delete sender reply",403)
            status(member.delete("/replies/"+reply),"Sender deletes reply")
            status(host.get("/audio/"+reply),"Deleted reply denied",403)
            reply=recording(member,f"/segments/{drop}/replies",str(uuid4())).json()
            status(member.delete(base+"/membership"),"Fixture member leaves")
            status(member.get("/audio/"+eid),"Removed member episode access",403)
            status(member.post("/invites/redeem",data={"token":old_invite}),"Old invitation denied",403)
            status(host.get("/audio/"+reply),"Removed sender reply purged",403)
            print("Private reply, sender deletion, self-leave, and old invitation invalidation passed",flush=True)
            status(host.delete("/drops/"+drop),"Remove fictional source and episode")
            status(observer.get("/audio/"+eid),"Deleted episode denied",403)
            print("Hosted fixture workflow PASS",flush=True)
        except SmokeStop as exc:
            failed=True;print("Stopped:",str(exc),flush=True)
        except Exception as exc:
            failed=True;print("Stopped at hosted integration:",type(exc).__name__,getattr(exc,"sqlstate",None),flush=True)
        finally:
            # Delete only exact media IDs observed during this fixture. If
            # any removal is uncertain, retain metadata/accounts and report
            # rather than masking a partial failure.
            if api is not None:
                try:
                    for key in sorted(created_keys):
                        require(re.fullmatch(r"[0-9a-f]{32}",key),"Unexpected fixture key")
                        original_obj(key,"DELETE")
                        r=net.get(normalized_base+"/storage/v1/object/authenticated/freq/"+key,headers=admin)
                        require(r.status_code in (400,404),"Fixture object cleanup unverified")
                    ids={uid for uid,_ in created_users}
                    with api.transaction() as q:
                        if fixture_station:
                            st=q("select owner,name from stations where id=:s",s=fixture_station)
                            require(not st or st[0]["owner"] in ids and st[0]["name"]==fixture_name,"Unexpected fixture station identity")
                            require(all(r["person"] in ids for r in q("select person from members where station=:s",s=fixture_station)),"Unexpected nonfixture member")
                            require(all(r["author"] in ids for r in q("select author from drops where station=:s",s=fixture_station)),"Unexpected nonfixture drop")
                            require(all(r["sender"] in ids and r["recipient"] in ids for r in q("select sender,recipient from replies where source in (select id from drops where station=:s)",s=fixture_station)),"Unexpected nonfixture reply")
                            q("delete from replies where source in (select id from drops where station=:s)",s=fixture_station)
                            for table in ("drops","episodes","invites","members"):
                                q(f"delete from {table} where station=:s",s=fixture_station)
                            q("delete from stations where id=:s and name=:n",s=fixture_station,n=fixture_name)
                        for identifier in ids:
                            q("delete from upload_requests where actor=:u",u=identifier)
                            q("delete from profiles where id=:u",u=identifier)
                        for key in created_keys:
                            q("delete from object_staging where audio=:k",k=key)
                            q("delete from garbage where audio=:k",k=key)
                    with api.transaction(write=False) as q:
                        for table in ("profiles","stations","members","invites","drops","episodes","replies","garbage","object_staging","upload_requests"):
                            require(q("select count(*) as n from "+table)[0]["n"]==0,"Namespace is no longer empty; no nonfixture records removed")
                    print("Fixture FREQ rows and exact media IDs cleaned; application namespace empty:",len(created_keys),flush=True)
                except Exception as exc:
                    cleanup_ok=False;print("Fixture cleanup incomplete:",type(exc).__name__,flush=True)
            if cleanup_ok:
                for identifier,email in created_users:
                    try:
                        # Exact known-created UUID and reserved synthetic
                        # email only. Never browse or enumerate real users.
                        q=net.get(normalized_base+"/auth/v1/admin/users/"+identifier,headers=admin)
                        status(q,"Verify exact fixture Auth identity")
                        obj=q.json();obj=obj.get("user",obj)
                        require(obj.get("id")==identifier and obj.get("email")==email,"Fixture deletion identity mismatch")
                        status(net.delete(normalized_base+"/auth/v1/admin/users/"+identifier,headers=admin),"Clean fixture auth user")
                        r=net.get(normalized_base+"/auth/v1/admin/users/"+identifier,headers=admin)
                        require(r.status_code in (400,404),"Fixture Auth deletion not verified")
                    except Exception as exc:
                        cleanup_ok=False;print("Fixture Auth cleanup incomplete:",type(exc).__name__,flush=True)
                if cleanup_ok:print("All disposable Auth accounts removed:",len(created_users),flush=True)
            print("No live server, email delivery, Sarvam API calls, domain changes or user data used.",flush=True)
            if api is not None:api.db.dispose()
if failed or not cleanup_ok:raise SystemExit(1)
