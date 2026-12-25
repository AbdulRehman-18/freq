import hashlib
import json
import os
import secrets
import subprocess
import time
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Annotated
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from fastapi import Depends, FastAPI, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import create_engine, text

root = Path(os.getenv("DATA_DIR", ".data"))
root.mkdir(exist_ok=True)
url = os.getenv("SUPABASE_URL", "")
service = os.getenv("SUPABASE_SERVICE_KEY", "")
if os.getenv("HOSTED") == "1" and not url:
    raise RuntimeError("Hosted mode requires Supabase")
if url and (
    not os.getenv("SUPABASE_ANON_KEY") or not service or not os.getenv("DATABASE_URL")
):
    raise RuntimeError("Missing hosted configuration")
if not url and os.getenv("DATABASE_URL"):
    raise RuntimeError("Missing authentication configuration")
db = create_engine(os.getenv("DATABASE_URL", f"sqlite:///{root}/freq.db"))
app = FastAPI(docs_url=None, redoc_url=None)
langs = ["en-IN", "hi-IN", "kn-IN"]


def uid():
    return uuid4().hex


def digest(s):
    return hashlib.sha256(s.encode()).hexdigest()


def check(ok, msg="Access denied", code=403):
    if not ok:
        raise HTTPException(code, msg)


@contextmanager
def transaction():
    with db.begin() as c:
        if db.dialect.name == "sqlite":
            c.exec_driver_sql("BEGIN IMMEDIATE")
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
    "episodes": "id text primary key, station text, day text, status text, audio text, manifest text, attempts integer, lease double precision, revision integer, calls integer, listens integer, sent integer, unique(station,day)",
    "replies": "id text primary key, sender text, recipient text, source text, pos double precision, audio text, created double precision",
    "garbage": "audio text primary key",
}


def init():
    with transaction() as q:
        if url:
            q("select pg_advisory_xact_lock(8142298)")
            q("create schema if not exists freq")
        for table, fields in schema.items():
            q(f"create table if not exists {table} ({fields})")
            if url:
                q(f"alter table {table} enable row level security")


init()


@app.middleware("http")
async def privacy(req, call_next):
    if not url and req.headers.get("host", "").split(":")[0] not in (
        "localhost",
        "127.0.0.1",
        "testserver",
    ):
        return Response(status_code=403)
    if req.method != "GET" and req.headers.get("x-freq") != "1":
        return Response(status_code=403)
    res = await call_next(req)
    res.headers["Referrer-Policy"] = "no-referrer"
    res.headers["X-Frame-Options"] = "DENY"
    res.headers["Cache-Control"] = "private, no-store"
    return res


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
    if url:
        r = httpx.request(
            method,
            url + "/storage/v1/object/freq/" + k,
            content=data,
            headers={
                "apikey": service,
                "Authorization": "Bearer " + service,
                "Content-Type": "application/octet-stream",
            },
            timeout=40,
        )
        if method != "DELETE" or r.status_code != 404:
            r.raise_for_status()
        return r.content
    p = root / k
    if method == "GET":
        return p.read_bytes()
    if method == "POST":
        p.write_bytes(data)
    else:
        p.unlink(missing_ok=True)


def save(data):
    k = uid()
    obj(k, "POST", data)
    return k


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
    try:
        r = subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-protocol_whitelist",
                "pipe",
                *fmt,
                "-i",
                "pipe:0",
                "-vn",
                *out,
                "pipe:1",
            ],
            input=data,
            capture_output=True,
            timeout=40,
            check=True,
        )
        check(
            encode or 4800 <= len(r.stdout) <= 48000 * 60.1,
            "Use a recording between 0.1 and 60 seconds.",
            422,
        )
        return r.stdout
    except subprocess.SubprocessError:
        raise HTTPException(422, "Cannot decode audio")


def station(q, u, name, freq, zone, alarm, lang):
    s = uid()
    q(
        "insert into stations values (:s,:u,:n,:f,:z,:a,:l)",
        s=s,
        u=u,
        n=name,
        f=freq,
        z=zone,
        a=alarm,
        l=lang,
    )
    q("insert into members values (:s,:u)", s=s, u=u)
    return s


def seed(q, u):
    s = station(q, u, "Family Chaos FM", "98.3", "Asia/Kolkata", "20:00", langs[0])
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
        raw = Path("samples/" + name.lower() + ".mp3").read_bytes()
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
        "insert into episodes values (:e,:s,:day,'ready',:k,:m,0,0,1,0,0,0)",
        e=e,
        s=s,
        day=str(datetime.now(ZoneInfo("Asia/Kolkata")).date() - timedelta(days=1)),
        k=save(convert(audio, True)),
        m=json.dumps(parts),
    )


