"""Small, shared request and configuration safeguards for the FREQ API.

No remote operations occur here. Auth remains verified by Supabase on each
hosted request; these guards constrain the incoming boundary before parsing
multipart content, and keep secret keys on the server.
"""

import hashlib
import hmac
import ipaddress
import re
import threading
from dataclasses import dataclass
from urllib.parse import urlsplit

from sqlalchemy.engine import make_url
from starlette.datastructures import Headers
from starlette.responses import JSONResponse

MAX_AUDIO_BYTES = 8_000_000
MAX_AUDIO_BODY = MAX_AUDIO_BYTES + 256_000
MAX_DOCUMENT_BODY = 4_000_000 + 128_000
MAX_CONTROL_BODY = 128_000
MAX_STORAGE_BYTES = 24_000_000
STORAGE_MIME_TYPES = frozenset((
    "application/octet-stream", "audio/mpeg", "audio/wav", "audio/x-wav",
    "audio/webm", "audio/mp4", "audio/aac", "audio/ogg", "audio/aiff",
))


def valid_private_bucket(metadata):
    """Reject accidental privacy, object retention or upload policy changes."""
    if not isinstance(metadata, dict) or metadata.get("id") != "freq" or metadata.get("name") != "freq":
        return False
    if metadata.get("public") is not False or metadata.get("type", "STANDARD") != "STANDARD":
        return False
    if metadata.get("file_size_limit") != MAX_STORAGE_BYTES:
        return False
    allowed = metadata.get("allowed_mime_types")
    if not isinstance(allowed, list) or not all(isinstance(v,str) for v in allowed):
        return False
    if set(allowed) != STORAGE_MIME_TYPES:
        return False
    status = metadata.get("versioning_status")
    if status is not None and status != "DISABLED":
        return False
    return metadata.get("versioning_enabled") in (None, False)

