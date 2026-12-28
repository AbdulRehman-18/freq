import hashlib
import io
import wave
import json
import math
import os
import re
import secrets
import subprocess
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from fastapi import Depends, FastAPI, Form, HTTPException, Request, UploadFile, WebSocket
from fastapi.responses import Response
from pydantic import BaseModel, Field, StrictBool
from sqlalchemy import create_engine, text
from sqlalchemy.exc import SQLAlchemyError

from . import memory, dictate, document_ai, dubbing, voice_coach, editorial
from .server_security import (
    MAX_AUDIO_BYTES, MAX_STORAGE_BYTES, RequestGuard, bearer, hosted_config, valid_private_bucket,
    is_demo_token, storage_headers, low_resource_profile, verify_existing_freq_schema, scheduler_signature_valid, realtime_ready,
)

PROJECT_ROOT = Path(__file__).resolve().parents[1]
TIMEZONE_CATALOG = json.loads((PROJECT_ROOT / "shared" / "timezones.json").read_text(encoding="utf-8"))
TIMEZONE_NAMES = frozenset(TIMEZONE_CATALOG["zones"])
root = Path(os.getenv("DATA_DIR", str(PROJECT_ROOT / ".data")))
root.mkdir(parents=True, exist_ok=True, mode=0o700)
hosted = hosted_config(os.environ)
# Local/demo mode never accepts the external scheduler.
SCHEDULER_SECRET = os.getenv("FREQ_SCHEDULER_SECRET", "") if hosted else ""
low_resource = low_resource_profile(os.environ)
url = hosted.url if hosted else ""
service = hosted.service_key if hosted else ""
public_key = hosted.public_key if hosted else ""
db = create_engine(
    hosted.db_url if hosted else f"sqlite:///{root}/freq.db",
    connect_args={"sslmode": hosted.sslmode} if hosted else {"timeout": 5},
    pool_pre_ping=bool(hosted),
    hide_parameters=True,
    **({"pool_size": 2, "max_overflow": 0, "pool_timeout": 5} if hosted and low_resource else {}),
)
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(RequestGuard, hosted=hosted, low_resource=low_resource)
SCHEMA_VERSION = 8
MAX_EPISODE_CLIPS = 24
MAX_PENDING_STATION = 72
MAX_DROPS_PER_HOUR = 12
OBJECT_STAGE_TTL = 3600
conversion_slots = threading.BoundedSemaphore(1 if low_resource else 2)
from .language_support import LANGS as langs


def uid():
    return uuid4().hex


def digest(s):
    return hashlib.sha256(s.encode()).hexdigest()


def check(ok, msg="Access denied", code=403):
    if not ok:
        raise HTTPException(code, msg)


@contextmanager
def transaction(write=True):
    with db.begin() as c:
        if db.dialect.name == "sqlite":
            c.exec_driver_sql("BEGIN IMMEDIATE" if write else "BEGIN")
        else:
            c.exec_driver_sql("SET LOCAL search_path TO freq, pg_catalog")

        def q(sql, **args):
            r = c.execute(text(sql), args)
            return [dict(x) for x in r.mappings()] if r.returns_rows else []

        yield q


schema = {
    "profiles": "id text primary key, name text",
    "stations": "id text primary key, owner text, name text, freq text, zone text, alarm text, lang text",
    "members": "station text, person text, primary key(station,person)",
    "invites": "token text primary key, station text, expires bigint, remaining integer",
    "drops": "id text primary key, station text, author text, original text, audio text, consent integer, lang text, captions text, episode text, created double precision",
    "episodes": "id text primary key, station text, day text, status text, audio text, manifest text, attempts integer, lease double precision, revision integer, calls integer, listens integer, sent integer, edition integer not null default 1, constraint episodes_edition_check check(edition>=1), unique(station,day,edition)",
    "replies": "id text primary key, sender text, recipient text, source text, pos double precision, audio text, created double precision",
    "garbage": "audio text primary key",
}


# Additive migrations only; existing station/drop/episode schemas and data
# stay intact. API and worker serialize startup under the same advisory lock.
additional_schema = {
    "schema_migrations": "version integer primary key, applied double precision",
    "object_staging": "audio text primary key, expires double precision",
    "upload_requests": "id text primary key, actor text, kind text, target text",
    "service_status": "name text primary key, updated double precision, status text",
    "story_memory": "drop_id text primary key references drops(id) on delete cascade, permission_id text not null, category text not null default 'uncategorized', embedding_key text, embedding text, prism_key text, suggestion text",
    "private_notes": "drop_id text primary key references drops(id) on delete cascade, version text not null, note_text text not null default '', generation text, generation_until double precision not null default 0",
    "family_letters": "id text primary key, station text not null references stations(id) on delete cascade, author text not null, version text not null, title text not null, body text not null default '', shared integer not null default 0 check(shared in (0,1)), scan_status text not null, job_id text, operation text, poll_after double precision not null default 0, poll_count integer not null default 0, created double precision not null",
    "localized_drops": "id text primary key, drop_id text not null unique references drops(id) on delete cascade, version text not null, target text not null, status text not null, job_id text, operation text, poll_after double precision not null default 0, poll_count integer not null default 0, audio text, captions text not null default '[]', shared integer not null default 0 check(shared in (0,1)), source_duration double precision not null, created double precision not null",
    "queued_listens": "drop_id text primary key references drops(id) on delete cascade, permission_id text not null, granted double precision not null, expires double precision not null, constraint queued_listens_expiry_check check(expires>granted)",
    "broadcast_requests": "id text primary key, actor text not null, station text not null references stations(id) on delete cascade, episode text, day text not null, outcome text not null check(outcome in ('created','reused','empty','retried')), created double precision not null",
    "private_voice_messages": "id text primary key, station text not null references stations(id) on delete cascade, sender text not null, recipient text not null, audio text not null, created double precision not null, duration double precision not null, constraint private_voice_recipient_check check(sender<>recipient), constraint private_voice_duration_check check(duration>=0.1 and duration<=60.1)",
}
indexes = [
    "create index if not exists member_person_idx on members(person,station)",
    "create index if not exists episode_due_idx on episodes(status,lease,day)",
    "create index if not exists drop_pending_idx on drops(station,episode,created)",
    "create index if not exists drop_author_idx on drops(author,created)",
    "create index if not exists reply_sender_idx on replies(sender,created)",
    "create index if not exists reply_recipient_idx on replies(recipient,created)",
    "create index if not exists reply_source_idx on replies(source)",
    "create index if not exists invite_station_idx on invites(station,expires)",
    "create index if not exists staging_expiry_idx on object_staging(expires)",
    "create index if not exists letter_station_idx on family_letters(station,created)",
    "create index if not exists broadcast_request_actor_idx on broadcast_requests(actor,station,created)",
    "create index if not exists private_voice_sender_idx on private_voice_messages(sender,created)",
    "create index if not exists private_voice_recipient_idx on private_voice_messages(recipient,created)",
]


_EPISODE_COLUMNS=("id","station","day","status","audio","manifest","attempts","lease","revision","calls","listens","sent")

def migrate_local_editions(q):
    """SQLite cannot drop a table-level UNIQUE constraint. Rebuild only this
    exact known table transactionally, keeping every existing ID/blob/manifest
    and revision. No rename of source drops, replies or audio objects."""
    columns=tuple(r["name"] for r in q("pragma table_info(episodes)"))
    def unique_keys():
        result=set()
        for r in q("pragma index_list(episodes)"):
            if r["unique"]:
                # SQLite-generated names only; never interpolate user input.
                if not re.fullmatch(r"sqlite_autoindex_episodes_[0-9]+",r["name"]):
                    raise RuntimeError("Unexpected local episode unique index; review before migration")
                result.add(tuple(c["name"] for c in q("pragma index_info("+r["name"]+")")))
        return result
    if columns==_EPISODE_COLUMNS+("edition",):
        if unique_keys()!={("id",),("station","day","edition")}:
            raise RuntimeError("Unexpected local edition uniqueness; review before migration")
        return
    if columns!=_EPISODE_COLUMNS or unique_keys()!={("id",),("station","day")}:
        raise RuntimeError("Unexpected local episode schema; review before migration")
    check(not q("select name from sqlite_master where name='episodes_v8_migration'"),"Interrupted episode migration; review before retry",409)
    fields=",".join(_EPISODE_COLUMNS)
    q("create table episodes_v8_migration ("+schema["episodes"]+")")
    q("insert into episodes_v8_migration ("+fields+",edition) select "+fields+",1 from episodes")
    if (q("select "+fields+" from episodes except select "+fields+" from episodes_v8_migration limit 1") or
            q("select "+fields+" from episodes_v8_migration except select "+fields+" from episodes limit 1") or
            q("select count(*) as n from episodes")[0]!=q("select count(*) as n from episodes_v8_migration")[0]):
        raise RuntimeError("Local episode migration copy did not match")
    q("drop table episodes")
    q("alter table episodes_v8_migration rename to episodes")


def init():
    with transaction() as q:
        if hosted:
            # A private bucket alone is insufficient if existing direct-client
            # policies grant access. This is a dedicated FREQ project.
            policy = q("select c.relrowsecurity as enabled from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='storage' and c.relname='objects'")
            if not policy or not policy[0]["enabled"]:
                raise RuntimeError("Supabase Storage objects must enforce row-level security")
            grants = q("select policyname from pg_catalog.pg_policies where schemaname='storage' and tablename='objects' and ('public'=any(roles) or 'anon'=any(roles) or 'authenticated'=any(roles))")
            if grants:
                raise RuntimeError("Dedicated FREQ Storage must not grant direct public/anon/authenticated object access")
            q("select pg_advisory_xact_lock(8142298)")
            existing = q("select to_regnamespace('freq') is not null as present")[0]["present"]
            if existing:
                verify_existing_freq_schema(q, set(schema) | set(additional_schema), SCHEMA_VERSION)
                return
            if os.getenv("FREQ_ALLOW_HOSTED_MIGRATION") != "1":
                raise RuntimeError("FREQ schema absent; run the explicit reviewed fresh-project migration")
            q("create schema freq")
        for table, fields in schema.items():
            q(f"create table if not exists {table} ({fields})")
            if hosted:q(f"alter table {table} enable row level security")
        if not hosted:migrate_local_editions(q)
        for table, fields in additional_schema.items():
            q(f"create table if not exists {table} ({fields})")
            if hosted:q(f"alter table {table} enable row level security")
        for index in indexes:
            q(index)
        if hosted:
            # Dedicated server-only schema; no direct anon/authenticated reads.
            q("revoke all on schema freq from public")
            q("revoke all on all tables in schema freq from public")
            for role in ("anon", "authenticated"):
                if q("select 1 from pg_roles where rolname=:role", role=role):
                    q(f"revoke all on schema freq from {role}")
                    q(f"revoke all on all tables in schema freq from {role}")
            if q("select 1 from pg_roles where rolname='service_role'"):
                q("revoke all on story_memory from service_role")
                q("revoke all on private_notes from service_role")
                q("revoke all on family_letters from service_role")
                q("revoke all on localized_drops from service_role")
                q("revoke all on queued_listens from service_role")
                q("revoke all on broadcast_requests from service_role")
                q("revoke all on private_voice_messages from service_role")
        q("insert into schema_migrations values (1,:at) on conflict do nothing", at=time.time())
        q("insert into schema_migrations values (2,:at) on conflict do nothing", at=time.time())
        q("insert into schema_migrations values (3,:at) on conflict do nothing", at=time.time())
        q("insert into schema_migrations values (4,:at) on conflict do nothing", at=time.time())
        q("insert into schema_migrations values (5,:at) on conflict do nothing", at=time.time())
        q("insert into schema_migrations values (6,:at) on conflict do nothing", at=time.time())
        q("insert into schema_migrations values (7,:at) on conflict do nothing", at=time.time())
        q("insert into schema_migrations values (8,:at) on conflict do nothing", at=time.time())
        if hosted:
            verify_existing_freq_schema(q, set(schema) | set(additional_schema), SCHEMA_VERSION)


def verify_private_bucket():
    if not hosted:
        return
    try:
        res = httpx.get(url + "/storage/v1/bucket/freq", headers=storage_headers(service), timeout=8, follow_redirects=False, trust_env=False)
        state = res.json() if res.is_success else {}
        if not valid_private_bucket(state):
            raise ValueError
    except (httpx.HTTPError, ValueError, KeyError, AttributeError):
        raise RuntimeError("Hosted Storage bucket freq must be private, non-versioned and match the FREQ size/MIME policy") from None