def user(request: Request):
    token = request.headers.get("authorization", "").removeprefix("Bearer ")
    check(token, code=401)
    if url:
        r = httpx.get(
            url + "/auth/v1/user",
            headers={"apikey": service, "Authorization": "Bearer " + token},
        )
        check(r.is_success, code=401)
        u = r.json()["id"]
    else:
        check(len(token) >= 32)
        u = digest(token)
    with transaction() as q:
        if (
            q(
                "insert into profiles values (:u,:n) on conflict do nothing returning id",
                u=u,
                n="Alex" if not url else "Listener",
            )
            and not url
        ):
            seed(q, u)
    return u


User = Depends(user)


@app.get("/state")
def state(u=User):
    with transaction() as q:
        stations = q(
            "select s.* from stations s join members m on m.station=s.id where m.person=:u order by freq",
            u=u,
        )
        for s in stations:
            sid = s["id"]
            s["members"] = q(
                "select id,name from members join profiles on id=person where station=:s",
                s=sid,
            )
            s["drops"] = q(
                "select id,episode,created from drops where station=:s and author=:u order by created desc",
                s=sid,
                u=u,
            )
            s["pending"] = q(
                "select count(*) as n from drops where station=:s and episode is null",
                s=sid,
            )[0]["n"]
            s["episodes"] = q(
                "select id,day,status,manifest,revision from episodes where station=:s order by day desc",
                s=sid,
            )
            for e in s["episodes"]:
                e["parts"] = json.loads(e.pop("manifest"))
            if s["owner"] == u:
                s["links"] = q(
                    "select token,remaining from invites where station=:s and remaining>0 and expires>:t",
                    s=sid,
                    t=int(time.time()),
                )
        return {
            "id": u,
            "name": q("select name from profiles where id=:u", u=u)[0]["name"],
            "stations": stations,
            "replies": replies(u, q),
        }


def replies(u, q):
    return q(
        """select r.id,r.sender,r.recipient,r.pos,r.source,d.episode,d.station,p.name as from_name,b.name as to_name,e.day
    from replies r join profiles p on p.id=r.sender join profiles b on b.id=r.recipient join drops d on d.id=r.source join episodes e on e.id=d.episode join members m on m.station=d.station and m.person=:u where r.sender=:u or r.recipient=:u order by r.created desc""",
        u=u,
    )


@app.get("/replies")
def inbox(u=User):
    with transaction() as q:
        return replies(u, q)


@app.post("/profile")
def profile(name: str = Form(min_length=1, max_length=32), u=User):
    with transaction() as q:
        q("update profiles set name=:n where id=:u", n=name, u=u)


class Settings(BaseModel):
    name: str = Field(min_length=1, max_length=36)
    freq: float = Field(ge=88, le=108)
    zone: str
    alarm: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    lang: str


@app.post("/stations")
@app.post("/stations/{sid}/settings")
def settings(data: Settings, sid: str = "", u=User):
    try:
        ZoneInfo(data.zone)
    except (ZoneInfoNotFoundError, ValueError):
        raise HTTPException(422, "Unknown time zone")
    check(data.lang in langs, "Invalid language", 422)
    f = f"{data.freq:.1f}"
    with transaction() as q:
        if not sid:
            return station(q, u, data.name, f, data.zone, data.alarm, data.lang)
        member(q, sid, u, True)
        q(
            "update stations set name=:n,freq=:f,zone=:z,alarm=:a,lang=:l where id=:s",
            n=data.name,
            f=f,
            z=data.zone,
            a=data.alarm,
            l=data.lang,
            s=sid,
        )
        return sid


@app.post("/stations/{s}/invites")
def invite(s: str, u=User):
    with transaction() as q:
        member(q, s, u, True)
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
        q("delete from invites where station=:s and token=:k", s=s, k=k)


@app.post("/invites/redeem")
def redeem(token: str = Form(), u=User):
    with transaction() as q:
        row = q(
            "update invites set remaining=remaining-1 where token=:k and remaining>0 and expires>:t returning station",
            k=digest(token),
            t=int(time.time()),
        )
        check(row, "Invitation expired or revoked")
        s = row[0]["station"]
        if not q(
            "insert into members values (:s,:u) on conflict do nothing returning person",
            s=s,
            u=u,
        ):
            q(
                "update invites set remaining=remaining+1 where token=:k",
                k=digest(token),
            )
        return s


def purge(q, *keys):
    for key in keys:
        if key:
            q("insert into garbage values (:k) on conflict do nothing", k=key)


def remove(q, d):
    for r in q("delete from replies where source=:d returning audio", d=d["id"]):
        purge(q, r["audio"])
    purge(q, d["original"], d["audio"])
    q("delete from drops where id=:d", d=d["id"])
    if e := d["episode"]:
        for row in q("select audio from episodes where id=:e", e=e):
            purge(q, row["audio"])
        if q("select id from drops where episode=:e", e=e):
            q(
                "update episodes set status='queued',attempts=0,lease=0,revision=revision+1,audio=null,manifest='[]' where id=:e",
                e=e,
            )
        else:
            q("delete from episodes where id=:e", e=e)