def verify_existing_freq_schema(q, expected_tables, schema_version):
    """A hosted restart validates an existing dedicated namespace, without DDL.

    An unexpected table, migration ledger, RLS setting or direct-client grant
    is an operator error. Never silently alter such a namespace on startup.
    """
    tables = q("""select c.relname as name,c.relrowsecurity as rls
        from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
        where n.nspname='freq' and c.relkind in ('r','p')""")
    if {row["name"] for row in tables} != set(expected_tables) or not all(row["rls"] for row in tables):
        raise RuntimeError("Existing FREQ schema/table manifest or RLS differs; review before deployment")
    ledger = q("select version from freq.schema_migrations order by version")
    if [row["version"] for row in ledger] != list(range(1, schema_version + 1)):
        raise RuntimeError("Existing FREQ migration version differs; explicit migration review required")
    for role in ("anon","authenticated"):
        # Supabase's API roles inherit PUBLIC privileges as well.
        permitted = q("select has_schema_privilege(cast(:role as name),'freq','USAGE,CREATE') as permitted", role=role)[0]["permitted"]
        exposed = q("""select count(*) as exposed from pg_catalog.pg_class c
            join pg_catalog.pg_namespace n on n.oid=c.relnamespace
            where n.nspname='freq' and c.relkind in ('r','p')
            and has_table_privilege(cast(:role as name),c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')""",role=role)[0]["exposed"]
        if permitted or exposed:
            raise RuntimeError("Existing FREQ namespace grants direct API role access; review before deployment")
    if "story_memory" in expected_tables:
        grants=q("select has_table_privilege('service_role','freq.story_memory','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as exposed")
        policies=q("select policyname from pg_catalog.pg_policies where schemaname='freq' and tablename='story_memory'")
        columns=q("select column_name from information_schema.columns where table_schema='freq' and table_name='story_memory'")
        constraints=q("select contype,confdeltype from pg_catalog.pg_constraint where conrelid='freq.story_memory'::regclass and (contype='p' or (contype='f' and confrelid='freq.drops'::regclass))")
        if (grants[0]["exposed"] or policies or {r["column_name"] for r in columns}!={"drop_id","permission_id","category","embedding_key","embedding","prism_key","suggestion"}
                or not any(r["contype"]=="p" for r in constraints) or not any(r["contype"]=="f" and r["confdeltype"]=="c" for r in constraints)):
            raise RuntimeError("Unexpected story memory schema or direct access; review before deployment")

    if "private_notes" in expected_tables:
        grants=q("select has_table_privilege('service_role','freq.private_notes','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as exposed")
        policies=q("select policyname from pg_catalog.pg_policies where schemaname='freq' and tablename='private_notes'")
        columns=q("select column_name from information_schema.columns where table_schema='freq' and table_name='private_notes'")
        constraints=q("select contype,confdeltype from pg_catalog.pg_constraint where conrelid='freq.private_notes'::regclass and (contype='p' or (contype='f' and confrelid='freq.drops'::regclass))")
        if (grants[0]["exposed"] or policies or {r["column_name"] for r in columns}!={"drop_id","version","note_text","generation","generation_until"}
                or not any(r["contype"]=="p" for r in constraints) or not any(r["contype"]=="f" and r["confdeltype"]=="c" for r in constraints)):
            raise RuntimeError("Unexpected private note schema or direct access; review before deployment")


    if "family_letters" in expected_tables:
        grants=q("select has_table_privilege('service_role','freq.family_letters','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as exposed")
        policies=q("select policyname from pg_catalog.pg_policies where schemaname='freq' and tablename='family_letters'")
        columns=q("select column_name from information_schema.columns where table_schema='freq' and table_name='family_letters'")
        constraints=q("select contype,confdeltype from pg_catalog.pg_constraint where conrelid='freq.family_letters'::regclass and (contype='p' or (contype='f' and confrelid='freq.stations'::regclass))")
        if (grants[0]["exposed"] or policies or {r["column_name"] for r in columns}!={"id","station","author","version","title","body","shared","scan_status","job_id","operation","poll_after","poll_count","created"}
                or not any(r["contype"]=="p" for r in constraints) or not any(r["contype"]=="f" and r["confdeltype"]=="c" for r in constraints)):
            raise RuntimeError("Unexpected family letter schema or direct access; review before deployment")


    if "localized_drops" in expected_tables:
        grants=q("select has_table_privilege('service_role','freq.localized_drops','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as exposed")
        policies=q("select policyname from pg_catalog.pg_policies where schemaname='freq' and tablename='localized_drops'")
        columns=q("select column_name from information_schema.columns where table_schema='freq' and table_name='localized_drops'")
        constraints=q("select contype,confdeltype from pg_catalog.pg_constraint where conrelid='freq.localized_drops'::regclass and (contype in ('p','u') or (contype='f' and confrelid='freq.drops'::regclass))")
        if (grants[0]["exposed"] or policies or {r["column_name"] for r in columns}!={"id","drop_id","version","target","status","job_id","operation","poll_after","poll_count","audio","captions","shared","source_duration","created"}
                or not any(r["contype"]=="p" for r in constraints) or not any(r["contype"]=="u" for r in constraints) or not any(r["contype"]=="f" and r["confdeltype"]=="c" for r in constraints)):
            raise RuntimeError("Unexpected localization schema or direct access; review before deployment")


    if "queued_listens" in expected_tables:
        grants=q("select has_table_privilege('service_role','freq.queued_listens','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as exposed")
        policies=q("select policyname from pg_catalog.pg_policies where schemaname='freq' and tablename='queued_listens'")
        columns=q("select column_name from information_schema.columns where table_schema='freq' and table_name='queued_listens'")
        constraints=q("select contype,confdeltype,conname from pg_catalog.pg_constraint where conrelid='freq.queued_listens'::regclass and (contype in ('p','c') or (contype='f' and confrelid='freq.drops'::regclass))")
        if (grants[0]["exposed"] or policies or {r["column_name"] for r in columns}!={"drop_id","permission_id","granted","expires"}
                or not any(r["contype"]=="p" for r in constraints) or not any(r["contype"]=="f" and r["confdeltype"]=="c" for r in constraints)
                or not any(r["contype"]=="c" and r["conname"]=="queued_listens_expiry_check" for r in constraints)):
            raise RuntimeError("Unexpected queued-listen permission schema or direct access; review before deployment")


    if schema_version>=8:
        columns=q("select column_name from information_schema.columns where table_schema='freq' and table_name='episodes'")
        # Exact unique-key column order; the historical (station,day) unique
        # constraint would otherwise silently prevent supplemental editions.
        unique=q("""select array_agg(a.attname::text order by k.ord) as names
          from pg_catalog.pg_constraint c cross join lateral unnest(c.conkey) with ordinality k(attnum,ord)
          join pg_catalog.pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.attnum
          where c.conrelid='freq.episodes'::regclass and c.contype='u' group by c.oid""")
        checks=q("select conname from pg_catalog.pg_constraint where conrelid='freq.episodes'::regclass and contype='c'")
        if ({r["column_name"] for r in columns}!={"id","station","day","status","audio","manifest","attempts","lease","revision","calls","listens","sent","edition"}
                or {tuple(r["names"]) for r in unique}!={("station","day","edition")} or not any(r["conname"]=="episodes_edition_check" for r in checks)):
            raise RuntimeError("Unexpected episode edition schema; review before deployment")
        private_v8={"broadcast_requests":({"id","actor","station","episode","day","outcome","created"},{"broadcast_requests_outcome_check"}),
                    "private_voice_messages":({"id","station","sender","recipient","audio","created","duration"},{"private_voice_recipient_check","private_voice_duration_check"})}
        for name,(fields,required_checks) in private_v8.items():
            # All interpolated table identifiers come from this immutable list.
            if name not in expected_tables:raise RuntimeError("Missing v8 private schema")
            grants=q("select has_table_privilege('service_role','freq."+name+"','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as exposed")
            policies=q("select policyname from pg_catalog.pg_policies where schemaname='freq' and tablename=:name",name=name)
            cols=q("select column_name from information_schema.columns where table_schema='freq' and table_name=:name",name=name)
            constraints=q("select contype,confdeltype,conname from pg_catalog.pg_constraint where conrelid='freq."+name+"'::regclass and (contype in ('p','c') or (contype='f' and confrelid='freq.stations'::regclass))")
            if (grants[0]["exposed"] or policies or {r["column_name"] for r in cols}!=fields
                    or not any(r["contype"]=="p" for r in constraints) or not any(r["contype"]=="f" and r["confdeltype"]=="c" for r in constraints)
                    or not required_checks<={r["conname"] for r in constraints if r["contype"]=="c"}):
                raise RuntimeError("Unexpected v8 private message/request schema; review before deployment")