# A hosted process validates its private bucket *before* accessing any media.
verify_private_bucket()
init()


@app.exception_handler(SQLAlchemyError)
@app.exception_handler(httpx.HTTPError)
async def upstream_failure(_request, _error):
    return Response('{"detail":"Upstream service unavailable. Please retry."}', status_code=503, media_type="application/json")


@app.get("/healthz")
def health():
    with transaction(write=False) as q:
        version = q("select max(version) as v from schema_migrations")[0]["v"]
        worker = q("select status,updated from service_status where name='worker'")
    return {"status": "ok", "schema_version": version, "worker": worker[0]["status"] if worker else "not_started", "worker_recent": bool(worker and time.time() - worker[0]["updated"] < 120)}


def lock_station(q, s):
    if url:
        q("select id from stations where id=:s for update", s=s)


def member(q, s, u, owner=False):
    rows = q(
        "select s.* from stations s join members m on m.station=s.id where s.id=:s and m.person=:u",
        s=s,
        u=u,
    )
    check(rows and (not owner or rows[0]["owner"] == u))
    return rows[0]


def obj(k, method="GET", data=None):
    # Opaque immutable object identifiers; never accept file paths.
    if not isinstance(k, str) or not re.fullmatch(r"[0-9a-f]{32}", k):
        raise ValueError("Invalid media object id")
    if hosted:
        headers = {**storage_headers(service), "Cache-Control": "no-cache"}
        if method == "GET":
            with httpx.stream(
                "GET", url + "/storage/v1/object/authenticated/freq/" + k,
                headers=headers, timeout=40, follow_redirects=False, trust_env=False,
            ) as r:
                r.raise_for_status()
                chunks, size = [], 0
                for chunk in r.iter_bytes():
                    size += len(chunk)
                    if size > MAX_STORAGE_BYTES:
                        raise ValueError("Stored media exceeds limit")
                    chunks.append(chunk)
                return b"".join(chunks)
        if method == "POST":
            r = httpx.request(
                "POST", url + "/storage/v1/object/freq/" + k, content=data,
                headers={**headers, "Content-Type": "application/octet-stream", "Cache-Control": "max-age=0", "x-upsert": "false"},
                timeout=40, follow_redirects=False, trust_env=False,
            )
        else:
            r = httpx.request(
                "DELETE", url + "/storage/v1/object/freq", json={"prefixes": [k]},
                headers=headers, timeout=40, follow_redirects=False, trust_env=False,
            )
        if method != "DELETE" or r.status_code != 404:
            r.raise_for_status()
        return r.content
    p = root / k
    if method == "GET":
        if p.stat().st_size > MAX_STORAGE_BYTES:
            raise ValueError("Stored media exceeds limit")
        return p.read_bytes()
    if method == "POST":
        # Unique object IDs cannot overwrite previous recordings.
        with os.fdopen(os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
            f.write(data)
    else:
        p.unlink(missing_ok=True)


def save(data):
    # Used only by the local synthetic demo seed inside its transaction.
    k = uid()
    obj(k, "POST", data)
    return k


def stage(data):
    """Durably reserve an opaque object before any external/file upload."""
    k = uid()
    with transaction() as q:
        q("insert into object_staging values (:k,:e)", k=k, e=time.time() + OBJECT_STAGE_TTL)
    obj(k, "POST", data)
    return k


def promote(q, *keys):
    for k in keys:
        q("delete from object_staging where audio=:k", k=k)


def convert(data, encode=False):
    fmt = ["-f", "s16le", "-ar", "24000", "-ac", "1"] if encode else []
    out = (
        ["-c:a", "libmp3lame", "-b:a", "96k", "-f", "mp3"]
        if encode
        else [
            "-t",
            "61",
            "-af",
            "loudnorm=I=-16:TP=-2:LRA=11",
            "-ar",
            "24000",
            "-ac",
            "1",
            "-f",
            "s16le",
        ]
    )
    check(conversion_slots.acquire(timeout=3), "Audio processing busy. Please retry.", 503)
    try:
        r = subprocess.run(
            [
                "ffmpeg", "-v", "error", "-nostdin", "-threads", "1",
                "-filter_threads", "1", "-protocol_whitelist", "pipe",
                *fmt, "-i", "pipe:0", "-vn", "-threads", "1", *out, "pipe:1",
            ],
            input=data,
            capture_output=True,
            timeout=120 if low_resource and encode else 40,
            check=True,
        )
        check(
            (0 < len(r.stdout) <= MAX_STORAGE_BYTES) if encode else 4800 <= len(r.stdout) <= 48000 * 60.1,
            "Use a recording between 0.1 and 60 seconds.", 422,
        )
        return r.stdout
    except subprocess.SubprocessError:
        raise HTTPException(422, "Cannot decode audio") from None
    finally:
        conversion_slots.release()


def visible_name(value, message):
    value = value.strip()
    check(bool(value) and not any(ord(ch) < 32 or ord(ch) == 127 for ch in value), message, 422)
    return value


def station(q, u, name, freq, zone, alarm, lang, request_id=None):
    # Idempotent creation, scoped to owner. First successful request wins;
    # a lost response cannot create another station or mutate the first.
    s = digest(u + ":station:" + str(request_id))[:32] if request_id else uid()
    inserted = q(
        "insert into stations values (:s,:u,:n,:f,:z,:a,:l) on conflict do nothing returning id",
        s=s, u=u, n=name, f=freq, z=zone, a=alarm, l=lang,
    )
    if inserted:
        q("insert into members values (:s,:u)", s=s, u=u)
    else:
        check(q("select id from stations where id=:s and owner=:u", s=s, u=u),
              "Station creation conflict", 409)
    return s


def seed(q, u):
    s = station(q, u, "Family Chaos FM", "98.3", "UTC", "20:00", langs[0])
    e = uid()
    audio = b""
    parts = []
    for name, caption in [
        (
            "Mum",
            "We picked the first tomatoes from the garden this morning. There were exactly three. Your dad wants to make tomato soup, so I told him to wait until next week.",
        ),
        (
            "Dad",
            "I finally fixed the bicycle! I rode it all the way down to the lake. Next time you’re here, let’s go together. I’ll bring the sandwiches.",
        ),
    ]:
        a, d = uid(), uid()
        q("insert into profiles values (:a,:n)", a=a, n=name)
        q("insert into members values (:s,:a)", s=s, a=a)
        raw = (PROJECT_ROOT / "samples" / (name.lower() + ".mp3")).read_bytes()
        pcm = convert(raw)
        cap = {"en-IN": caption}
        q(
            "insert into drops values (:d,:s,:a,:k,:p,0,'en-IN',:c,:e,:t)",
            d=d,
            s=s,
            a=a,
            k=save(raw),
            p=save(pcm),
            c=json.dumps(cap),
            e=e,
            t=time.time(),
        )
        parts.append(
            {
                "id": d,
                "name": name,
                "author": a,
                "start": len(audio) / 48000,
                "end": (len(audio) + len(pcm)) / 48000,
                "captions": cap,
            }
        )
        audio += pcm
    q(
        "insert into episodes(id,station,day,status,audio,manifest,attempts,lease,revision,calls,listens,sent,edition) values (:e,:s,:day,'ready',:k,:m,0,0,1,0,0,0,1)",
        e=e,
        s=s,
        day=str(datetime.now(ZoneInfo("UTC")).date() - timedelta(days=1)),
        k=save(convert(audio, True)),
        m=json.dumps(parts),
    )


def user(request: Request):
    token = bearer(request.headers)
    check(token, "Sign in to continue", 401)
    if hosted:
        try:
            # Only the browser-publishable project key and the actual user's
            # JWT are sent to Auth. A database/service key is not a user.
            r = httpx.get(
                url + "/auth/v1/user",
                headers={"apikey": public_key, "Authorization": "Bearer " + token},
                timeout=6, follow_redirects=False, trust_env=False,
            )
            if r.status_code >= 500 or r.status_code == 429:
                raise HTTPException(503, "Authentication unavailable. Please retry.")
            check(r.is_success, "Sign in to continue", 401)
            u = str(UUID(r.json()["id"]))
        except httpx.HTTPError:
            raise HTTPException(503, "Authentication unavailable. Please retry.") from None
        except (TypeError, KeyError, ValueError, AttributeError):
            raise HTTPException(401, "Sign in to continue") from None
    else:
        check(is_demo_token(token), "Invalid local demo identity", 401)
        u = digest(token)
    with transaction(write=False) as q:
        exists = q("select id from profiles where id=:u", u=u)
    if not exists:
        with transaction() as q:
            if q(
                "insert into profiles values (:u,:n) on conflict do nothing returning id",
                u=u, n="Alex" if not hosted else "Listener",
            ) and not hosted:
                seed(q, u)
    return u


User = Depends(user)


@app.get("/state")
def state(u=User):
    as_of=time.time()
    with transaction(write=False) as q:
        stations = q(
            "select s.* from stations s join members m on m.station=s.id where m.person=:u order by cast(freq as double precision),s.id",
            u=u,
        )
        for s in stations:
            sid = s["id"]
            s["members"] = q(
                """select p.id,p.name,exists(
                    select 1 from drops d where d.station=m.station and d.author=m.person and d.episode is null
                ) as has_pending from members m join profiles p on p.id=m.person where m.station=:s""",
                s=sid,
            )
            # A shared-but-unassigned voice drop is visible only to this
            # station's members. No preview/microphone or consent status.
            for person in s["members"]:
                person["has_pending"]=bool(person["has_pending"])
            s["drops"] = q(
                """select d.id,d.episode,d.created,d.consent,d.lang,case when m.drop_id is null then 0 else 1 end as memory_enabled,
                    m.category as memory_category,n.version as private_note_version,
                    case when d.episode is null and l.expires>:now then l.expires else null end as early_listen_expires
                    from drops d left join story_memory m on m.drop_id=d.id left join private_notes n on n.drop_id=d.id
                    left join queued_listens l on l.drop_id=d.id
                    where d.station=:s and d.author=:u order by d.created desc""",
                s=sid,
                u=u,
                now=as_of,
            )
            # Only author-opted-in, still-queued audio metadata. Other queued
            # recordings remain visible as aggregate/member status, never IDs.
            s["early_listens"] = q("""select d.id,d.author,p.name,d.created,l.expires
                from queued_listens l join drops d on d.id=l.drop_id
                join members m on m.station=d.station and m.person=d.author
                join profiles p on p.id=d.author
                where d.station=:s and d.episode is null and l.expires>:now
                order by d.created,d.id""",s=sid,now=as_of)
            s["pending"] = q(
                "select count(*) as n from drops where station=:s and episode is null",
                s=sid,
            )[0]["n"]
            s["episodes"] = q(
                "select id,day,edition,status,manifest,revision from episodes where station=:s order by day desc,edition desc,id",
                s=sid,
            )
            for e in s["episodes"]:
                e["parts"] = json.loads(e.pop("manifest"))
            instant=datetime.fromtimestamp(as_of,timezone.utc)
            today,_=due_broadcast(s,manual=True,now=instant)
            aired=next((e for e in s["episodes"] if e["day"]==today),None)
            s["today_broadcast"]={k:aired[k] for k in ("id","day","edition","status")} if aired else None
            s["next_broadcast"]=next_broadcast_slot(s,{e["day"] for e in s["episodes"]},instant)
            if s["owner"] == u:
                s["links"] = q(
                    "select token,remaining,expires from invites where station=:s and remaining>0 and expires>:t",
                    s=sid,
                    t=int(as_of),
                )
        return {
            "id": u,
            "name": q("select name from profiles where id=:u", u=u)[0]["name"],
            "stations": stations,
            "replies": replies(u, q),
            "private_voices": private_voices(u,q),
            "server_now":as_of,
        }


def replies(u, q):
    return q(
        """select r.id,r.sender,r.recipient,r.pos,r.source,d.episode,d.station,p.name as from_name,b.name as to_name,e.day,e.edition,r.created
    from replies r join profiles p on p.id=r.sender join profiles b on b.id=r.recipient join drops d on d.id=r.source join episodes e on e.id=d.episode join members m on m.station=d.station and m.person=:u where r.sender=:u or r.recipient=:u order by r.created desc""",
        u=u,
    )


def private_voices(u,q):
    # Both parties must remain in the exact station. Neither the owner nor
    # another family member gets even a message row or count.
    return q("""select v.id,v.station,v.sender,v.recipient,v.created,v.duration,a.name as from_name,b.name as to_name
        from private_voice_messages v join profiles a on a.id=v.sender join profiles b on b.id=v.recipient
        join members sm on sm.station=v.station and sm.person=v.sender
        join members rm on rm.station=v.station and rm.person=v.recipient
        where v.sender=:u or v.recipient=:u order by v.created desc,v.id""",u=u)


@app.get("/private-voices")
def direct_voice_inbox(u=User):
    with transaction(write=False) as q:return private_voices(u,q)


@app.get("/replies")
def inbox(u=User):
    with transaction(write=False) as q:
        return replies(u, q)


@app.post("/profile")
def profile(name: str = Form(min_length=1, max_length=32), u=User):
    name = visible_name(name, "Enter a valid display name")
    with transaction() as q:
        q("update profiles set name=:n where id=:u", n=name, u=u)


class Settings(BaseModel):
    name: str = Field(min_length=1, max_length=36)
    freq: float = Field(ge=88, le=108, allow_inf_nan=False)
    zone: str = Field(min_length=1,max_length=64)
    alarm: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    lang: str = Field(min_length=1,max_length=8)
    request_id: UUID | None = None


def normalize_station_timezone(value: str):
    raw = value.strip()
    canonical = TIMEZONE_CATALOG["aliases"].get(raw, raw)
    if canonical not in TIMEZONE_NAMES:
        raise HTTPException(422, "Choose a valid IANA time zone (for example UTC).")
    try:
        ZoneInfo(canonical)
        return canonical
    except (ZoneInfoNotFoundError, ValueError):
        # Older system tzdb versions can know the legacy link but not its
        # newer spelling. Preserve that proven valid link rather than
        # substituting UTC or changing the station's intended schedule.
        if raw != canonical:
            try:
                ZoneInfo(raw)
                return raw
            except (ZoneInfoNotFoundError, ValueError):
                pass
        raise HTTPException(422, "This time zone is unavailable on the server. Choose another time zone.") from None


@app.post("/stations")
@app.post("/stations/{sid}/settings")
def settings(data: Settings, sid: str = "", u=User):
    zone = normalize_station_timezone(data.zone)
    check(data.lang in langs, "Invalid language", 422)
    f = f"{data.freq:.1f}"
    name = visible_name(data.name, "Enter a valid station name")
    with transaction() as q:
        if not sid:
            return station(q, u, name, f, zone, data.alarm, data.lang, data.request_id)
        lock_station(q, sid)
        previous=member(q, sid, u, True)
        # A new scheduling policy ends old permissions at the earliest
        # opportunity rather than silently extending an author's consent.
        if previous["zone"]!=zone or previous["alarm"]!=data.alarm:
            q("delete from queued_listens where drop_id in (select id from drops where station=:s)",s=sid)
        q(
            "update stations set name=:n,freq=:f,zone=:z,alarm=:a,lang=:l where id=:s",
            n=name,
            f=f,
            z=zone,
            a=data.alarm,
            l=data.lang,
            s=sid,
        )
        return sid


@app.post("/stations/{s}/invites")
def invite(s: str, u=User):
    with transaction() as q:
        member(q, s, u, True)
        lock_station(q,s)
        token = secrets.token_urlsafe()
        q(
            "insert into invites values (:k,:s,:t,5)",
            k=digest(token),
            s=s,
            t=int(time.time()) + 86400,
        )
        return token


@app.delete("/stations/{s}/invites/{k}")
def revoke(s: str, k: str, u=User):
    with transaction() as q:
        member(q, s, u, True)
        lock_station(q,s)
        q("delete from invites where station=:s and token=:k", s=s, k=k)


@app.post("/invites/redeem")
def redeem(token: str = Form(min_length=16, max_length=128), u=User):
    k = digest(token)
    with transaction() as q:
        candidates = q("select station from invites where token=:k",k=k)
        check(candidates,"Invitation expired or revoked")
        s = candidates[0]["station"]
        lock_station(q,s)
        # Re-read under station lock so expiry/revocation cannot race join.
        valid = q("select remaining from invites where token=:k and station=:s and expires>:t",
                  k=k,s=s,t=int(time.time()))
        check(valid, "Invitation expired or revoked")
        if q("select 1 from members where station=:s and person=:u",s=s,u=u):
            return s  # a valid exhausted invite can be retried by its existing member
        row = q("update invites set remaining=remaining-1 where token=:k and remaining>0 and expires>:t returning station",k=k,t=int(time.time()))
        check(row,"Invitation has no remaining uses")
        q("insert into members values (:s,:u) on conflict do nothing",s=s,u=u)
        return s


def purge(q, *keys):
    for key in keys:
        if key:
            q("insert into garbage values (:k) on conflict do nothing", k=key)
            q("delete from object_staging where audio=:k", k=key)


def remove_localization(q,d):
    for row in q("delete from localized_drops where drop_id=:d returning audio",d=d):
        purge(q,row["audio"])


def remove(q, d):
    for r in q("delete from replies where source=:d returning audio", d=d["id"]):
        purge(q, r["audio"])
    purge(q, d["original"], d["audio"])
    q("delete from queued_listens where drop_id=:d",d=d["id"])
    q("delete from story_memory where drop_id=:d",d=d["id"])
    q("delete from private_notes where drop_id=:d",d=d["id"])
    remove_localization(q,d["id"])
    q("delete from drops where id=:d", d=d["id"])
    if e := d["episode"]:
        invalidate_episode(q,e)


def invalidate_episode(q,e):
    # Rebuild invalidates all revision-bound derived data, never human labels.
    q("update story_memory set embedding_key=null,embedding=null,prism_key=null,suggestion=null where drop_id in (select id from drops where episode=:e)",e=e)
    for row in q("select audio from episodes where id=:e", e=e):
        purge(q, row["audio"])
    if q("select id from drops where episode=:e", e=e):
        q("update episodes set status='queued',attempts=0,lease=0,revision=revision+1,audio=null,manifest='[]' where id=:e",e=e)
    else:
        q("delete from episodes where id=:e",e=e)


def clean():
    with transaction() as q:
        for row in q("select audio from object_staging where expires<:t limit 50", t=time.time()):
            purge(q, row["audio"])
        keys = q("select audio from garbage limit 50")
    for row in keys:
        try:
            obj(row["audio"], "DELETE")
        except (httpx.HTTPError, OSError, ValueError):
            continue
        with transaction() as q:
            q("delete from garbage where audio=:k", k=row["audio"])


@app.delete("/drops/{d}")
def delete(d: str, u=User):
    with transaction() as q:
        for row in q("select station from drops where id=:d and author=:u", d=d, u=u):
            lock_station(q, row["station"])
        rows = q("select * from drops where id=:d and author=:u", d=d, u=u)
        check(rows)
        remove(q, rows[0])
    clean()


@app.post("/drops/{d}/withdraw-consent")
def withdraw_consent(d: str, u=User):
    with transaction() as q:
        rows=q("select station from drops where id=:d and author=:u",d=d,u=u)
        check(rows)
        lock_station(q,rows[0]["station"])
        rows=q("select * from drops where id=:d and author=:u",d=d,u=u)
        check(rows)
        row=rows[0]
        member(q,row["station"],u)
        q("delete from story_memory where drop_id=:d",d=d)
        # Explicit withdrawal clears notes and invalidates any late Dictate draft.
        q("delete from private_notes where drop_id=:d",d=d)
        remove_localization(q,d)
        if row["consent"]:
            q("update drops set consent=0,captions='{}' where id=:d",d=d)
            if row["episode"]:
                invalidate_episode(q,row["episode"])
    clean()


@app.delete("/replies/{r}")
def delete_reply(r: str,u=User):
    with transaction() as q:
        rows=q("select d.station from replies r join drops d on d.id=r.source where r.id=:r and r.sender=:u",r=r,u=u)
        check(rows)
        lock_station(q,rows[0]["station"])
        member(q,rows[0]["station"],u)
        deleted=q("delete from replies where id=:r and sender=:u returning audio",r=r,u=u)
        check(deleted)
        purge(q,deleted[0]["audio"])
    clean()


def remove_member(q,s,p):
    # The target must actually be a member. A stale/repeated Remove cannot
    # silently revoke newly-created invites for unrelated listeners.
    check(q("delete from members where station=:s and person=:p returning person",s=s,p=p),
          "Member no longer belongs to this station",404)
    q("delete from invites where station=:s",s=s)
    q("delete from family_letters where station=:s and author=:p",s=s,p=p)
    for voice in q("delete from private_voice_messages where station=:s and (sender=:p or recipient=:p) returning audio",s=s,p=p):
        purge(q,voice["audio"])
    for reply in q("delete from replies where sender=:p and source in (select id from drops where station=:s) returning audio",s=s,p=p):
        purge(q,reply["audio"])
    for d in q("select * from drops where station=:s and author=:p",s=s,p=p):
        remove(q,d)


@app.delete("/stations/{s}/members/{p}")
def kick(s: str,p: str,u=User):
    with transaction() as q:
        lock_station(q,s)
        member(q,s,u,True)
        check(p!=u,"The host cannot remove themselves",409)
        remove_member(q,s,p)
    clean()


@app.delete("/stations/{s}/membership")
def leave(s: str,u=User):
    with transaction() as q:
        lock_station(q,s)
        station_row=member(q,s,u)
        check(station_row["owner"]!=u,"The host cannot leave their own station",409)
        remove_member(q,s,u)
    clean()


@app.post("/stations/{s}/drops")
@app.post("/segments/{d}/replies")
def upload(
    audio: UploadFile,
    request_id: Annotated[UUID, Form()],
    consent: bool = Form(False),
    memory_opt_in: bool = Form(False),
    early_listen: bool = Form(False),
    lang: str = Form("en-IN"),
    offset: float = Form(0, ge=0),
    s: str = "",
    d: str = "",
    u=User,
):
    key = digest(u + str(request_id))
    kind, target = ("reply", d) if d else ("drop", s)
    check(math.isfinite(offset), "Invalid playback offset", 422)
    check(not memory_opt_in or (not d and consent), "Memory Finder requires separate author consent and a station voice drop",422)
    check(not early_listen or not d,"Immediate station listening is not available for private replies",422)

    def validate(q):
        if d:
            rows = q(
                "select d.*,e.manifest from drops d join episodes e on e.id=d.episode where d.id=:d and e.status='ready'",
                d=d,
            )
            check(rows)
            row = rows[0]
            member(q, row["station"], u)
            check(
                row["author"] != u
                and any(
                    p["id"] == d and offset <= p["end"] - p["start"]
                    for p in json.loads(row["manifest"])
                )
            )
            return row
        member(q, s, u)
        check(lang in langs, "Invalid language", 422)

    def existing(q):
        recorded = q("select * from upload_requests where id=:k", k=key)
        drop = q("select station,author from drops where id=:k", k=key)
        reply = q("select source,sender from replies where id=:k", k=key)
        if recorded:
            check(recorded[0] == dict(id=key, actor=u, kind=kind, target=target),
                  "Request already used for another recording", 409)
            check((drop if kind == "drop" else reply), "Recording was deleted", 409)
            return True
        # Preserve UUID idempotency for records made before this migration.
        if drop or reply:
            check(
                (kind == "drop" and drop == [dict(station=s, author=u)])
                or (kind == "reply" and reply == [dict(source=d, sender=u)]),
                "Request already used for another recording", 409,
            )
            return True
        return False

    def quota(q):
        check_voice_quota(q,u)
        if not d:
            count = q("select count(*) as n from drops where station=:s and episode is null", s=s)[0]["n"]
            check(count < MAX_PENDING_STATION, "Station has too many pending recordings", 429)

    with transaction(write=False) as q:
        validate(q)
        if existing(q):
            return key
        quota(q)
    data = audio.file.read(MAX_AUDIO_BYTES + 1)
    check(len(data) <= MAX_AUDIO_BYTES, "Audio too large", 413)
    pcm = convert(data)
    keys = []
    try:
        if d:
            keys.append(stage(convert(pcm, True)))
        else:
            keys.append(stage(data))
            keys.append(stage(pcm))
        with transaction() as q:
            if hosted:
                q("select id from profiles where id=:u for update",u=u)
            if d:
                for match in q("select station from drops where id=:d", d=d):
                    lock_station(q, match["station"])
            else:
                lock_station(q, s)
            row = validate(q)
            # Unique request ID arbitrates concurrent cross-station retries.
            if existing(q):
                purge(q, *keys)
                return key
            quota(q)
            if not q("insert into upload_requests values (:k,:u,:kind,:target) on conflict do nothing returning id", k=key,u=u,kind=kind,target=target):
                check(existing(q), "Request conflict", 409)
                purge(q, *keys)
                return key
            if row:
                q(
                    "insert into replies values (:k,:u,:a,:d,:o,:f,:t)",
                    k=key,u=u,a=row["author"],d=d,o=offset,f=keys[0],t=time.time(),
                )
                q("update episodes set sent=sent+1 where id=:e", e=row["episode"])
            else:
                q(
                    "insert into drops values (:k,:s,:u,:r,:f,:c,:l,'{}',null,:t)",
                    k=key,s=s,u=u,r=keys[0],f=keys[1],c=int(consent),l=lang,t=time.time(),
                )
            if not row and memory_opt_in:
                q("insert into story_memory(drop_id,permission_id) values (:d,:p)",d=key,p=uid())
            if not row and early_listen:
                grant_early_listen(q,key,member(q,s,u),time.time())
            promote(q,*keys)
    except Exception:
        # Unpublished objects are already durably staged and can always be
        # recovered by GC even if this immediate cleanup transaction fails.
        if keys:
            try:
                with transaction() as q:
                    for k in keys:
                        if q("select 1 from object_staging where audio=:k",k=k):
                            purge(q,k)
            except Exception:
                pass
        raise
    return key


def check_voice_quota(q,u):
    cutoff=time.time()-3600
    count=q("""select (select count(*) from drops where author=:u and created>:t) +
      (select count(*) from replies where sender=:u and created>:t) +
      (select count(*) from private_voice_messages where sender=:u and created>:t) as n""",u=u,t=cutoff)[0]["n"]
    check(count<MAX_DROPS_PER_HOUR,"Recording limit reached. Please try later.",429)


@app.post("/stations/{s}/private-voice")
def send_private_voice(s:str,audio:UploadFile,request_id:Annotated[UUID,Form()],recipient:str=Form(min_length=1,max_length=64),
                       consent:bool=Form(False),early_listen:bool=Form(False),memory_opt_in:bool=Form(False),u=User):
    check(recipient!=u,"Choose another station member",422)
    check(not (consent or early_listen or memory_opt_in),"Private voice notes cannot be processed or shared to the station",422)
    key=digest(u+str(request_id));target=s+":"+recipient
    def validate(q):
        member(q,s,u);member(q,s,recipient)
    def existing(q):
        requests=q("select * from upload_requests where id=:k",k=key)
        voice=q("select station,sender,recipient from private_voice_messages where id=:k",k=key)
        if requests:
            check(requests[0]==dict(id=key,actor=u,kind="private_voice",target=target),"Request already used for another recording or recipient",409)
            check(voice==[dict(station=s,sender=u,recipient=recipient)],"Private voice was deleted",409)
            return True
        check(not voice,"Private voice request conflict",409)
        # Also reject historical pre-ledger upload IDs.
        check(not q("select 1 from drops where id=:k union all select 1 from replies where id=:k",k=key),"Request already used for another recording",409)
        return False
    with transaction(write=False) as q:
        validate(q)
        if existing(q):return key
        check_voice_quota(q,u)
    raw=audio.file.read(MAX_AUDIO_BYTES+1);check(len(raw)<=MAX_AUDIO_BYTES,"Audio too large",413)
    pcm=convert(raw);duration=len(pcm)/48000
    media_key=stage(convert(pcm,True))
    try:
        with transaction() as q:
            if hosted:q("select id from profiles where id=:u for update",u=u)
            lock_station(q,s);validate(q)
            if existing(q):purge(q,media_key);return key
            check_voice_quota(q,u)
            if not q("insert into upload_requests values(:k,:u,'private_voice',:t) on conflict do nothing returning id",k=key,u=u,t=target):
                check(existing(q),"Request conflict",409);purge(q,media_key);return key
            q("insert into private_voice_messages(id,station,sender,recipient,audio,created,duration) values(:k,:s,:u,:r,:a,:t,:d)",k=key,s=s,u=u,r=recipient,a=media_key,t=time.time(),d=duration)
            promote(q,media_key)
    except Exception:
        try:
            with transaction() as q:
                if q("select 1 from object_staging where audio=:k",k=media_key):purge(q,media_key)
        except Exception:pass
        raise
    return key


@app.delete("/private-voices/{v}")
def delete_private_voice(v:str,u=User):
    with transaction() as q:
        rows=q("select station from private_voice_messages where id=:v and sender=:u",v=v,u=u)
        check(rows);sid=rows[0]["station"];lock_station(q,sid);member(q,sid,u)
        deleted=q("delete from private_voice_messages where id=:v and sender=:u and station=:s returning audio",v=v,u=u,s=sid)
        check(deleted);purge(q,deleted[0]["audio"])
    clean()


def due_broadcast(station_row, manual=False, now=None):
    zone=ZoneInfo(station_row["zone"])
    now=datetime.now(zone) if now is None else now.astimezone(zone)
    today=now.date()
    if manual:
        return str(today),now.timestamp()
    alarm=datetime.strptime(station_row["alarm"],"%H:%M").time()
    due=datetime.combine(today,alarm,tzinfo=zone)
    if now.timestamp()<due.timestamp():
        due=datetime.combine(today-timedelta(days=1),alarm,tzinfo=zone)
    return str(due.date()),due.timestamp()


def next_broadcast_slot(station_row, occupied_days, now=None):
    """Next *future* daily slot not already occupied by a cassette.

    This is a schedule opportunity, not a promise of audio or precise Free
    hosting delivery. Follow the same ZoneInfo fold rule as due_broadcast.
    """
    zone=ZoneInfo(station_row["zone"])
    instant=datetime.now(zone) if now is None else now.astimezone(zone)
    alarm=datetime.strptime(station_row["alarm"],"%H:%M").time()
    day=instant.date()
    # At most len(occupied_days) consecutive days can be reserved. Failed,
    # working and manual episodes also reserve a day by the existing invariant.
    for _ in range(len(occupied_days)+2):
        cutoff=datetime.combine(day,alarm,tzinfo=zone)
        at=cutoff.timestamp()
        if at>instant.timestamp() and str(day) not in occupied_days:
            # Convert the actual instant back across a spring-forward gap.
            return {"at":at,"day":str(day),
                    "local_time":datetime.fromtimestamp(at,zone).strftime("%H:%M")}
        day+=timedelta(days=1)
    raise RuntimeError("Unable to derive next broadcast slot")


def grant_early_listen(q,d,station_row,now):
    """Caller holds station lock and is the author; never retroactively grant."""
    row=q("select episode,station from drops where id=:d",d=d)
    check(row and row[0]["station"]==station_row["id"] and row[0]["episode"] is None,
          "Only a queued recording can be shared before broadcast",409)
    active=q("select expires from queued_listens where drop_id=:d and expires>:at",d=d,at=now)
    if active:
        return {"enabled":True,"expires":active[0]["expires"]}
    occupied={r["day"] for r in q("select day from episodes where station=:s",s=station_row["id"])}
    deadline=next_broadcast_slot(station_row,occupied,datetime.fromtimestamp(now,timezone.utc))["at"]
    q("""insert into queued_listens(drop_id,permission_id,granted,expires) values(:d,:p,:at,:exp)
          on conflict(drop_id) do update set permission_id=excluded.permission_id,granted=excluded.granted,expires=excluded.expires""",
      d=d,p=uid(),at=now,exp=deadline)
    return {"enabled":True,"expires":deadline}


class EarlyListenSetting(BaseModel):
    model_config={"extra":"forbid"}
    enabled:StrictBool


@app.post("/drops/{d}/early-listen")
def early_listen_setting(d:str,data:EarlyListenSetting,u=User):
    with transaction() as q:
        rows=q("select station from drops where id=:d and author=:u",d=d,u=u)
        check(rows)
        sid=rows[0]["station"];lock_station(q,sid)
        station_row=member(q,sid,u)
        check(q("select 1 from drops where id=:d and author=:u and station=:s",d=d,u=u,s=sid))
        if not data.enabled:
            q("delete from queued_listens where drop_id=:d",d=d)
            return {"enabled":False,"expires":None}
        return grant_early_listen(q,d,station_row,time.time())


def broadcast_receipt(q,sid,day,eid,outcome,instant=None,replay=False):
    """Queue outcome, actual edition and remaining pending under station lock."""
    row=q("select status,edition,day from episodes where id=:e and station=:s",e=eid,s=sid) if eid else []
    pending=q("select count(*) as n from drops where station=:s and episode is null",s=sid)[0]["n"]
    station_row=q("select * from stations where id=:s",s=sid)[0]
    occupied={r["day"] for r in q("select day from episodes where station=:s",s=sid)}
    return {"id":eid if row else None,"outcome":outcome,"status":row[0]["status"] if row else None,
            "edition":row[0]["edition"] if row else None,"day":row[0]["day"] if row else day,"pending":pending,
            "next_broadcast":next_broadcast_slot(station_row,occupied,instant),"replay":replay}


def queue(q,s,manual=False,now=None,receipt=False,allow_extra=False):
    sid=s["id"];lock_station(q,sid)
    rows=q("select * from stations where id=:s",s=sid)
    if not rows:return
    instant=now if now is not None else datetime.now(timezone.utc)
    day,cutoff=due_broadcast(rows[0],manual,instant)
    result=lambda eid,outcome:broadcast_receipt(q,sid,day,eid,outcome,instant) if receipt else eid
    todays=q("select id,status,edition from episodes where station=:s and day=:day order by edition desc,id",s=sid,day=day)
    latest=todays[0] if todays else None
    # A station may have an old-day worker lease. Do not build an unlimited
    # backlog of manual episodes while any batch is in flight.
    active=q("select id from episodes where station=:s and status in ('queued','working') order by day desc,edition desc,id limit 1",s=sid)
    if active and manual:return result(active[0]["id"],"reused")
    # The scheduler may catch up the latest missed cutoff on a different day
    # (as in the original daily policy), but never generates an extra edition.
    eligible=q("select id from drops where station=:s and episode is null and created<=:cutoff limit 1",s=sid,cutoff=cutoff)
    if latest:
        if manual and latest["status"]=="failed" and (not allow_extra or not eligible):
            q("update episodes set attempts=0,status='queued',lease=0,revision=revision+1 where id=:e",e=latest["id"])
            return result(latest["id"],"retried")
        # A failed earlier cassette remains independently retryable in Archive.
        # Only an explicit new-batch intent can air newly queued voices today.
        if not manual or not allow_extra or latest["status"] not in ("ready","failed"):return result(latest["id"],"reused")
    if not eligible:return result(latest["id"],"reused") if latest else result(None,"empty")
    edition=(latest["edition"]+1) if latest else 1;e=uid()
    if q("""insert into episodes(id,station,day,status,audio,manifest,attempts,lease,revision,calls,listens,sent,edition)
             values (:e,:s,:day,'queued',null,'[]',0,0,1,0,0,0,:edition) on conflict do nothing returning id""",e=e,s=sid,day=day,edition=edition):
        q("update drops set episode=:e where id in (select id from drops where station=:s and episode is null and created<=:cutoff order by created,id limit :n)",s=sid,e=e,cutoff=cutoff,n=MAX_EPISODE_CLIPS)
        q("delete from queued_listens where drop_id in (select id from drops where episode=:e)",e=e)
        return result(e,"created")
    existing=q("select id from episodes where station=:s and day=:day and edition=:v",s=sid,day=day,v=edition)[0]["id"]
    return result(existing,"reused")


def schedule_due(q, now=None):
    """Use exactly the same station/day lock and unique-key path on every wake."""
    instant = now if now is not None else datetime.now(timezone.utc)
    for s in q("select s.* from stations s where exists(select 1 from drops d where d.station=s.id and d.episode is null) order by s.id"):
        queue(q, s, now=instant)


@app.post("/internal/scheduler/wake")
def scheduler_wake(request: Request, payload: dict):
    # The cookie-less Cron caller has only this fixed operation; it cannot
    # request a station, bypass consent, force a future episode or run AI.
    if not SCHEDULER_SECRET:
        raise HTTPException(404, "Not found")
    check(payload == {} and scheduler_signature_valid(
        SCHEDULER_SECRET, request.headers.get("x-freq-scheduler-timestamp"),
        request.headers.get("x-freq-scheduler-signature"), time.time(),
    ), "Scheduler authorization failed")
    # Consume each signed timestamp at most once, in the same transaction as
    # scheduling. Failed transactions can safely retry; out-of-order/replayed
    # signatures are accepted as no-ops. No new table or user record required.
    stamp = int(request.headers["x-freq-scheduler-timestamp"])
    with transaction() as q:
        fresh = q("""insert into service_status(name,updated,status)
            values ('cron-accepted',:at,'accepted')
            on conflict(name) do update set updated=excluded.updated,status=excluded.status
            where service_status.updated < excluded.updated returning name""", at=stamp)
        if fresh:
            schedule_due(q)
    # Station/day/edition uniqueness remains the final episode guard; existing worker
    # leases are untouched and only the normal worker can claim/render.
    return {"status": "accepted"}


class BroadcastIntent(BaseModel):
    model_config={"extra":"forbid"}
    request_id:UUID|None=None


@app.post("/stations/{s}/episodes")
def broadcast(s:str,receipt:bool=False,data:BroadcastIntent|None=None,u=User):
    with transaction() as q:
        # Match upload's lock order; serialize an actor's reused request ID
        # even if two concurrent calls target different owned stations.
        if data and data.request_id and hosted:q("select id from profiles where id=:u for update",u=u)
        lock_station(q,s);station_row=member(q,s,u,True)
        if not data or not data.request_id:
            # Old clients did not express an explicit additional-edition intent.
            return queue(q,station_row,True,receipt=receipt)
        key=digest("broadcast:"+u+":"+str(data.request_id));instant=datetime.now(timezone.utc)
        previous=q("select * from broadcast_requests where id=:k",k=key)
        if previous:
            row=previous[0];check(row["actor"]==u and row["station"]==s,"Broadcast request already used for another station",409)
            outcome=broadcast_receipt(q,s,row["day"],row["episode"],row["outcome"],instant,replay=True)
            return outcome if receipt else outcome["id"]
        count=q("select count(*) as n from broadcast_requests where actor=:u and station=:s and created>:t",u=u,s=s,t=instant.timestamp()-3600)[0]["n"]
        check(count<60,"Too many broadcast requests. Please try later.",429)
        outcome=queue(q,station_row,True,now=instant,receipt=True,allow_extra=True)
        q("insert into broadcast_requests(id,actor,station,episode,day,outcome,created) values(:k,:u,:s,:e,:day,:outcome,:t)",k=key,u=u,s=s,e=outcome["id"],day=outcome["day"],outcome=outcome["outcome"],t=instant.timestamp())
        return outcome if receipt else outcome["id"]


@app.post("/episodes/{e}/retry")
def retry_episode(e: str, u=User):
    """Retry the exact failed cassette, even after its local date changes."""
    with transaction() as q:
        rows=q("select station from episodes where id=:e",e=e)
        check(rows)
        sid=rows[0]["station"]
        lock_station(q,sid)
        member(q,sid,u,True)
        rows=q("select status from episodes where id=:e and station=:s",e=e,s=sid)
        check(rows)
        if rows[0]["status"]=="failed":
            check(q("select 1 from drops where episode=:e limit 1",e=e),"No recordings remain",409)
            # Retain the episode's actual day and AI-call budget. Duplicate
            # requests see queued/working/ready and cannot reset its lease.
            q("update episodes set status='queued',attempts=0,lease=0,revision=revision+1 where id=:e and status='failed'",e=e)
        return e


class MemoryPermission(BaseModel):
    enabled: bool


class MemoryTopic(BaseModel):
    category: str = Field(max_length=24)


class MemoryQuery(BaseModel):
    query: str = Field(default="",max_length=180)
    semantic: bool = False
    category: str | None = Field(default=None,max_length=24)


def memory_rows(q,s,u,drop=None):
    member(q,s,u)
    rows=q("""select d.id,d.lang,d.captions,d.author,p.name,e.id as episode,e.day,e.revision,e.manifest,
            m.permission_id,m.category,m.embedding_key,m.embedding,m.prism_key,m.suggestion
        from story_memory m join drops d on d.id=m.drop_id join episodes e on e.id=d.episode and e.station=d.station
        join profiles p on p.id=d.author join members a on a.station=d.station and a.person=d.author
        where d.station=:s and d.consent=1 and e.status='ready' and (cast(:d as text) is null or d.id=:d)
        order by e.day desc,d.created desc,d.id limit :n""",s=s,d=drop,n=memory.MAX_STORIES)
    result=[]
    for row in rows:
        try:
            # Match real source caption to the current ready manifest; never
            # accept a generated host part or private reply as a document.
            text=json.loads(row["captions"]).get(row["lang"])
            part=next(p for p in json.loads(row["manifest"]) if p["id"]==row["id"] and p.get("author")==row["author"])
            if not isinstance(text,str) or not text.strip() or part.get("captions",{}).get(row["lang"])!=text:
                continue
            start,end=float(part["start"]),float(part["end"])
            if not (math.isfinite(start) and math.isfinite(end) and 0<=start<end):
                continue
        except (ValueError,TypeError,KeyError,AttributeError,StopIteration):
            continue
        full_caption=text.strip()
        row["text"],row["start"],row["end"]=full_caption[:memory.MAX_CAPTION_CHARS],start,end
        row["key"]=digest(json.dumps([row["episode"],row["revision"],row["lang"],full_caption],ensure_ascii=False))
        result.append(row)
    return result


def same_memory(a,b):
    return a["key"]==b["key"] and a["permission_id"]==b["permission_id"]


def cached_vector(row):
    if row["embedding_key"]!=memory.EMBEDDING_MODEL+":"+row["key"] or not row["embedding"]:
        return None
    try:
        return memory.vector(json.loads(row["embedding"]))
    except (ValueError,TypeError):
        return None


def memory_result(row):
    # Bounded source text only. Never return the cache, permission ID or
    # vendor response, nor expose a private reply or a generated host voice.
    return {"segment":row["id"],"episode":row["episode"],"revision":row["revision"],"day":row["day"],
            "name":row["name"],"start":row["start"],"end":row["end"],"category":row["category"],
            "excerpt":row["text"][:240]}


@app.post("/drops/{d}/memory")
def memory_permission(d:str, data:MemoryPermission, u=User):
    with transaction() as q:
        rows=q("select station from drops where id=:d and author=:u",d=d,u=u)
        check(rows)
        s=rows[0]["station"]
        lock_station(q,s);member(q,s,u)
        rows=q("select consent from drops where id=:d and author=:u and station=:s",d=d,u=u,s=s)
        check(rows)
        if not data.enabled:
            q("delete from story_memory where drop_id=:d",d=d)
            return {"enabled":False}
        check(rows[0]["consent"]==1,"Caption consent must be enabled before Memory Finder",409)
        q("insert into story_memory(drop_id,permission_id) values (:d,:p) on conflict do nothing",d=d,p=uid())
        return {"enabled":True,"category":q("select category from story_memory where drop_id=:d",d=d)[0]["category"]}


@app.post("/drops/{d}/memory/topic")
def memory_topic(d:str,data:MemoryTopic,u=User):
    check(data.category in memory.TOPICS,"Unknown story topic",422)
    with transaction() as q:
        rows=q("select station from drops where id=:d and author=:u",d=d,u=u)
        check(rows)
        s=rows[0]["station"]
        lock_station(q,s);member(q,s,u)
        # Saving a category must never silently re-enable a permission revoked
        # from another tab/device while the editor was open.
        check(q("select 1 from story_memory m join drops d on d.id=m.drop_id where d.id=:d and d.author=:u and d.consent=1",d=d,u=u),"Memory permission changed. Re-open your recording.",409)
        q("update story_memory set category=:c where drop_id=:d",c=data.category,d=d)
        return {"category":data.category}


@app.get("/stations/{s}/memory/{d}")
def memory_open(s:str,d:str,u=User):
    with transaction(write=False) as q:
        rows=memory_rows(q,s,u,d)
        check(rows,"This memory changed or is no longer shared",404)
        return memory_result(rows[0])


@app.post("/stations/{s}/memory/search")
def memory_search(s:str, data:MemoryQuery,u=User):
    query=data.query.strip()
    check(data.category is None or data.category in memory.TOPICS,"Unknown story topic",422)
    check(query or data.category,"Enter a memory or choose a topic",422)
    with transaction(write=False) as q:
        snapshot=memory_rows(q,s,u)
    if data.category:
        snapshot=[r for r in snapshot if r["category"]==data.category]
    vectors={};query_vector=None;mode="keyword";reason=None
    if data.semantic and query:
        if not snapshot:
            reason="No shared, opted-in captions are ready yet."
        elif not memory.configured():
            reason="Semantic search is unavailable. Showing keyword matches."
        else:
            missing=[]
            for row in snapshot:
                v=cached_vector(row)
                if v is None: missing.append(row)
                else: vectors[row["id"]]=v
            # Explicit search gesture only, at most one bounded call. No query
            # log/cache, no private reply, and no automatic credential retries.
            output=memory.embeddings(u,query,[r["text"] for r in missing])
            if output is None:
                reason="Semantic search is busy or unavailable. Showing keyword matches."
            else:
                query_vector=output[0]
                vectors.update({r["id"]:v for r,v in zip(missing,output[1:])})
                mode="semantic"
    # Revalidate every permission/revision after the potentially slow provider
    # call. Station mutations serialize with this cache write; expired results
    # cannot revive withdrawn/deleted/removed stories.
    with transaction() as q:
        lock_station(q,s)
        current={r["id"]:r for r in memory_rows(q,s,u)}
        matches=[]
        for a in snapshot:
            row=current.get(a["id"])
            if not row or not same_memory(a,row) or (data.category and row["category"]!=data.category):
                continue
            keyword=memory.lexical(query,row["text"])
            v=vectors.get(row["id"])
            score=None
            if query_vector is not None and v is not None:
                if cached_vector(row) is None:
                    q("update story_memory set embedding_key=:k,embedding=:v where drop_id=:d and permission_id=:p",
                        k=memory.EMBEDDING_MODEL+":"+row["key"],v=json.dumps(v,separators=(",",":")),d=row["id"],p=row["permission_id"])
                score=memory.similarity(query_vector,v)
            if keyword>0 or (score is not None and score>=.30):
                # Exact words first; semantic-only candidates remain ranked by
                # meaning. Cosine scores are not probabilities or guarantees.
                rank=max(keyword,score if score is not None else 0)
                matches.append((rank,row["day"],memory_result(row)))
        matches.sort(key=lambda item:(item[0],item[1]),reverse=True)
        return {"mode":mode,"reason":reason,"searched":len(snapshot),"limit":memory.MAX_STORIES,
                "results":[r[2] for r in matches[:memory.MAX_RESULTS]]}


@app.post("/drops/{d}/memory/suggest")
def memory_suggest(d:str,u=User):
    with transaction(write=False) as q:
        rows=q("select station from drops where id=:d and author=:u",d=d,u=u)
        check(rows)
        s=rows[0]["station"]
        eligible=memory_rows(q,s,u,d)
        check(eligible,"Share and opt in a captioned, ready cassette recording first",409)
        row=eligible[0]
    key=memory.PRISM_MODEL+":"+row["key"]
    answer=row["suggestion"] if row["prism_key"]==key and row["suggestion"] in memory.TOPICS else memory.suggest(u,row["text"])
    with transaction() as q:
        lock_station(q,s)
        current=memory_rows(q,s,u,d)
        check(current and current[0]["author"]==u and same_memory(row,current[0]),"Recording or permission changed. Try again.",409)
        if answer is None:
            return {"status":"unavailable","category":None}
        q("update story_memory set prism_key=:k,suggestion=:c where drop_id=:d and permission_id=:p",k=key,c=answer,d=d,p=row["permission_id"])
        # A suggestion is not a saved category. The author must choose Save topic.
        return {"status":"uncertain" if answer=="uncategorized" else "suggested","category":answer}


# Private notes: author-only separate storage and explicit per-request Dictate.
# Never part of station episode manifests, Memory Finder or private replies.
class NoteVersion(BaseModel):
    version: str | None = Field(default=None,max_length=64)


class SavePrivateNote(NoteVersion):
    text: str = Field(max_length=dictate.MAX_NOTE)


class GeneratePrivateNote(NoteVersion):
    consent: StrictBool


def note_source(q,d,u,write=False):
    rows=q("select id,station,author,audio,lang,consent from drops where id=:d and author=:u",d=d,u=u)
    check(rows)
    if write:
        lock_station(q,rows[0]["station"])
        rows=q("select id,station,author,audio,lang,consent from drops where id=:d and author=:u",d=d,u=u)
        check(rows)
    member(q,rows[0]["station"],u)
    return rows[0]


def note_row(q,d):
    rows=q("select version,note_text,generation,generation_until from private_notes where drop_id=:d",d=d)
    return rows[0] if rows else None


def note_version(row):
    return row["version"] if row else None


def verify_note_version(row,expected):
    check(note_version(row)==expected,"Private note changed. Reopen it before editing.",409)


@app.get("/drops/{d}/private-note")
def private_note(d:str,u=User):
    with transaction(write=False) as q:
        note_source(q,d,u)
        row=note_row(q,d)
        return {"version":note_version(row),"text":row["note_text"] if row else ""}


@app.post("/drops/{d}/private-note")
def save_private_note(d:str,data:SavePrivateNote,u=User):
    value=dictate.clean_text(data.text)
    check(value,"Enter a private note of up to 4,000 characters",422)
    version=uid()
    with transaction() as q:
        note_source(q,d,u,True);verify_note_version(note_row(q,d),data.version)
        q("""insert into private_notes(drop_id,version,note_text,generation,generation_until)
             values (:d,:v,:t,null,0) on conflict(drop_id) do update set
             version=excluded.version,note_text=excluded.note_text,generation=null,generation_until=0""",d=d,v=version,t=value)
    return {"version":version,"text":value}


@app.delete("/drops/{d}/private-note")
def delete_private_note(d:str,data:NoteVersion,u=User):
    with transaction() as q:
        note_source(q,d,u,True);verify_note_version(note_row(q,d),data.version)
        q("delete from private_notes where drop_id=:d",d=d)
    return {"version":None,"text":""}


@app.post("/drops/{d}/private-note/dictate")
def dictate_private_note(d:str,data:GeneratePrivateNote,u=User):
    check(data.consent is True,"Explicit permission to send this recording to Sarvam Dictate is required",422)
    with transaction(write=False) as q:
        source=note_source(q,d,u);row=note_row(q,d);verify_note_version(row,data.version)
        check(not row or not row["generation"] or row["generation_until"]<=time.time(),"A Dictate draft is already being prepared",409)
    if not dictate.configured():return {"status":"unavailable","version":data.version}
    # Existing private normalized 24kHz mono PCM, not a public URL or the
    # original upload. The clip endpoint accepts at most 30 seconds.
    try:pcm=obj(source["audio"])
    except (httpx.HTTPError,OSError,ValueError):raise HTTPException(409,"Recording unavailable. You can still write a note.") from None
    check(dictate.valid_pcm(pcm),"Dictate supports recordings up to 30 seconds. You can write a note manually.",422)
    generation,version=uid(),data.version or uid()
    with transaction() as q:
        current=note_source(q,d,u,True);check(current==source,"Recording permission changed",409)
        row=note_row(q,d);verify_note_version(row,data.version)
        check(not row or not row["generation"] or row["generation_until"]<=time.time(),"A Dictate draft is already being prepared",409)
        q("""insert into private_notes(drop_id,version,note_text,generation,generation_until)
             values (:d,:v,'',:g,:t) on conflict(drop_id) do update set
             generation=excluded.generation,generation_until=excluded.generation_until""",d=d,v=version,g=generation,t=time.time()+45)
    # No remote call within DB transaction, no retries. Revocation during the
    # request cannot recall submitted bytes but must discard its late output.
    result=dictate.generate(u,pcm,source["lang"])
    with transaction() as q:
        current=note_source(q,d,u,True);row=note_row(q,d)
        check(current==source and row and row["version"]==version and row["generation"]==generation,"Recording or private note permission changed. Draft discarded.",409)
        q("update private_notes set generation=null,generation_until=0 where drop_id=:d and generation=:g",d=d,g=generation)
    return {**result,"version":version}


# Family letters: explicit one-page OCR into a private draft, never an automatic
# publication or Memory Finder input. Only reviewed text may be shared.
class LetterContent(BaseModel):
    title: str = Field(max_length=document_ai.MAX_TITLE)
    body: str = Field(max_length=document_ai.MAX_BODY)
    shared: StrictBool


class NewLetter(LetterContent):
    request_id: UUID


class LetterEdit(LetterContent):
    version: str = Field(min_length=1,max_length=64)


class LetterVersion(BaseModel):
    version: str = Field(min_length=1,max_length=64)


def letter_content(data):
    title=document_ai.clean_text(data.title,document_ai.MAX_TITLE)
    body=document_ai.clean_text(data.body)
    check(title and body,"Enter a title and text to save your letter",422)
    return title,body,int(data.shared)


def letter_row(q,l,u,author=False,write=False):
    rows=q("select * from family_letters where id=:l",l=l)
    check(rows and (rows[0]["author"]==u if author else rows[0]["author"]==u or rows[0]["shared"]==1))
    if write:
        lock_station(q,rows[0]["station"])
        rows=q("select * from family_letters where id=:l",l=l)
        check(rows and rows[0]["author"]==u)
    member(q,rows[0]["station"],u)
    return rows[0]


def letter_public(q,row,u,full=True):
    mine=row["author"]==u
    if "author_name" in row:
        name=row["author_name"]
    else:
        who=q("select name from profiles where id=:u",u=row["author"])
        name=who[0]["name"] if who else None
    status=row["scan_status"]
    if status=="submitting" and row["poll_after"]<=time.time():status="unknown"
    if status=="pending" and row["created"]+document_ai.SCAN_TTL<=time.time():status="unavailable"
    public={"id":row["id"],"title":row["title"],"created":row["created"],"author":name or "Family member",
            "mine":mine,"shared":row["shared"]==1,"status":status if mine else "shared"}
    if mine:public.update(version=row["version"],poll_after=row["poll_after"] if status=="pending" else 0)
    if full:public["body"]=row["body"]
    return public


def letter_existing(q,key,s,u,kind):
    rows=q("select * from upload_requests where id=:k",k=key)
    if not rows:return None
    check(rows[0]==dict(id=key,actor=u,kind=kind,target=s),"Request already used for another action",409)
    letters=q("select * from family_letters where id=:k and station=:s and author=:u",k=key,s=s,u=u)
    check(letters,"Letter was deleted. Select a new photo or start a new letter.",409)
    return letter_public(q,letters[0],u)


def letter_quota(q,s,u):
    n=q("select count(*) as n from family_letters where station=:s",s=s)[0]["n"]
    own=q("select count(*) as n from family_letters where station=:s and author=:u",s=s,u=u)[0]["n"]
    check(n<100 and own<20,"Letter limit reached. Delete an unused letter before adding more.",429)


def letter_key(user,request_id):
    return digest("letter:"+user+str(request_id))


@app.get("/stations/{s}/letters")
def family_letters(s:str,u=User):
    with transaction(write=False) as q:
        member(q,s,u)
        # Only summary fields are fetched; no OCR body or provider job ID
        # and no per-row profile round trips on the low-resource host.
        rows=q("""select l.id,l.title,l.author,l.version,l.shared,l.scan_status,l.poll_after,l.created,p.name as author_name
                  from family_letters l left join profiles p on p.id=l.author
                  where l.station=:s and (l.shared=1 or l.author=:u) order by l.created desc limit 100""",s=s,u=u)
        return [letter_public(q,row,u,False) for row in rows]


@app.get("/letters/{l}")
def read_letter(l:str,u=User):
    with transaction(write=False) as q:
        return letter_public(q,letter_row(q,l,u),u)


@app.post("/stations/{s}/letters/manual")
def create_letter(s:str,data:NewLetter,u=User):
    title,body,shared=letter_content(data)
    key=letter_key(u,data.request_id)
    with transaction() as q:
        lock_station(q,s);member(q,s,u)
        existing=letter_existing(q,key,s,u,"letter-manual")
        if existing:return existing
        letter_quota(q,s,u)
        q("insert into upload_requests values (:k,:u,'letter-manual',:s)",k=key,u=u,s=s)
        q("""insert into family_letters(id,station,author,version,title,body,shared,scan_status,created)
             values(:k,:s,:u,:v,:title,:body,:shared,'saved',:t)""",k=key,s=s,u=u,v=uid(),title=title,body=body,shared=shared,t=time.time())
        return letter_public(q,letter_row(q,key,u,True),u)


@app.post("/stations/{s}/letters/scan")
def scan_letter(s:str,photo:UploadFile,request_id:Annotated[UUID,Form()],
                consent: str=Form(""),language: str=Form("en-IN"),content_type:str=Form("mixed"),u=User):
    check(consent=="true","Explicit permission to send this photo to Sarvam Document AI is required",422)
    check(language in langs and content_type in ("printed","handwritten","mixed"),"Invalid document language or content type",422)
    key=letter_key(u,request_id)
    with transaction(write=False) as q:
        member(q,s,u)
        existing=letter_existing(q,key,s,u,"letter-scan")
        if existing:return existing
        letter_quota(q,s,u)
    check(document_ai.configured(),"Document AI is unavailable. Write your letter manually.",409)
    raw=photo.file.read(document_ai.MAX_IMAGE+1)
    check(len(raw)<=document_ai.MAX_IMAGE,"Photo too large (4 MB maximum)",413)
    try:prepared=document_ai.prepare_image(raw)
    except ValueError as error:raise HTTPException(422,str(error)) from None
    except RuntimeError:raise HTTPException(429,"Image processing is busy. Please retry.") from None
    del raw
    generation=uid()
    with transaction() as q:
        lock_station(q,s);member(q,s,u)
        existing=letter_existing(q,key,s,u,"letter-scan")
        if existing:return existing
        letter_quota(q,s,u)
        q("insert into upload_requests values (:k,:u,'letter-scan',:s)",k=key,u=u,s=s)
        q("""insert into family_letters(id,station,author,version,title,scan_status,operation,poll_after,created)
             values (:k,:s,:u,:v,'Scanned letter','submitting',:g,:p,:t)""",
          k=key,s=s,u=u,v=uid(),g=generation,p=time.time()+45,t=time.time())
    # A committed idempotency tombstone precedes submission; a lost response
    # cannot trigger another Parse job. Only a normalized one-page JPEG leaves.
    result=document_ai.submit(u,prepared,language,content_type,key)
    del prepared
    with transaction() as q:
        row=letter_row(q,key,u,True,True)
        check(row["operation"]==generation and row["scan_status"]=="submitting","Letter changed; scan response discarded",409)
        q("update family_letters set scan_status=:state,job_id=:job,operation=null,poll_after=:next,version=:v where id=:k",
          state=result["status"],job=result.get("job_id"),next=time.time()+result.get("delay",0),v=uid(),k=key)
        return letter_public(q,letter_row(q,key,u,True),u)


@app.post("/letters/{l}/poll")
def poll_letter(l:str,u=User):
    generation=uid();now=time.time()
    with transaction() as q:
        row=letter_row(q,l,u,True,True)
        if row["scan_status"]=="submitting" and row["poll_after"]<=now:
            q("update family_letters set scan_status='unknown',operation=null,version=:v where id=:l",v=uid(),l=l)
            return letter_public(q,letter_row(q,l,u,True),u)
        if row["scan_status"]!="pending" or row["poll_after"]>now:
            return letter_public(q,row,u)
        if row["poll_count"]>=document_ai.MAX_POLLS or row["created"]+document_ai.SCAN_TTL<=now:
            q("update family_letters set scan_status='unavailable',job_id=null,operation=null,version=:v where id=:l",v=uid(),l=l)
            return letter_public(q,letter_row(q,l,u,True),u)
        check(document_ai.valid_job(row["job_id"]),"Document scan is unavailable",409)
        q("update family_letters set operation=:g,poll_after=:next,poll_count=poll_count+1 where id=:l",g=generation,next=now+45,l=l)
        job=row["job_id"]
    result=document_ai.poll(job)
    with transaction() as q:
        row=letter_row(q,l,u,True,True)
        check(row["operation"]==generation and row["scan_status"]=="pending" and row["job_id"]==job,
              "Letter changed; scan response discarded",409)
        state=result["status"];text=result.get("text","")
        if state=="pending":
            q("update family_letters set operation=null,poll_after=:next where id=:l",l=l,next=time.time()+result.get("delay",4))
        else:
            q("""update family_letters set scan_status=:state,body=:body,job_id=null,operation=null,poll_after=0,version=:v
                 where id=:l""",state=state,body=text,v=uid(),l=l)
        return letter_public(q,letter_row(q,l,u,True),u)


@app.post("/letters/{l}/save")
def save_letter(l:str,data:LetterEdit,u=User):
    title,body,shared=letter_content(data)
    with transaction() as q:
        row=letter_row(q,l,u,True,True)
        check(row["version"]==data.version,"Letter changed. Reopen it before editing.",409)
        # Explicit save replaces the review draft and cancels any unfinished
        # FREQ polling. No provider output can publish after this transaction.
        q("""update family_letters set title=:title,body=:body,shared=:shared,scan_status='saved',
             job_id=null,operation=null,poll_after=0,version=:v where id=:l""",
          title=title,body=body,shared=shared,v=uid(),l=l)
        return letter_public(q,letter_row(q,l,u,True),u)


@app.delete("/letters/{l}")
def delete_letter(l:str,data:LetterVersion,u=User):
    with transaction() as q:
        row=letter_row(q,l,u,True,True)
        check(row["version"]==data.version,"Letter changed. Reopen it before deleting.",409)
        q("delete from family_letters where id=:l",l=l)
    return {"deleted":True}


# Independent localized copies. Source audio, episodes, captions, reply and
# Memory Finder data remain unchanged. Only current author can upload/approve.
class LocalizeDrop(BaseModel):
    request_id: UUID
    target: str = Field(max_length=16)
    consent: StrictBool
    single_speaker: StrictBool


class LocalVersion(BaseModel):
    version: str = Field(min_length=1,max_length=64)


class ShareLocalization(LocalVersion):
    shared: StrictBool
    reviewed: StrictBool = False


def local_row(q,l,u,author=False,write=False):
    def fetch():
        return q("""select l.*,d.station,d.author,d.audio as source_audio,d.consent as source_consent,d.lang as source_lang
                  from localized_drops l join drops d on d.id=l.drop_id where l.id=:l""",l=l)
    rows=fetch()
    check(rows and (rows[0]["author"]==u or (not author and rows[0]["status"]=="ready" and rows[0]["shared"]==1)))
    if write:
        lock_station(q,rows[0]["station"])
        rows=fetch();check(rows and rows[0]["author"]==u)
    member(q,rows[0]["station"],u)
    return rows[0]


def local_public(q,row,u,full=True):
    mine=row["author"]==u
    now=time.time();state=row["status"]
    if row["poll_after"]<=now and state in ("creating","uploading"):state="unknown"
    elif row["poll_after"]<=now and state=="starting":state="checking"
    if state in ("pending","checking") and row["created"]+dubbing.TTL<=now:state="unavailable"
    if "author_name" in row:name=row["author_name"]
    else:
        names=q("select name from profiles where id=:a",a=row["author"])
        name=names[0]["name"] if names else None
    public={"id":row["id"],"drop":row["drop_id"],"target":row["target"],"source":row["source_lang"],
            "author":name or "Family member","mine":mine,"shared":row["shared"]==1,"status":state,
            "created":row["created"],"source_duration":row["source_duration"],"audio_ready":state=="ready" and bool(row.get("audio"))}
    if mine:public.update(version=row["version"],poll_after=row["poll_after"])
    if full and state=="ready":
        public["captions"]=json.loads(row["captions"])
    return public


def local_existing(q,d,u,key):
    req=q("select * from upload_requests where id=:k",k=key)
    if not req:return None
    check(req[0]==dict(id=key,actor=u,kind="localization",target=d),"Request already used for another action",409)
    row=q("select id from localized_drops where id=:k and drop_id=:d",k=key,d=d)
    check(row,"Localized copy was deleted. Confirm a new request to create another.",409)
    return local_public(q,local_row(q,key,u,True),u)


def local_fence(q,l,u,generation,states,source):
    row=local_row(q,l,u,True,True)
    check(row["operation"]==generation and row["status"] in states and
          (row["source_audio"],row["source_consent"],row["source_lang"])==source,
          "Recording or consent changed; localized output discarded",409)
    return row


@app.get("/drops/{d}/localization")
def read_own_localization(d:str,u=User):
    with transaction(write=False) as q:
        source=note_source(q,d,u)
        rows=q("select id from localized_drops where drop_id=:d",d=d)
        return {"source":source["lang"],"localization":local_public(q,local_row(q,rows[0]["id"],u,True),u) if rows else None}


@app.get("/stations/{s}/localizations")
def station_localizations(s:str,u=User):
    with transaction(write=False) as q:
        member(q,s,u)
        rows=q("""select l.id,l.drop_id,l.target,l.version,l.status,l.shared,l.poll_after,l.created,l.source_duration,
                  l.audio,d.lang as source_lang,d.author,p.name as author_name
                  from localized_drops l join drops d on d.id=l.drop_id left join profiles p on p.id=d.author
                  where d.station=:s and (d.author=:u or (l.shared=1 and l.status='ready')) order by l.created desc limit 100""",s=s,u=u)
        return [local_public(q,row,u,False) for row in rows]


@app.get("/localizations/{l}")
def read_localization(l:str,u=User):
    with transaction(write=False) as q:
        return local_public(q,local_row(q,l,u),u)


@app.post("/drops/{d}/localize")
def create_localization(d:str,data:LocalizeDrop,u=User):
    check(data.consent is True and data.single_speaker is True,
          "Confirm that this recording contains only your own voice and consent to send it to Sarvam Content Studio.",422)
    check(data.target in langs,"Unsupported target language",422)
    key=digest("localization:"+u+str(data.request_id))
    with transaction(write=False) as q:
        source=note_source(q,d,u)
        existing=local_existing(q,d,u,key)
        if existing:return existing
        check(source["lang"]!=data.target,"Choose a different target language",422)
        check(not q("select id from localized_drops where drop_id=:d",d=d),"Delete the existing localized copy before requesting another",409)
    check(dubbing.configured(),"Content Studio is unavailable; your original recording remains unchanged.",409)
    try:pcm=obj(source["audio"])
    except (httpx.HTTPError,OSError,ValueError):raise HTTPException(409,"Original recording unavailable") from None
    try:wav=dubbing.wav_source(pcm)
    except ValueError as error:raise HTTPException(422,str(error)) from None
    duration=len(pcm)/48000;del pcm
    if not memory._slots.acquire(blocking=False):
        raise HTTPException(429,"AI processing is busy. Retry this same request.")
    generation=uid();snapshot=(source["audio"],source["consent"],source["lang"])
    def phase(states,next_state,job=None):
        with transaction() as q:
            local_fence(q,key,u,generation,states,snapshot)
            q("update localized_drops set status=:state,job_id=:job,poll_after=:next where id=:k",
              state=next_state,job=job,next=time.time()+120,k=key)
    def finish(states,result,job=None):
        with transaction() as q:
            local_fence(q,key,u,generation,states,snapshot)
            q("update localized_drops set status=:state,job_id=:job,operation=null,poll_after=:next,version=:v where id=:k",
              state=result,job=job,next=time.time()+4 if result in ("pending","checking") else 0,v=uid(),k=key)
            return local_public(q,local_row(q,key,u,True),u)
    try:
        with transaction() as q:
            check(note_source(q,d,u,True)==source,"Recording permission changed",409)
            existing=local_existing(q,d,u,key)
            if existing:return existing
            check(not q("select id from localized_drops where drop_id=:d",d=d),"Delete the existing localized copy before requesting another",409)
            own=q("""select count(*) as n from localized_drops l join drops d on d.id=l.drop_id
                      where d.author=:u and d.station=:s""",u=u,s=source["station"])[0]["n"]
            check(own<10,"Private localization limit reached; delete an unused copy first.",429)
            check(memory._reserve(u),"AI request limit reached. Retry later.",429)
            q("insert into upload_requests values (:k,:u,'localization',:d)",k=key,u=u,d=d)
            q("""insert into localized_drops(id,drop_id,version,target,status,operation,poll_after,source_duration,created)
                 values (:k,:d,:v,:target,'creating',:g,:next,:duration,:t)""",
              k=key,d=d,v=uid(),target=data.target,g=generation,next=time.time()+120,duration=duration,t=time.time())
        # Before each mutation, the durable stage fence is current. No URLs,
        # provider details, raw audio or result contents are logged.
        created=dubbing.create(source["lang"],data.target)
        if created["status"]!="created":
            return finish(("creating",),created["status"])
        job=created["job_id"]
        phase(("creating",),"uploading",job)
        uploaded=dubbing.upload(job,created["upload_url"],wav)
        del wav
        if uploaded!="uploaded":return finish(("uploading",),uploaded)
        phase(("uploading",),"starting",job)
        started=dubbing.start(job)
        return finish(("starting",),started,job if started in ("pending","checking") else None)
    finally:
        memory._slots.release()


@app.post("/localizations/{l}/poll")
def poll_localization(l:str,u=User):
    generation=uid();now=time.time()
    with transaction(write=False) as q:
        row=local_row(q,l,u,True)
        if row["status"] not in ("creating","uploading","starting","checking","pending") or row["poll_after"]>now:
            return local_public(q,row,u)
    if not memory._slots.acquire(blocking=False):
        with transaction(write=False) as q:return local_public(q,local_row(q,l,u,True),u)
    staged=None
    try:
        with transaction() as q:
            row=local_row(q,l,u,True,True)
            if row["poll_after"]>now:return local_public(q,row,u)
            if row["status"] in ("creating","uploading"):
                q("update localized_drops set status='unknown',job_id=null,operation=null,version=:v where id=:l",v=uid(),l=l)
                return local_public(q,local_row(q,l,u,True),u)
            if row["status"] not in ("starting","checking","pending"):return local_public(q,row,u)
            if row["poll_count"]>=dubbing.MAX_POLLS or row["created"]+dubbing.TTL<=now or not dubbing.valid_job(row["job_id"]):
                q("update localized_drops set status='unavailable',job_id=null,operation=null,version=:v where id=:l",v=uid(),l=l)
                return local_public(q,local_row(q,l,u,True),u)
            snapshot=(row["source_audio"],row["source_consent"],row["source_lang"])
            job,target=row["job_id"],row["target"]
            q("update localized_drops set status='pending',operation=:g,poll_after=:next,poll_count=poll_count+1 where id=:l",
              g=generation,next=now+180,l=l)
        result=dubbing.inspect(job,target)
        state=result["status"];caption_list=[]
        if state=="exports":
            with transaction() as q:local_fence(q,l,u,generation,("pending",),snapshot)
            downloaded=dubbing.retrieve(job,target,result["urls"])
            if downloaded is None:state="unavailable"
            else:
                raw,caption_list=downloaded
                try:mp3=convert(convert(raw),encode=True)
                except HTTPException:state="unavailable";caption_list=[]
                else:
                    with transaction() as q:local_fence(q,l,u,generation,("pending",),snapshot)
                    staged=stage(mp3);state="ready"
        with transaction() as q:
            current=local_fence(q,l,u,generation,("pending",),snapshot)
            check(current["job_id"]==job,"Localization changed",409)
            if state=="pending":
                q("update localized_drops set operation=null,poll_after=:next where id=:l",next=time.time()+5,l=l)
            else:
                q("""update localized_drops set status=:state,job_id=null,operation=null,poll_after=0,version=:v,
                     audio=:audio,captions=:captions where id=:l""",state=state,v=uid(),audio=staged,
                  captions=json.dumps(caption_list,ensure_ascii=False,separators=(",",":")),l=l)
                if staged:promote(q,staged)
            return local_public(q,local_row(q,l,u,True),u)
    except Exception:
        if staged:
            try:
                with transaction() as q:
                    if q("select 1 from object_staging where audio=:k",k=staged):purge(q,staged)
            except Exception:pass
        raise
    finally:
        memory._slots.release()


@app.post("/localizations/{l}/share")
def share_localization(l:str,data:ShareLocalization,u=User):
    check(not data.shared or data.reviewed is True,"Review the localized audio before sharing it.",422)
    with transaction() as q:
        row=local_row(q,l,u,True,True)
        check(row["status"]=="ready" and row["audio"] and row["version"]==data.version,"Localized copy changed or is not ready",409)
        q("update localized_drops set shared=:flag,version=:v where id=:l",flag=int(data.shared),v=uid(),l=l)
        return local_public(q,local_row(q,l,u,True),u)


@app.delete("/localizations/{l}")
def delete_localization(l:str,data:LocalVersion,u=User):
    with transaction() as q:
        row=local_row(q,l,u,True,True)
        check(row["version"]==data.version,"Localized copy changed. Reopen it before deleting.",409)
        purge(q,row["audio"]);q("delete from localized_drops where id=:l",l=l)
    clean()
    return {"deleted":True}


@app.get("/stations/{s}/episodes")
def archive(s: str, u=User):
    with transaction(write=False) as q:
        member(q, s, u)
        return q(
            "select day,id,edition from episodes where station=:s and status='ready' order by day desc,edition desc,id",
            s=s,
        )


@app.get("/episodes/{e}")
def episode(e: str, u=User):
    with transaction(write=False) as q:
        rows = q(
            "select station,status,manifest,revision,day,edition from episodes where id=:e", e=e
        )
        check(rows)
        member(q, rows[0]["station"], u)
        return rows[0]


@app.post("/episodes/{e}/listen")
def listen(e: str, u=User):
    with transaction() as q:
        q(
            "update episodes set listens=listens+1 where id=:e and station in (select station from members where person=:u)",
            u=u,
            e=e,
        )


@app.get("/audio/drop/{d}")
def queued_drop_audio(d:str,u=User):
    def authorized(q):
        rows=q("""select d.audio,d.author,d.station,l.permission_id,l.expires from drops d
             join members a on a.station=d.station and a.person=d.author
             left join queued_listens l on l.drop_id=d.id
             where d.id=:d and d.episode is null""",d=d)
        check(rows and rows[0]["audio"])
        row=rows[0];member(q,row["station"],u)
        if row["author"]==u:return (row["audio"],"author")
        check(row["permission_id"] and row["expires"]>time.time())
        return (row["audio"],row["permission_id"])
    with transaction(write=False) as q:
        grant=authorized(q)
    try:pcm=obj(grant[0])
    except FileNotFoundError:raise HTTPException(404,"Recording unavailable") from None
    # Stored normalized mono signed 16-bit PCM, not an arbitrary upload.
    check(4800<=len(pcm)<=48000*60.1 and len(pcm)%2==0,"Recording unavailable",409)
    # No transcoder, provider, newly stored audio or source-object key exposure.
    wav=io.BytesIO()
    with wave.open(wav,"wb") as f:
        f.setnchannels(1);f.setsampwidth(2);f.setframerate(24000);f.writeframes(pcm)
    with transaction(write=False) as q:
        # Late revocation, cutoff, membership removal, assignment, deletion or
        # revoke/regrant can never release the bytes from an obsolete grant.
        check(authorized(q)==grant)
    return Response(wav.getvalue(),media_type="audio/wav")


@app.get("/audio/{key}")
def media(key: str, u=User):
    def authorized(q):
        rows = q(
            "select audio,station from episodes where id=:k and status='ready' union all select r.audio,d.station from replies r join drops d on r.source=d.id where r.id=:k and (r.sender=:u or r.recipient=:u) union all select l.audio,d.station from localized_drops l join drops d on d.id=l.drop_id where l.id=:k and l.status='ready' and (d.author=:u or l.shared=1) union all select v.audio,v.station from private_voice_messages v join members sm on sm.station=v.station and sm.person=v.sender join members rm on rm.station=v.station and rm.person=v.recipient where v.id=:k and (v.sender=:u or v.recipient=:u)",
            k=key,u=u,
        )
        check(rows and rows[0]["audio"])
        member(q, rows[0]["station"], u)
        return rows[0]["audio"]
    with transaction(write=False) as q:
        k = authorized(q)
    try:
        data = obj(k)
    except FileNotFoundError:
        raise HTTPException(404, "Recording unavailable") from None
    # Revocation during a slow storage fetch must not release the bytes.
    with transaction(write=False) as q:
        check(authorized(q) == k)
    return Response(data, media_type="audio/mpeg")


# Cowork editorial review is an explicit owner handoff; never read recordings.
class EditorialDraft(BaseModel):
    model_config = {"extra":"forbid"}
    source: str = Field(max_length=1200)
    proposal: str = Field(max_length=1200)
    source_language: str = Field(max_length=16)
    target_language: str = Field(max_length=16)
    consent: StrictBool
    redacted: StrictBool


class EditorialImport(BaseModel):
    model_config = {"extra":"forbid"}
    draft: EditorialDraft
    report: str = Field(max_length=12000)


class EditorialFixture(BaseModel):
    model_config = {"extra":"forbid"}
    request_id: UUID
    consent: StrictBool


def checked_packet(draft):
    try:return editorial.packet(**draft.model_dump())
    except ValueError as e:raise HTTPException(422,str(e)) from None


@app.get("/stations/{s}/editorial")
def editorial_options(s:str,u=User):
    with transaction(write=False) as q:member(q,s,u,True)
    return {"sample":editorial.SAMPLE,"cowork_configured":bool(editorial.profile()),"offline":editorial.FIXTURE_MODE}


@app.post("/stations/{s}/editorial/packet")
def editorial_packet(s:str,data:EditorialDraft,u=User):
    with transaction(write=False) as q:member(q,s,u,True)
    p=checked_packet(data)
    return {"packet_id":p["packet_id"],"prompt":p["prompt"]}


@app.post("/stations/{s}/editorial/review")
def editorial_import(s:str,data:EditorialImport,u=User):
    with transaction(write=False) as q:member(q,s,u,True)
    p=checked_packet(data.draft)
    try:return editorial.review(p,data.report)
    except ValueError as e:raise HTTPException(422,str(e)) from None


@app.post("/stations/{s}/editorial/fixture")
def editorial_fixture(s:str,data:EditorialFixture,u=User):
    check(data.consent is True,"Explicit permission for a separate fictional Cowork turn is required",422)
    with transaction(write=False) as q:member(q,s,u,True)
    cfg=editorial.profile()
    check(cfg,"Cowork CLI is not configured. The manual handoff is available.",409)
    check(editorial.slot.acquire(blocking=False),"Cowork is busy. Try later.",429)
    try:
        k=digest("cowork:"+u+str(data.request_id))
        kind="cowork_"+datetime.now(timezone.utc).date().isoformat()
        with transaction() as q:
            if hosted:q("select pg_advisory_xact_lock(8142302)")
            lock_station(q,s);member(q,s,u,True)
            check(not q("select id from upload_requests where id=:k",k=k),"This request was already used. Do not repeat an uncertain turn.",409)
            counts=q("select count(*) as total,sum(case when actor=:u then 1 else 0 end) as own from upload_requests where kind=:kind",u=u,kind=kind)[0]
            check(counts["total"]<editorial.GLOBAL_DAILY and (counts["own"] or 0)<editorial.ACTOR_DAILY,"Daily Cowork request limit reached",429)
            q("insert into upload_requests values (:k,:u,:kind,:s)",k=k,u=u,kind=kind,s=s)
        result=editorial.run_fixture(cfg)
        with transaction(write=False) as q:member(q,s,u,True)
        return result
    finally:editorial.slot.release()


# Voice Agents is an opt-in live coaching session, not a recorded drop.
# Durable daily grant limits share the immutable request ledger; no schema bump.
class CoachRequest(BaseModel):
    request_id: UUID
    station: str = Field(max_length=64)
    language: str = Field(max_length=16)
    consent: StrictBool


def coach_authorized(p):
    try:
        with transaction(write=False) as q:member(q,p.station,p.actor)
        return True
    except (HTTPException,SQLAlchemyError):
        return False


@app.post("/voice-coach/session")
def begin_coach(data:CoachRequest,u=User):
    check(data.consent is True,"Explicit permission to stream to Sarvam Voice Agents is required",422)
    cfg=voice_coach.profile()
    check(cfg,"Story coach is not configured. You can record normally.",409)
    check(data.language in cfg.languages,"Choose an available coaching language",422)
    with transaction(write=False) as q:member(q,data.station,u)
    permit=voice_coach.gate.issue(u,data.station,data.language)
    check(permit,"Story coach is busy. Please try later.",429)
    key=digest("voice-coach:"+u+str(data.request_id))
    kind="voice_coach_"+datetime.now(timezone.utc).date().isoformat()
    try:
        with transaction() as q:
            if hosted:q("select pg_advisory_xact_lock(8142301)")
            lock_station(q,data.station);member(q,data.station,u)
            check(not q("select id from upload_requests where id=:k",k=key),"This session request was already used. Start a new session explicitly.",409)
            counts=q("select count(*) as total,sum(case when actor=:u then 1 else 0 end) as own from upload_requests where kind=:kind",u=u,kind=kind)[0]
            check(counts["total"]<voice_coach.GLOBAL_DAILY and (counts["own"] or 0)<voice_coach.ACTOR_DAILY,"Daily story coach limit reached. Record normally.",429)
            q("insert into upload_requests values (:k,:u,:kind,:s)",k=key,u=u,kind=kind,s=data.station)
        return {"grant":voice_coach.gate.token(permit,"issued"),"seconds":voice_coach.SECONDS}
    except BaseException:
        voice_coach.gate.release(permit);raise


@app.get("/voice-coach/sdk/orgs/freq/workspaces/freq/apps/freq/url")
def coach_sdk_url(request: Request):
    # The SDK's local URL exchange carries an opaque FREQ grant, never an API key.
    check(voice_coach.profile() and request.query_params.get("interaction_type")=="call" and request.query_params.get("version")=="1")
    permit=voice_coach.gate.exchange(request.headers.get("x-freq-coach"))
    check(permit)
    if not coach_authorized(permit):
        voice_coach.gate.release(permit);raise HTTPException(403,"Access denied")
    origin=hosted.origin if hosted else "http://"+request.headers["host"]
    scheme="wss://" if hosted else "ws://"
    return {"url":scheme+origin.split("://",1)[1]+"/voice-coach/socket","reference_id":voice_coach.gate.token(permit,"socket")}


@app.websocket("/voice-coach/socket")
async def coach_socket(ws:WebSocket):
    if not voice_coach.allowed_origin(ws.headers.get("host","").lower(),ws.headers.get("origin"),ws.client.host if ws.client else "",hosted):
        await ws.close(code=1008);return
    cfg=voice_coach.profile()
    if not cfg:
        await ws.close(code=1008);return
    protocol=ws.headers.get("sec-websocket-protocol","")
    if not protocol.startswith("freq-coach."):
        await ws.close(code=1008);return
    permit=voice_coach.gate.claim(protocol.removeprefix("freq-coach."))
    if not permit or permit.lang not in cfg.languages:
        if permit:voice_coach.gate.release(permit)
        await ws.close(code=1008);return
    await voice_coach.relay(ws,permit,cfg,coach_authorized,protocol)


@app.get("/config")
def config():
    live=False
    if hosted:
        try:
            with transaction(write=False) as q:live=realtime_ready(q)
        except (SQLAlchemyError,KeyError,TypeError,IndexError,ValueError):
            live=False
    coach=voice_coach.profile()
    return {"mode":"hosted" if hosted else "demo","url":url,"key":public_key,"ai_configured":bool(os.getenv("SARVAM_API_KEY")),"realtime_configured":live,"voice_coach_languages":list(coach.languages) if coach else [],"voice_coach_fixture":voice_coach.FIXTURE_MODE}


# Marketing is deliberately independent of the authenticated radio runtime.
# Enumerate only the finished public files: never expose repository docs,
# arbitrary future files, credentials or a directory listing.
LANDING_PUBLIC_FILES = (
    "index.html",
    "style.css",
    "main.js",
    "assets/app-icon.svg",
    "assets/archive-phone.png",
    "assets/captions-phone.png",
    "assets/detail-archive.png",
    "assets/detail-caption.png",
    "assets/detail-private.png",
    "assets/detail-radio.png",
    "assets/detail-record.png",
    "assets/detail-schedule.png",
    "assets/inter-500.woff2",
    "assets/inter-700.woff2",
    "assets/inter-license.txt",
    "assets/private-phone.png",
    "assets/radio-phone.png",
    "assets/record-phone.png",
    "assets/wordmark.svg",
)
landing = PROJECT_ROOT / "landing"
dist = Path(os.getenv("DIST_DIR", str(PROJECT_ROOT / "dist")))
if (landing / "index.html").is_file():
    from fastapi.responses import RedirectResponse
    from fastapi.staticfiles import StaticFiles

    class LandingFiles(StaticFiles):
        public = frozenset(LANDING_PUBLIC_FILES) | {"."}

        async def get_response(self, path, scope):
            if path not in self.public:
                raise HTTPException(404, "Not found")
            return await super().get_response(path, scope)

    @app.api_route("/landing", methods=["GET", "HEAD"], include_in_schema=False)
    def landing_redirect():
        # The trailing slash keeps the self-contained relative asset URLs
        # rooted at /landing/, without touching app routing at /.
        return RedirectResponse("/landing/", status_code=307)

    app.mount("/landing", LandingFiles(directory=landing, html=True), name="landing")

if (dist / "index.html").is_file():
    from fastapi.staticfiles import StaticFiles

    app.mount("/fonts", StaticFiles(directory=PROJECT_ROOT / "radio/assets"), name="fonts")
    app.mount("/", StaticFiles(directory=dist, html=True), name="radio")