def clean():
    with transaction() as q:
        for row in q("select audio from garbage limit 50"):
            try:
                obj(row["audio"], "DELETE")
            except httpx.HTTPError:
                continue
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


@app.delete("/stations/{s}/members/{p}")
def kick(s: str, p: str, u=User):
    with transaction() as q:
        member(q, s, u, True)
        lock_station(q, s)
        check(p != u)
        q("delete from members where station=:s and person=:p", s=s, p=p)
        for d in q("select * from drops where station=:s and author=:p", s=s, p=p):
            remove(q, d)
    clean()


@app.post("/stations/{s}/drops")
@app.post("/segments/{d}/replies")
def upload(
    audio: UploadFile,
    request_id: Annotated[UUID, Form()],
    consent: bool = Form(False),
    lang: str = Form("en-IN"),
    offset: float = Form(0, ge=0),
    s: str = "",
    d: str = "",
    u=User,
):
    key = digest(u + str(request_id))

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
        check(lang in langs)

    with transaction() as q:
        validate(q)
        if q(
            "select id from drops where id=:k union select id from replies where id=:k",
            k=key,
        ):
            return key
    data = audio.file.read(8_000_001)
    check(len(data) <= 8_000_000, "Audio too large", 413)
    pcm = convert(data)
    with transaction() as q:
        if d:
            for match in q("select station from drops where id=:d", d=d):
                lock_station(q, match["station"])
        else:
            lock_station(q, s)
        row = validate(q)
        if row:
            k = save(convert(pcm, True))
            if q(
                "insert into replies values (:k,:u,:a,:d,:o,:f,:t) on conflict do nothing returning id",
                k=key,
                u=u,
                a=row["author"],
                d=d,
                o=offset,
                f=k,
                t=time.time(),
            ):
                q("update episodes set sent=sent+1 where id=:e", e=row["episode"])
            else:
                purge(q, k)
        else:
            raw, f = save(data), save(pcm)
            if not q(
                "insert into drops values (:k,:s,:u,:r,:f,:c,:l,'{}',null,:t) on conflict do nothing returning id",
                k=key,
                s=s,
                u=u,
                r=raw,
                f=f,
                c=int(consent),
                l=lang,
                t=time.time(),
            ):
                purge(q, raw, f)
    return key


def queue(q, s, manual=False):
    now = datetime.now(ZoneInfo(s["zone"]))
    if not manual and now.strftime("%H:%M") < s["alarm"]:
        return
    sid = s["id"]
    lock_station(q, sid)
    day = str(now.date())
    rows = q(
        "select id,status from episodes where station=:s and day=:day", s=sid, day=day
    )
    if rows:
        if manual and rows[0]["status"] == "failed":
            q(
                "update episodes set attempts=0,status='queued',lease=0 where id=:e",
                e=rows[0]["id"],
            )
        return rows[0]["id"]
    if not q("select id from drops where station=:s and episode is null", s=sid):
        return
    e = uid()
    if q(
        "insert into episodes values (:e,:s,:day,'queued',null,'[]',0,0,1,0,0,0) on conflict do nothing returning id",
        e=e,
        s=sid,
        day=day,
    ):
        q(
            "update drops set episode=:e where station=:s and episode is null",
            s=sid,
            e=e,
        )
        return e
    return q("select id from episodes where station=:s and day=:day", s=sid, day=day)[
        0
    ]["id"]


@app.post("/stations/{s}/episodes")
def broadcast(s: str, u=User):
    with transaction() as q:
        return queue(q, member(q, s, u, True), True)


@app.get("/stations/{s}/episodes")
def archive(s: str, u=User):
    with transaction() as q:
        member(q, s, u)
        return q(
            "select day,id from episodes where station=:s and status='ready' order by day desc",
            s=s,
        )


@app.get("/episodes/{e}")
def episode(e: str, u=User):
    with transaction() as q:
        rows = q(
            "select station,status,manifest,revision from episodes where id=:e", e=e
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


@app.get("/audio/{key}")
def media(key: str, u=User):
    with transaction() as q:
        rows = q(
            "select audio,station from episodes where id=:k and status='ready' union all select r.audio,d.station from replies r join drops d on r.source=d.id where r.id=:k and (r.sender=:u or r.recipient=:u)",
            k=key,
            u=u,
        )
        check(rows)
        member(q, rows[0]["station"], u)
        data = obj(rows[0]["audio"])
    return Response(data, media_type="audio/mpeg")


@app.get("/config")
def config():
    return {"url": url, "key": os.getenv("SUPABASE_ANON_KEY", "")}


if Path("dist/index.html").exists():
    from fastapi.staticfiles import StaticFiles

    app.mount("/fonts", StaticFiles(directory="radio/assets"), name="fonts")
    app.mount("/", StaticFiles(directory="dist", html=True), name="radio")