def realtime_ready(q):
    """Read-only capability probe; unavailable/extra policies fail closed.

    The optional SQL script owns these three scoped policies and eight triggers (nine on v7, ten on v8).
    No FREQ table joins the public realtime publication and no direct grant is
    required. REST remains the data authority if a signal is missed.
    """
    flags=q("""select exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname='realtime' and c.relname='messages' and c.relrowsecurity) as rls,
      to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null as sender,
      to_regprocedure('realtime.topic()') is not null as topic,
      to_regprocedure('freq.realtime_refresh_change()') is not null as handler""")[0]
    if not all(flags.values()): return False
    policies=q("""select policyname,cmd,roles,permissive,qual,with_check from pg_catalog.pg_policies
      where schemaname='realtime' and tablename='messages' and roles && ARRAY['anon','authenticated','public']::name[]""")
    expected={"freq_refresh_read":("SELECT",{"authenticated"},"PERMISSIVE"),"freq_refresh_guard":("SELECT",{"public"},"RESTRICTIVE"),"freq_refresh_no_client_send":("INSERT",{"public"},"RESTRICTIVE")}
    if len(policies)!=len(expected):return False
    for row in policies:
        if expected.get(row["policyname"])!=(row["cmd"],set(row["roles"]),row["permissive"]):return False
        clause=row["with_check"] if row["cmd"]=="INSERT" else row["qual"]
        if not clause or "freq:user:" not in clause or "realtime.topic()" not in clause:return False
        if row["cmd"]=="SELECT" and ("auth.uid()" not in clause or "broadcast" not in clause):return False
    triggers=q("""select t.tgname as name,t.tgenabled as enabled,c.relname as table_name
      from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid=t.tgrelid
      join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname='freq' and t.tgname like 'freq_refresh_%' and not t.tgisinternal
      and t.tgfoid=to_regprocedure('freq.realtime_refresh_change()')""")
    names={"freq_refresh_members":"members","freq_refresh_stations":"stations","freq_refresh_drops":"drops","freq_refresh_episodes":"episodes","freq_refresh_replies":"replies","freq_refresh_invites":"invites","freq_refresh_profiles":"profiles","freq_refresh_memory":"story_memory"}
    if q("select to_regclass('freq.queued_listens') is not null as present")[0]["present"]:names["freq_refresh_queued_listens"]="queued_listens"
    if q("select to_regclass('freq.private_voice_messages') is not null as present")[0]["present"]:names["freq_refresh_private_voices"]="private_voice_messages"
    return len(triggers)==len(names) and all(names.get(r["name"])==r["table_name"] and r["enabled"] in ("O","A") for r in triggers)


MAX_UPLOADS = 3


def low_resource_profile(env):
    return env.get("FREQ_RENDER_PROFILE") == "1"


def https_origin(value, label):
    try:
        p = urlsplit(value)
        if (
            p.scheme != "https"
            or not p.hostname
            or p.username is not None
            or p.password is not None
            or p.path not in ("", "/")
            or p.query
            or p.fragment
        ):
            raise ValueError
        # Validate the port and reject ambiguous/malformed host names.
        _ = p.port
        if any(c.isspace() for c in p.netloc):
            raise ValueError
        return "https://" + p.netloc.lower()
    except (ValueError, TypeError):
        raise RuntimeError(f"{label} must be an HTTPS origin, without a path or credentials") from None


@dataclass(frozen=True)
class HostedConfig:
    url: str
    origin: str
    db_url: str
    sslmode: str
    service_key: str
    public_key: str


def hosted_config(env):
    """Fail closed rather than accidentally using synthetic demo auth."""
    url = env.get("SUPABASE_URL", "").strip()
    db_url = env.get("DATABASE_URL", "").strip()
    service = env.get("SUPABASE_SERVICE_KEY", "").strip()
    public = env.get("SUPABASE_ANON_KEY", "").strip()
    origin = env.get("PUBLIC_ORIGIN", "").strip()
    requested = env.get("HOSTED") == "1" or any((url, db_url, service, public, origin))
    if not requested:
        return None
    if not all((url, db_url, service, public, origin)):
        raise RuntimeError("Hosted mode requires SUPABASE_URL, DATABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY and PUBLIC_ORIGIN")
    if service == public or public.startswith("sb_secret_") or service.startswith("sb_publishable_"):
        raise RuntimeError("Use separate server-secret and browser-publishable keys")
    try:
        parsed = make_url(db_url)
        sslmode = parsed.query.get("sslmode", "require")
        if parsed.drivername != "postgresql+psycopg" or not parsed.host or sslmode not in ("require", "verify-ca", "verify-full"):
            raise ValueError
    except Exception:
        raise RuntimeError("DATABASE_URL must use postgresql+psycopg with TLS (sslmode=require or stronger)") from None
    return HostedConfig(https_origin(url, "SUPABASE_URL"), https_origin(origin, "PUBLIC_ORIGIN"), db_url, sslmode, service, public)


def scheduler_signature_valid(secret, timestamp, signature, now):
    """Fixed-operation HMAC; no user credentials, station IDs or AI inputs."""
    if not isinstance(secret, str) or not re.fullmatch(r"[0-9a-f]{64}", secret):
        return False
    if not isinstance(timestamp, str) or not re.fullmatch(r"[0-9]{10}", timestamp):
        return False
    if not isinstance(signature, str) or not re.fullmatch(r"[0-9a-f]{64}", signature):
        return False
    # Allow a delayed cold-start request, not arbitrary future signatures.
    age = now - int(timestamp)
    if not -30 <= age <= 300:
        return False
    message = ("freq.scheduler.wake.v1." + timestamp + ".{}").encode("ascii")
    expected = hmac.new(secret.encode("ascii"), message, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


def storage_headers(key):
    headers = {"apikey": key}
    # Legacy service_role JWTs used both headers; modern sb_secret_ keys are
    # API keys, not Bearer JWTs. Never send one to a browser.
    if not key.startswith("sb_secret_"):
        headers["Authorization"] = "Bearer " + key
    return headers


def bearer(headers):
    value = headers.get("authorization", "")
    if not value.startswith("Bearer "):
        return None
    token = value[7:]
    if not token or len(token) > 8192 or any(c.isspace() for c in token):
        return None
    return token


def is_demo_token(token):
    return bool(re.fullmatch(r"[0-9a-fA-F]{32}|[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}", token))


def is_loopback(host):
    try:
        return ipaddress.ip_address(host).is_loopback
    except (ValueError, TypeError):
        return False


class RequestGuard:
    """ASGI boundary: fail early on cross-origin, oversized and busy uploads.

    Buffer at most MAX_AUDIO_BODY per upload before FastAPI's multipart parser.
    Three simultaneous audio requests are allowed; the FFmpeg stage has a
    separate process bound. Production proxy request-size/time/rate limits
    remain required (including slow clients before body completion).
    """

    def __init__(self, app, hosted=None, low_resource=False):
        self.app = app
        self.hosted = hosted
        self.uploads = threading.BoundedSemaphore(1 if low_resource else MAX_UPLOADS)
        # Include the complete ASGI send, not only route processing: audio
        # responses may be 24 MB, and a slow client can retain the buffer.
        self.media = threading.BoundedSemaphore(1) if low_resource else None
        connect = "'self'" + (" " + hosted.url + " wss://" + urlsplit(hosted.url).netloc + " wss://" + urlsplit(hosted.origin).netloc if hosted else "")
        self.headers = {
            "referrer-policy": "no-referrer",
            "x-frame-options": "DENY",
            "x-content-type-options": "nosniff",
            "cache-control": "private, no-store",
            "permissions-policy": "microphone=(self), camera=(), geolocation=(), payment=()",
            "content-security-policy": f"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src {connect}; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
        }
        if hosted:
            self.headers["strict-transport-security"] = "max-age=31536000"

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = Headers(scope=scope)
        method, path = scope["method"], scope["path"]
        host = headers.get("host", "").lower()
        origin = headers.get("origin")
        peer = (scope.get("client") or ("", 0))[0]

        async def secured_send(message):
            if message["type"] == "http.response.start":
                old = [(k, v) for k, v in message.get("headers", []) if k.decode().lower() not in self.headers]
                headers_out=dict(self.headers)
                if not self.hosted and is_loopback(peer) and re.fullmatch(r"(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?",host):
                    headers_out["content-security-policy"]=headers_out["content-security-policy"].replace("connect-src 'self';","connect-src 'self' ws://"+host+";")
                message["headers"] = old + [(k.encode(), v.encode()) for k, v in headers_out.items()]
            await send(message)

        async def reject(code, detail):
            await JSONResponse({"detail": detail}, status_code=code)(scope, receive, secured_send)

        if self.hosted:
            expected = urlsplit(self.hosted.origin).netloc
            internal_health = path == "/healthz" and is_loopback(peer) and host.split(":")[0] in ("127.0.0.1", "localhost")
            if host != expected and not internal_health:
                return await reject(403, "Unexpected host")
            if origin and origin != self.hosted.origin:
                return await reject(403, "Unexpected origin")
        else:
            try:
                supplied_host = urlsplit("//" + host).hostname
            except ValueError:
                supplied_host = None
            test_client = peer == "testclient" and supplied_host == "testserver"
            if not test_client and (not is_loopback(peer) or supplied_host not in ("localhost", "127.0.0.1", "::1")):
                return await reject(403, "Local demo is loopback only")
            if origin and origin != "http://" + host:
                return await reject(403, "Unexpected origin")
        if method not in ("GET", "HEAD") and headers.get("x-freq") != "1":
            return await reject(403, "FREQ request header required")

        if method in ("GET", "HEAD"):
            if self.media is not None and path.startswith("/audio/"):
                if not self.media.acquire(blocking=False):
                    return await reject(429, "Audio playback is busy. Please retry.")
                try:
                    return await self.app(scope, receive, secured_send)
                finally:
                    self.media.release()
            return await self.app(scope, receive, secured_send)

        is_upload = method == "POST" and (
            path.startswith("/stations/") and (path.endswith("/drops") or path.endswith("/private-voice"))
            or path.startswith("/segments/") and path.endswith("/replies")
        )
        is_document = method == "POST" and path.startswith("/stations/") and path.endswith("/letters/scan")
        is_upload = is_upload or is_document
        limit = MAX_DOCUMENT_BODY if is_document else MAX_AUDIO_BODY if is_upload else MAX_CONTROL_BODY
        length = headers.get("content-length")
        if length is not None:
            try:
                n = int(length)
                if n < 0:
                    raise ValueError
            except ValueError:
                return await reject(400, "Invalid request length")
            if n > limit:
                return await reject(413, "Request too large")
        acquired = False
        if is_upload:
            acquired = self.uploads.acquire(blocking=False)
            if not acquired:
                return await reject(429, "Uploads are busy. Please retry.")
        try:
            chunks, size = [], 0
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                chunk = message.get("body", b"")
                size += len(chunk)
                if size > limit:
                    return await reject(413, "Request too large")
                if chunk:
                    chunks.append(chunk)
                if not message.get("more_body"):
                    break
            body = b"".join(chunks)
            del chunks
            delivered = False
            async def replay():
                nonlocal delivered
                if not delivered:
                    delivered = True
                    return {"type": "http.request", "body": body, "more_body": False}
                return await receive()
            return await self.app(scope, replay, secured_send)
        finally:
            if acquired:
                self.uploads.release()
